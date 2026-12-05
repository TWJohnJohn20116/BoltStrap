//! Appearance / settings commands.

use tauri::{AppHandle, State, Wry};

use crate::core::{multi_instance, roblox_api, updater};
use crate::error::{AppError, ErrorCode};
use crate::models::config::AppConfig;
use crate::state::AppState;

/// Full configuration document.
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub fn get_app_config(state: State<'_, AppState>) -> Result<AppConfig, AppError> {
    Ok(state.config_snapshot())
}

/// Validate, persist to `config.json` and apply the parts that are live in
/// Phase 2 (multi-instance). Hotkeys / tray / overlay land in Phase 4.
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub async fn save_app_config(
    app: AppHandle<Wry>,
    state: State<'_, AppState>,
    config: AppConfig,
) -> Result<(), AppError> {
    if !matches!(config.language.as_str(), "zh-TW" | "zh-CN" | "en") {
        return Err(AppError::with_details(
            ErrorCode::ConfigWriteFailed,
            format!("unsupported language: {}", config.language),
        ));
    }
    if !(0.2..=1.0).contains(&config.overlay.opacity) {
        return Err(AppError::with_details(
            ErrorCode::ConfigWriteFailed,
            format!("overlay opacity out of range: {}", config.overlay.opacity),
        ));
    }

    state.persist_config(&config)?;
    multi_instance::apply_setting(&state, config.multi_instance_enabled)?;

    // Re-bind the overlay hotkey immediately (Phase 4).
    if let Err(err) = crate::register_hotkey(&app, &config.overlay.toggle_hotkey) {
        eprintln!("BoltStrap: hotkey update failed: {err}");
    }

    Ok(())
}

/// Wipe the managed client folder + caches and re-download the official client.
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub async fn restore_clean_roblox(
    app: AppHandle<Wry>,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let client = roblox_api::client()?;
    updater::restore_clean(&app, &state.paths, &client).await
}
