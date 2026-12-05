//! FFlag allowlist and diagnostics commands.

use tauri::State;

use crate::core::{diagnostics, fflag_engine, roblox_api};
use crate::error::AppError;
use crate::models::engine::{DiagnosticIssue, FFlagDefinition};
use crate::state::AppState;

/// Sync the official FFlag allowlist plus the BoltStrap Chinese explanations.
///
/// Falls back to the cached copy (or the built-in baseline) when offline.
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub async fn sync_fflag_allowlist(
    state: State<'_, AppState>,
) -> Result<Vec<FFlagDefinition>, AppError> {
    let client = roblox_api::client()?;
    fflag_engine::sync(&state.paths, &client).await
}

/// Scan `GlobalBasicSettings_13.xml` and the installed client for problems.
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub async fn run_diagnostics(state: State<'_, AppState>) -> Result<Vec<DiagnosticIssue>, AppError> {
    diagnostics::run(&state.paths)
}

/// Apply the one-click fix for one detected issue.
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub async fn fix_diagnostic_issue(
    state: State<'_, AppState>,
    issue_id: String,
) -> Result<(), AppError> {
    diagnostics::fix(&state.paths, &issue_id)
}
