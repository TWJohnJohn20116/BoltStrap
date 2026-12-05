//! Appearance package commands. All disk-touching handlers are async.

use std::path::Path;

use tauri::State;

use crate::core::mods_engine;
use crate::error::AppError;
use crate::models::modpack::{BoltPackManifest, ModConflict, ModPack};
use crate::state::AppState;

/// All installed packages, highest priority first.
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub fn list_mods(state: State<'_, AppState>) -> Result<Vec<ModPack>, AppError> {
    mods_engine::list_mods(&state.paths)
}

/// Enable / disable a package, remount and return the fresh conflict table.
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub async fn toggle_mod(
    state: State<'_, AppState>,
    mod_id: String,
    enabled: bool,
) -> Result<Vec<ModConflict>, AppError> {
    mods_engine::set_enabled(&state.paths, &mod_id, enabled)?;
    mods_engine::refresh(&state.paths)
}

/// Persist a new priority order (`0` = highest), remount and recompute conflicts.
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub async fn reorder_mods(
    state: State<'_, AppState>,
    ordered_mod_ids: Vec<String>,
) -> Result<Vec<ModConflict>, AppError> {
    mods_engine::reorder(&state.paths, &ordered_mod_ids)?;
    mods_engine::refresh(&state.paths)
}

/// Import a `.boltpack` archive or a legacy Corestrap `Modifications` folder.
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub async fn import_mod_package(
    state: State<'_, AppState>,
    path: String,
) -> Result<ModPack, AppError> {
    mods_engine::import(&state.paths, Path::new(&path))
}

/// Package the selected mods into `.boltpack` with BLAKE3 digests.
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub async fn export_boltpack(
    state: State<'_, AppState>,
    mod_ids: Vec<String>,
    output_path: String,
    meta: BoltPackManifest,
) -> Result<(), AppError> {
    mods_engine::export(&state.paths, &mod_ids, Path::new(&output_path), meta)
}

/// Delete a package and drop its mount record.
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub async fn delete_mod(state: State<'_, AppState>, mod_id: String) -> Result<(), AppError> {
    mods_engine::delete(&state.paths, &mod_id)?;
    // Re-apply the remaining set so the client folder stays consistent.
    mods_engine::refresh(&state.paths)?;
    Ok(())
}
