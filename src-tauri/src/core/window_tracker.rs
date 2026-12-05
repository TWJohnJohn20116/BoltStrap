//! Foreground-window tracking and Roblox process lifecycle helpers.
//!
//! A background thread samples `GetForegroundWindow` every 250 ms and only
//! emits `focused-session-changed` when the tracked session actually changes.

use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager};
use tauri_specta::Event;
use windows::Win32::Foundation::CloseHandle;
use windows::Win32::System::Threading::{
    GetExitCodeProcess, OpenProcess, TerminateProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    PROCESS_TERMINATE,
};
use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

use crate::error::{AppError, ErrorCode};
use crate::models::events::FocusedSessionChanged;
use crate::state::{now_ms, AppState};

const POLL_INTERVAL: Duration = Duration::from_millis(250);
const REAP_INTERVAL: Duration = Duration::from_secs(1);
/// `GetExitCodeProcess` reports this while the process is still running.
const STILL_ACTIVE: u32 = 259;

/// Start the focus-tracking thread. One per process.
pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || {
        let mut last: Option<Option<u32>> = None;
        let mut last_reap = Instant::now();

        loop {
            std::thread::sleep(POLL_INTERVAL);

            let state = app.state::<AppState>();
            let tracked =
                foreground_pid().filter(|pid| AppState::lock(&state.sessions).contains_key(pid));

            if last != Some(tracked) {
                last = Some(tracked);
                *AppState::lock(&state.focused_pid) = tracked;

                let session =
                    tracked.and_then(|pid| AppState::lock(&state.sessions).get(&pid).cloned());
                let _ = FocusedSessionChanged(session).emit(&app);
            }

            if last_reap.elapsed() >= REAP_INTERVAL {
                last_reap = Instant::now();
                reap_dead_sessions(&app);
            }
        }
    });
}

/// PID owning the foreground window, if any.
pub fn foreground_pid() -> Option<u32> {
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.0.is_null() {
            return None;
        }

        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        (pid != 0).then_some(pid)
    }
}

/// `true` while the process is still running.
pub fn process_alive(pid: u32) -> bool {
    unsafe {
        let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return false;
        };

        let mut code = 0u32;
        let alive = GetExitCodeProcess(handle, &mut code).is_ok() && code == STILL_ACTIVE;
        let _ = CloseHandle(handle);
        alive
    }
}

/// Terminate a client we launched (own process, no elevation required).
pub fn kill_process(pid: u32) -> Result<(), AppError> {
    unsafe {
        let handle = OpenProcess(PROCESS_TERMINATE, false, pid).map_err(|err| {
            AppError::with_details(
                ErrorCode::ProcessLaunchFailed,
                format!("OpenProcess({pid}): {}", err.message()),
            )
        })?;

        let result = TerminateProcess(handle, 1);
        let _ = CloseHandle(handle);

        result.map_err(|err| {
            AppError::with_details(
                ErrorCode::ProcessLaunchFailed,
                format!("TerminateProcess({pid}): {}", err.message()),
            )
        })
    }
}

/// Drop sessions whose process exited and bank their playtime into `recent_games`.
fn reap_dead_sessions(app: &AppHandle) {
    let state = app.state::<AppState>();

    let dead: Vec<(u32, String, i64)> = {
        let sessions = AppState::lock(&state.sessions);
        sessions
            .values()
            .filter(|session| !process_alive(session.pid))
            .map(|session| (session.pid, session.place_id.clone(), session.started_at_ts))
            .collect()
    };

    if dead.is_empty() {
        return;
    }

    {
        let mut sessions = AppState::lock(&state.sessions);
        for (pid, _, _) in &dead {
            sessions.remove(pid);
        }
    }

    {
        let mut recent = AppState::lock(&state.recent_games);
        for (_, place_id, started_at) in &dead {
            let played = ((now_ms() - started_at).max(0) / 1000) as u64;
            if let Some(entry) = recent.iter_mut().find(|entry| &entry.place_id == place_id) {
                entry.playtime_seconds = entry.playtime_seconds.saturating_add(played);
            }
        }
    }

    // Keep the focused pointer honest.
    let focused = *AppState::lock(&state.focused_pid);
    if focused
        .map(|pid| dead.iter().any(|(dead_pid, _, _)| *dead_pid == pid))
        .unwrap_or(false)
    {
        *AppState::lock(&state.focused_pid) = None;
        let _ = FocusedSessionChanged(None).emit(app);
    }

    let games = AppState::lock(&state.recent_games).clone();
    let _ = crate::core::log_watcher::save_recent_games(&state.paths, &games);

    // Touch the flag so a future Phase 5 can show "session ended" toasts.
    let _ = state.overlay_interactive.load(Ordering::Relaxed);
}
