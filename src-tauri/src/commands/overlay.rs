//! Overlay window commands (click-through, reconnect, server hop).

use std::sync::atomic::Ordering;

use tauri::{AppHandle, Manager, State};
use tauri_specta::Event;

use crate::core::roblox_api;
use crate::core::window_tracker;
use crate::error::{AppError, ErrorCode};
use crate::models::events::OverlayInteractiveToggled;
use crate::models::session::ActiveGameSession;
use crate::state::AppState;

/// Session belonging to the Roblox window that currently owns the foreground.
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub fn get_focused_session(
    state: State<'_, AppState>,
) -> Result<Option<ActiveGameSession>, AppError> {
    let focused_pid = *AppState::lock(&state.focused_pid);
    let Some(pid) = focused_pid else {
        return Ok(None);
    };

    Ok(AppState::lock(&state.sessions).get(&pid).cloned())
}

/// Toggle click-through on the overlay window and broadcast the new state.
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub fn set_overlay_interactive(
    app: AppHandle,
    state: State<'_, AppState>,
    interactive: bool,
) -> Result<(), AppError> {
    state
        .overlay_interactive
        .store(interactive, Ordering::SeqCst);

    if let Some(window) = app.get_webview_window("overlay") {
        window
            .set_ignore_cursor_events(!interactive)
            .map_err(|err| {
                AppError::with_details(ErrorCode::ProcessLaunchFailed, err.to_string())
            })?;
        if interactive {
            let _ = window.set_focus();
        }
    }

    OverlayInteractiveToggled { interactive }
        .emit(&app)
        .map_err(|err| AppError::with_details(ErrorCode::ProcessLaunchFailed, err.to_string()))
}

/// Close the client for `pid` and reconnect with the same account to the same server.
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub async fn overlay_reconnect(
    app: AppHandle,
    state: State<'_, AppState>,
    pid: u32,
) -> Result<(), AppError> {
    let session = take_session(&state, pid)?;
    let job_id = session.job_id.clone();

    crate::commands::home::relaunch_session(&app, &state, &session, job_id).await?;
    Ok(())
}

/// Close the client for `pid` and join a different public server of the same place.
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub async fn overlay_server_hop(
    app: AppHandle,
    state: State<'_, AppState>,
    pid: u32,
) -> Result<(), AppError> {
    let session = take_session(&state, pid)?;

    let client = roblox_api::client()?;
    let servers = roblox_api::public_servers(&client, &session.place_id).await?;

    let current = session.job_id.as_deref();
    let target = servers
        .into_iter()
        .find(|server| {
            Some(server.job_id.as_str()) != current
                && server.player_count.unwrap_or(0) < server.max_players.unwrap_or(u32::MAX)
        })
        .ok_or_else(|| {
            AppError::with_details(
                ErrorCode::NetworkError,
                format!(
                    "no alternative public server for place {}",
                    session.place_id
                ),
            )
        })?;

    crate::commands::home::relaunch_session(&app, &state, &session, Some(target.job_id)).await?;
    Ok(())
}

/// Kill the tracked process, drop its session and return the snapshot.
fn take_session(state: &AppState, pid: u32) -> Result<ActiveGameSession, AppError> {
    let session = AppState::lock(&state.sessions)
        .get(&pid)
        .cloned()
        .ok_or_else(|| {
            AppError::with_details(
                ErrorCode::ProcessLaunchFailed,
                format!("no tracked session for pid {pid}"),
            )
        })?;

    window_tracker::kill_process(pid)?;
    AppState::lock(&state.sessions).remove(&pid);

    if *AppState::lock(&state.focused_pid) == Some(pid) {
        *AppState::lock(&state.focused_pid) = None;
    }

    Ok(session)
}
