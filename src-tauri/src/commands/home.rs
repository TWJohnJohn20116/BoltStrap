//! Home / core commands: recent games, launching, system health.

use std::path::Path;

use tauri::{AppHandle, Manager, State};
use tauri_specta::Event;

use crate::core::protocol::LaunchTarget;
use crate::core::{
    diagnostics, fflag_engine, installer, mods_engine, multi_instance, protocol, roblox_api,
    updater,
};
use crate::error::{AppError, ErrorCode};
use crate::models::events::{LaunchProgress, UriAccountPickerRequested};
use crate::models::session::{ActiveGameSession, RecentGame, SystemHealth};
use crate::state::{now_ms, AppPaths, AppState};

/// Recently played games, newest first.
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub fn get_recent_games(state: State<'_, AppState>) -> Result<Vec<RecentGame>, AppError> {
    let mut recent = AppState::lock(&state.recent_games).clone();
    recent.sort_by(|a, b| b.last_played_ts.cmp(&a.last_played_ts));
    Ok(recent)
}

/// Launch 1..n accounts into one place.
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub async fn launch_game(
    app: AppHandle,
    state: State<'_, AppState>,
    place_id: String,
    job_id: Option<String>,
    account_ids: Vec<String>,
    safe_mode: bool,
) -> Result<Vec<u32>, AppError> {
    let target = LaunchTarget {
        place_id,
        job_id,
        shift_safe_mode: safe_mode,
        ..LaunchTarget::default()
    };

    launch_targets(&app, &state, target, account_ids).await
}

/// Continue a `roblox-player:` launch after the account picker confirmed.
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub async fn launch_from_uri_selection(
    app: AppHandle,
    state: State<'_, AppState>,
    raw_uri: String,
    account_ids: Vec<String>,
) -> Result<Vec<u32>, AppError> {
    let target = protocol::parse_uri(&raw_uri)?;
    launch_targets(&app, &state, target, account_ids).await
}

/// Health card shown on the home screen.
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub fn get_system_health(state: State<'_, AppState>) -> Result<SystemHealth, AppError> {
    let installed = updater::installed_version(&state.paths);

    let issues = diagnostics::run(&state.paths).unwrap_or_default();
    let locked_fps_issues = issues
        .iter()
        .filter(|issue| issue.id.starts_with("fps_"))
        .count() as u32;

    let mod_conflict_count = mods_engine::conflicts(&state.paths)
        .map(|conflicts| conflicts.len() as u32)
        .unwrap_or(0);

    Ok(SystemHealth {
        protocol_handler_ok: installer::protocol_handler_ok(),
        roblox_installed: installed.is_some(),
        roblox_version: installed,
        latest_roblox_version: None,
        update_available: false,
        locked_fps_issues,
        mod_conflict_count,
        accounts_count: AppState::lock(&state.accounts).len() as u32,
        multi_instance_holder_pid: *AppState::lock(&state.singleton_holder_pid),
        last_checked_ts: now_ms(),
    })
}

// ---------------------------------------------------------------------------
// Shared launch pipeline (also used by the single-instance URI handler)
// ---------------------------------------------------------------------------

/// Handle a `roblox-player:` URI that arrived from the browser or a cold start.
///
/// With `skipPickerIfSingleAccount` and exactly one stored account the launch
/// starts immediately; otherwise the account picker window is requested.
pub async fn handle_external_uri(app: AppHandle, target: LaunchTarget) -> Result<(), AppError> {
    let state = app.state::<AppState>();
    let config = state.config_snapshot();
    let accounts = state.account_infos();

    if config.skip_picker_if_single_account && accounts.len() == 1 {
        let account_id = accounts[0].user_id.clone();
        launch_targets(&app, &state, target, vec![account_id]).await?;
        return Ok(());
    }

    UriAccountPickerRequested {
        raw_uri: target.raw_uri.clone(),
        place_id: target.place_id.clone(),
        shift_safe_mode: target.shift_safe_mode,
    }
    .emit(&app)
    .map_err(|err| AppError::with_details(ErrorCode::ProcessLaunchFailed, err.to_string()))?;

    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }

    Ok(())
}

