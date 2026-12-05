//! Roblox log tailing: JobId, server IP, region and latency, plus the
//! `recent_games` cache.
//!
//! The watcher never writes into the Roblox folder - it only reads the newest
//! `*.log` file and appends new bytes to its parse offset.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use notify::{RecursiveMode, Watcher};
use serde::Deserialize;
use tauri::{AppHandle, Manager};
use tauri_specta::Event;

use crate::error::{AppError, ErrorCode};
use crate::models::events::FocusedSessionChanged;
use crate::models::session::RecentGame;
use crate::state::{now_ms, AppPaths, AppState};

/// Roblox game-server port used for the latency probe.
const GAME_PORT: u16 = 53640;
/// GeoIP endpoint (free tier, no key).
const GEO_ENDPOINT: &str = "http://ip-api.com/json";

#[derive(Debug, Default)]
struct TailState {
    file: Option<PathBuf>,
    offset: u64,
}

#[derive(Debug, Default, Clone)]
struct LogFacts {
    job_id: Option<String>,
    ip: Option<String>,
}

/// Start the log watcher thread.
pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || {
        let paths = {
            let state = app.state::<AppState>();
            state.paths.clone()
        };

        // notify wakes us on every file change; the timeout is a safety net for
        // network drives / missed events.
        let (tx, rx) = std::sync::mpsc::channel();
        let mut watcher = match notify::recommended_watcher(move |event| {
            let _ = tx.send(event);
        }) {
            Ok(watcher) => watcher,
            Err(err) => {
                eprintln!("BoltStrap: log watcher unavailable: {err}");
                return;
            }
        };

        if let Err(err) = watcher.watch(&paths.roblox_logs_dir, RecursiveMode::NonRecursive) {
            eprintln!(
                "BoltStrap: cannot watch {}: {err}",
                paths.roblox_logs_dir.display()
            );
        }

        let mut tail = TailState::default();

        loop {
            let _ = rx.recv_timeout(Duration::from_secs(2));
            if let Err(err) = scan(&app, &paths, &mut tail) {
                eprintln!("BoltStrap: log scan failed: {err}");
            }
        }
    });
}

/// `cache/recent_games.json`
pub fn recent_games_file(paths: &AppPaths) -> PathBuf {
    paths.cache_dir.join("recent_games.json")
}

/// Load the persisted recently-played list (startup).
pub fn load_recent_games(paths: &AppPaths) -> Vec<RecentGame> {
    std::fs::read_to_string(recent_games_file(paths))
        .ok()
        .and_then(|raw| serde_json::from_str::<Vec<RecentGame>>(&raw).ok())
        .unwrap_or_default()
}

/// Persist the recently-played list.
pub fn save_recent_games(paths: &AppPaths, games: &[RecentGame]) -> Result<(), AppError> {
    if let Some(parent) = recent_games_file(paths).parent() {
        std::fs::create_dir_all(parent).map_err(|err| {
            AppError::io(ErrorCode::ConfigWriteFailed, "create the cache folder", err)
        })?;
    }

    let data = serde_json::to_vec_pretty(games)
        .map_err(|err| AppError::io(ErrorCode::ConfigWriteFailed, "serialize recent games", err))?;

    std::fs::write(recent_games_file(paths), data)
        .map_err(|err| AppError::io(ErrorCode::ConfigWriteFailed, "write recent games", err))
}

/// Read whatever was appended to the newest log file since the last scan.
fn scan(app: &AppHandle, paths: &AppPaths, tail: &mut TailState) -> Result<(), AppError> {
    let Some(newest) = newest_log(&paths.roblox_logs_dir) else {
        return Ok(());
    };

    if tail.file.as_deref() != Some(newest.as_path()) {
        tail.file = Some(newest.clone());
        tail.offset = 0;
    }

    let bytes = std::fs::read(&newest)
        .map_err(|err| AppError::io(ErrorCode::ConfigReadFailed, "read the Roblox log", err))?;

    if bytes.len() as u64 <= tail.offset {
        return Ok(());
    }

    let chunk = &bytes[tail.offset as usize..];
    tail.offset = bytes.len() as u64;

    let text = String::from_utf8_lossy(chunk);
    let mut facts = LogFacts::default();
    let mut changed = false;

    for line in text.lines() {
        changed |= parse_line(line, &mut facts);
    }

    if changed {
        apply_facts(app, &facts);
    }

    Ok(())
}

fn newest_log(dir: &Path) -> Option<PathBuf> {
    let entries = std::fs::read_dir(dir).ok()?;

    entries
        .flatten()
        .filter(|entry| {
            entry
                .path()
                .extension()
                .map(|ext| ext.eq_ignore_ascii_case("log"))
                .unwrap_or(false)
        })
        .filter_map(|entry| {
            let modified = entry.metadata().and_then(|meta| meta.modified()).ok()?;
            Some((modified, entry.path()))
        })
        .max_by_key(|(modified, _)| *modified)
        .map(|(_, path)| path)
}

