//! Tauri events pushed from the backend to the frontend.
//!
//! `#[derive(tauri_specta::Event)]` derives the wire name from the struct name in
//! kebab-case, so `LaunchProgress` is emitted as `launch-progress` and typed in
//! `src/bindings.ts` as `events.launchProgress`.

use serde::{Deserialize, Serialize};

use crate::models::session::ActiveGameSession;

/// `uri-account-picker-requested` - an external `roblox-player:` click needs the
/// account picker window (Phase 2 `core::protocol`).
#[derive(
    Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type, tauri_specta::Event,
)]
#[serde(rename_all = "camelCase")]
pub struct UriAccountPickerRequested {
    pub raw_uri: String,
    pub place_id: String,
    /// `true` when Shift was held: launch the unmodified client.
    pub shift_safe_mode: bool,
}

/// `launch-progress` - drives the splash window.
#[derive(
    Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type, tauri_specta::Event,
)]
#[serde(rename_all = "camelCase")]
pub struct LaunchProgress {
    /// `"checking-update"` | `"mounting-mods"` | `"starting"` | ...
    pub stage: String,
    /// 0-100.
    pub percent: u8,
    /// i18n key under `launch.*`.
    pub message_key: String,
}

/// `focused-session-changed` - the foreground Roblox window changed, or the
/// server region / ping for the current window was resolved.
#[derive(
    Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type, tauri_specta::Event,
)]
#[serde(rename_all = "camelCase")]
pub struct FocusedSessionChanged(pub Option<ActiveGameSession>);

/// `overlay-interactive-toggled` - the global hotkey (default `F8`) flipped the
/// overlay between click-through and interactive.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type, tauri_specta::Event,
)]
#[serde(rename_all = "camelCase")]
pub struct OverlayInteractiveToggled {
    pub interactive: bool,
}