/// Update check -> customizations -> ticket exchange -> spawn -> bookkeeping.
async fn launch_targets(
    app: &AppHandle,
    state: &AppState,
    target: LaunchTarget,
    account_ids: Vec<String>,
) -> Result<Vec<u32>, AppError> {
    let paths = state.paths.clone();
    let config = state.config_snapshot();
    let client = roblox_api::client()?;

    // 1. Client version. Safe mode never downloads anything.
    let version = if target.shift_safe_mode {
        updater::installed_version(&paths).ok_or_else(|| {
            AppError::with_details(
                ErrorCode::RobloxUpdateFailed,
                "safe mode requested but no local Roblox client is installed",
            )
        })?
    } else {
        updater::ensure_version(app, &paths, &client).await?
    };

    let exe = paths.player_exe(&version);
    if !exe.exists() {
        return Err(AppError::with_details(
            ErrorCode::RobloxUpdateFailed,
            format!("RobloxPlayerBeta.exe is missing for {version}"),
        ));
    }

    // 2. Phase 3 customizations: hardlink the mods, validate and write the FFlags.
    if target.shift_safe_mode {
        // Pure vanilla: undo any mount left over from the previous launch and
        // drop the FFlag overrides.
        let _ = mods_engine::restore(&paths, &version);
        let _ = fflag_engine::remove_client_settings(&paths.versions_dir.join(&version));
        let _ = LaunchProgress {
            stage: "safe-mode".to_string(),
            percent: 40,
            message_key: "launch.safe_mode_active".to_string(),
        }
        .emit(app);
    } else {
        apply_customizations(app, state, &paths, &version, &target)?;
    }

    // 3. Multi-instance singleton objects.
    if config.multi_instance_enabled {
        if let Err(err) = multi_instance::enable(state) {
            eprintln!("BoltStrap: multi-instance unavailable: {err}");
        }
    }

    // 4. Resolve the selected accounts (guards dropped before any await).
    let selected = {
        let accounts = AppState::lock(&state.accounts);
        accounts
            .iter()
            .filter(|account| account_ids.iter().any(|id| id == &account.user_id))
            .cloned()
            .collect::<Vec<_>>()
    };

    if selected.is_empty() {
        return Err(AppError::with_details(
            ErrorCode::AuthTicketFailed,
            "no stored account matched the selection",
        ));
    }

    let profile_name = config.global_profile.display_name.clone();
    let total = selected.len() as u32;
    let mut pids = Vec::with_capacity(selected.len());

    // 5. One client per account.
    for (index, account) in selected.iter().enumerate() {
        let percent = 50 + ((index as u32 + 1) * 45 / total) as u8;
        let _ = LaunchProgress {
            stage: "authenticating".to_string(),
            percent,
            message_key: "launch.stage_starting".to_string(),
        }
        .emit(app);

        let cookie = account.cookie()?;
        let ticket = roblox_api::exchange_auth_ticket(&client, &cookie).await?;
        let uri = build_launch_uri(&target, &ticket);

        let pid = spawn_client(&exe, &uri).await?;

        let session = ActiveGameSession {
            pid,
            account_username: account.username.clone(),
            place_id: target.place_id.clone(),
            job_id: target.job_id.clone(),
            profile_name: profile_name.clone(),
            server_region: None,
            estimated_ping_ms: None,
            started_at_ts: now_ms(),
        };
        AppState::lock(&state.sessions).insert(pid, session);

        if let Some(stored) = AppState::lock(&state.accounts)
            .iter_mut()
            .find(|stored| stored.user_id == account.user_id)
        {
            stored.last_used_ts = now_ms();
        }

        pids.push(pid);
    }

    // 6. Bookkeeping.
    record_recent(state, &target, &selected[0].username);

    if let Err(err) = state.persist_accounts() {
        eprintln!("BoltStrap: could not persist account timestamps: {err}");
    }

    let _ = LaunchProgress {
        stage: "done".to_string(),
        percent: 100,
        message_key: "launch.stage_starting".to_string(),
    }
    .emit(app);

    Ok(pids)
}