/// Extract JobId / server IP from one log line. Returns `true` when something
/// new was learned.
fn parse_line(line: &str, facts: &mut LogFacts) -> bool {
    let lower = line.to_ascii_lowercase();
    let mut changed = false;

    if facts.job_id.is_none() && (lower.contains("serverid") || lower.contains("jobid")) {
        if let Some(value) = value_after(line, &[':', '=']) {
            let value = clean_token(value);
            if !value.is_empty() {
                facts.job_id = Some(value);
                changed = true;
            }
        }
    }

    if facts.ip.is_none() {
        if lower.contains("udmux address") {
            if let Some(value) = value_after(line, &['=']) {
                let value = clean_token(value);
                if looks_like_ip(&value) {
                    facts.ip = Some(value);
                    changed = true;
                }
            }
        } else if lower.contains("connection accepted from") {
            if let Some(index) = lower.find("connection accepted from") {
                let rest = &line[index + "connection accepted from".len()..];
                let value = clean_token(rest.trim().split(':').next().unwrap_or_default());
                if looks_like_ip(&value) {
                    facts.ip = Some(value);
                    changed = true;
                }
            }
        }
    }

    changed
}

fn value_after<'a>(line: &'a str, separators: &[char]) -> Option<&'a str> {
    let index = line.find(|ch: char| separators.contains(&ch))?;
    Some(line[index + 1..].trim())
}

fn clean_token(raw: &str) -> String {
    raw.trim()
        .trim_matches(|ch: char| ch == '"' || ch == '\'' || ch == ',' || ch == ';')
        .to_string()
}

fn looks_like_ip(value: &str) -> bool {
    value.parse::<std::net::Ipv4Addr>().is_ok()
}

/// Push the parsed facts into the newest session and persist the recents.
fn apply_facts(app: &AppHandle, facts: &LogFacts) {
    let state = app.state::<AppState>();

    let target_pid = {
        let sessions = AppState::lock(&state.sessions);
        sessions
            .values()
            .filter(|session| session.job_id.is_none())
            .max_by_key(|session| session.started_at_ts)
            .map(|session| session.pid)
    };

    let Some(pid) = target_pid else {
        return;
    };

    let region = facts.ip.as_deref().and_then(lookup_region);
    let ping = facts.ip.as_deref().and_then(measure_ping);

    {
        let mut sessions = AppState::lock(&state.sessions);
        if let Some(session) = sessions.get_mut(&pid) {
            if let Some(job_id) = &facts.job_id {
                session.job_id = Some(job_id.clone());
            }
            if let Some(region) = region {
                session.server_region = Some(region);
            }
            if let Some(ping) = ping {
                session.estimated_ping_ms = Some(ping);
            }
        }
    }

    let focused = *AppState::lock(&state.focused_pid);
    if focused == Some(pid) {
        let session = AppState::lock(&state.sessions).get(&pid).cloned();
        let _ = FocusedSessionChanged(session).emit(app);
    }

    let games = AppState::lock(&state.recent_games).clone();
    let _ = save_recent_games(&state.paths, &games);
}

#[derive(Debug, Deserialize)]
struct GeoResponse {
    status: String,
    country: Option<String>,
    city: Option<String>,
}

/// GeoIP with an in-process cache (one lookup per server IP per session).
fn lookup_region(ip: &str) -> Option<String> {
    static CACHE: OnceLock<Mutex<HashMap<String, Option<String>>>> = OnceLock::new();
    let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));

    if let Some(hit) = cache.lock().ok().and_then(|cache| cache.get(ip).cloned()) {
        return hit;
    }

    let region = fetch_region(ip);
    if let Ok(mut cache) = cache.lock() {
        cache.insert(ip.to_string(), region.clone());
    }
    region
}

fn fetch_region(ip: &str) -> Option<String> {
    let url = format!("{GEO_ENDPOINT}/{ip}?fields=status,country,city");

    let body = tauri::async_runtime::block_on(async {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(3))
            .build()
            .ok()?;
        let response = client.get(&url).send().await.ok()?;
        response.json::<GeoResponse>().await.ok()
    })?;

    if body.status != "success" {
        return None;
    }

    match (body.city, body.country) {
        (Some(city), Some(country)) if !city.is_empty() => Some(format!("{city}, {country}")),
        (_, Some(country)) => Some(country),
        _ => None,
    }
}

/// Rough latency: TCP handshake time against the game-server port.
///
/// A refused connection still proves the round trip, so it counts as a sample.
fn measure_ping(ip: &str) -> Option<u32> {
    let address = format!("{ip}:{GAME_PORT}")
        .parse::<std::net::SocketAddr>()
        .ok()?;
    let start = Instant::now();

    match std::net::TcpStream::connect_timeout(&address, Duration::from_millis(800)) {
        Ok(_) => Some(start.elapsed().as_millis() as u32),
        Err(err) if err.kind() == std::io::ErrorKind::ConnectionRefused => {
            Some(start.elapsed().as_millis() as u32)
        }
        Err(_) => None,
    }
}

/// Convenience for the overlay: refresh "last seen" timestamps.
pub fn touch_recent(paths: &AppPaths, place_id: &str) {
    let mut games = load_recent_games(paths);
    if let Some(entry) = games.iter_mut().find(|entry| entry.place_id == place_id) {
        entry.last_played_ts = now_ms();
        let _ = save_recent_games(paths, &games);
    }
}
