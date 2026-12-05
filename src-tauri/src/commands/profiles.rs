//! Profile CRUD (global profile + per-game overrides), persisted to disk.

use tauri::State;

use crate::core::installer;
use crate::error::AppError;
use crate::models::profile::GameProfile;
use crate::state::AppState;

/// Global profile followed by every per-game override.
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub fn list_profiles(state: State<'_, AppState>) -> Result<Vec<GameProfile>, AppError> {
    Ok(AppState::lock(&state.profiles).clone())
}

/// Insert or replace a profile, matched on `placeId` (`null` = global).
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub async fn save_profile(
    state: State<'_, AppState>,
    profile: GameProfile,
) -> Result<(), AppError> {
    installer::save_profile(&state.paths, &profile)?;

    let mut profiles = AppState::lock(&state.profiles);
    match profiles
        .iter_mut()
        .find(|existing| existing.place_id == profile.place_id)
    {
        Some(slot) => *slot = profile,
        None => profiles.push(profile),
    }

    Ok(())
}

/// Delete one per-game override (the global profile is edited, not deleted).
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub async fn delete_profile(state: State<'_, AppState>, place_id: String) -> Result<(), AppError> {
    installer::delete_profile(&state.paths, &place_id)?;

    AppState::lock(&state.profiles)
        .retain(|profile| profile.place_id.as_deref() != Some(place_id.as_str()));

    Ok(())
}