/// Mount the appearance packages and write the merged FFlag overrides.
///
/// Runs before every customized launch; safe mode never reaches this function.
fn apply_customizations(
    app: &AppHandle,
    state: &AppState,
    paths: &AppPaths,
    version: &str,
    target: &LaunchTarget,
) -> Result<(), AppError> {
    let _ = LaunchProgress {
        stage: "mounting-mods".to_string(),
        percent: 25,
        message_key: "launch.stage_mounting_mods".to_string(),
    }
    .emit(app);

    // Appearance packages (hardlink + conflict resolution).
    mods_engine::apply(paths, version)?;

    // Global profile + the per-game override for this place, then allowlist check.
    let config = state.config_snapshot();
    let game_profile = {
        let profiles = AppState::lock(&state.profiles);
        profiles
            .iter()
            .find(|profile| profile.place_id.as_deref() == Some(target.place_id.as_str()))
            .cloned()
    };

    let allowlist = fflag_engine::load_allowlist(paths);
    let values = fflag_engine::resolve_for_launch(&config, game_profile.as_ref());
    fflag_engine::validate(&allowlist, &values)?;
    fflag_engine::write_client_settings(&paths.versions_dir.join(version), &values)?;

    Ok(())
}

/// Build the `roblox-player:` URI handed to `RobloxPlayerBeta.exe`.
fn build_launch_uri(target: &LaunchTarget, ticket: &str) -> String {
    let mut launcher_url = format!(
        "https://assetgame.roblox.com/game/PlaceLauncher.ashx?request=RequestGame&placeId={}",
        target.place_id
    );
    if let Some(job_id) = &target.job_id {
        launcher_url.push_str(&format!("&jobId={job_id}"));
    }
    launcher_url.push_str("&isPlayTogetherGame=false");

    format!(
        "roblox-player:1+launchmode:play+gameinfo:{ticket}+launchtime:{}+placelauncherurl:{launcher_url}+robloxLocale:{}&gameLocale:{}&channel:",
        now_ms(),
        target
            .roblox_locale
            .clone()
            .unwrap_or_else(|| "zh_tw".to_string()),
        target
            .game_locale
            .clone()
            .unwrap_or_else(|| "zh_tw".to_string()),
    )
}

/// Start the client and return its PID. The child is detached on purpose.
async fn spawn_client(exe: &Path, uri: &str) -> Result<u32, AppError> {
    let mut command = tokio::process::Command::new(exe);
    command.arg(uri);
    if let Some(parent) = exe.parent() {
        command.current_dir(parent);
    }

    let child = command.spawn().map_err(|err| {
        AppError::io(
            ErrorCode::ProcessLaunchFailed,
            "start RobloxPlayerBeta.exe",
            err,
        )
    })?;

    child.id().ok_or_else(|| {
        AppError::with_details(
            ErrorCode::ProcessLaunchFailed,
            "the spawned client had no PID",
        )
    })
}

/// Update the recently-played list.
fn record_recent(state: &AppState, target: &LaunchTarget, username: &str) {
    let mut recent = AppState::lock(&state.recent_games);

    if let Some(entry) = recent
        .iter_mut()
        .find(|entry| entry.place_id == target.place_id)
    {
        entry.last_played_ts = now_ms();
        entry.last_account_username = Some(username.to_string());
        return;
    }

    recent.push(RecentGame {
        place_id: target.place_id.clone(),
        name: format!("Place {}", target.place_id),
        icon_url: None,
        last_played_ts: now_ms(),
        last_account_username: Some(username.to_string()),
        playtime_seconds: 0,
        is_favorite: false,
    });
}

/// Re-launch one tracked session with its original account (used by the overlay
/// "reconnect" / "server hop" actions).
pub async fn relaunch_session(
    app: &AppHandle,
    state: &AppState,
    session: &ActiveGameSession,
    job_id: Option<String>,
) -> Result<Vec<u32>, AppError> {
    let account_id = {
        let accounts = AppState::lock(&state.accounts);
        accounts
            .iter()
            .find(|account| account.username == session.account_username)
            .map(|account| account.user_id.clone())
    }
    .ok_or_else(|| {
        AppError::with_details(
            ErrorCode::AuthTicketFailed,
            format!(
                "no stored account for username {}",
                session.account_username
            ),
        )
    })?;

    let target = LaunchTarget {
        place_id: session.place_id.clone(),
        job_id,
        shift_safe_mode: false,
        ..LaunchTarget::default()
    };

    launch_targets(app, state, target, vec![account_id]).await
}
