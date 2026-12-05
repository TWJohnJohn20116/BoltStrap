//! Global configuration model (`%LocalAppData%\BoltStrap\config.json`).

use serde::{Deserialize, Serialize};

use crate::models::profile::GameProfile;

/// Root configuration document.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    /// UI language: `"zh-TW"` | `"zh-CN"` | `"en"`.
    pub language: String,
    /// Hide to the system tray instead of exiting on window close.
    pub minimize_to_tray: bool,
    /// Skip the account picker when exactly one account is stored.
    pub skip_picker_if_single_account: bool,
    /// Hold `ROBLOX_singletonMutex` so several clients may run at once.
    pub multi_instance_enabled: bool,
    /// Check GitHub releases for a launcher update on startup.
    pub check_updates_on_start: bool,
    /// Profile applied to every game unless a per-game profile overrides it.
    pub global_profile: GameProfile,
    /// Splash window appearance.
    pub splash: SplashConfig,
    /// In-game overlay appearance.
    pub overlay: OverlayConfig,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            language: "zh-TW".to_string(),
            minimize_to_tray: true,
            skip_picker_if_single_account: false,
            multi_instance_enabled: true,
            check_updates_on_start: true,
            global_profile: GameProfile::global_default(),
            splash: SplashConfig::default(),
            overlay: OverlayConfig::default(),
        }
    }
}

/// Splash window (driven by the `launch-progress` event).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SplashConfig {
    /// `"default"` | `"custom"` | `"silent"`.
    pub mode: String,
    /// Image / GIF / MP4 path inside `splash_assets/`.
    pub media_path: Option<String>,
    /// `"image"` | `"gif"` | `"video"`.
    pub media_type: Option<String>,
    pub show_logo: bool,
    /// `"bar"` | `"ring"` | `"hidden"`.
    pub progress_style: String,
    /// Background blur strength in pixels.
    pub blur_px: u8,
    /// Accent colour, default `#FACC15`.
    pub accent_color: String,
    /// Extra CSS injected into the splash window.
    pub custom_css: String,
}

impl Default for SplashConfig {
    fn default() -> Self {
        Self {
            mode: "default".to_string(),
            media_path: None,
            media_type: None,
            show_logo: true,
            progress_style: "bar".to_string(),
            blur_px: 16,
            accent_color: "#FACC15".to_string(),
            custom_css: String::new(),
        }
    }
}

/// In-game overlay window (click-through by default, toggled with `toggle_hotkey`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct OverlayConfig {
    pub enabled: bool,
    /// Global shortcut that flips interactive mode, default `"F8"`.
    pub toggle_hotkey: String,
    /// `0.2` ~ `1.0`.
    pub opacity: f32,
    pub show_region: bool,
    pub show_ping: bool,
    pub show_profile: bool,
    pub show_playtime: bool,
    pub show_account: bool,
    pub position_x: i32,
    pub position_y: i32,
}

impl Default for OverlayConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            toggle_hotkey: "F8".to_string(),
            opacity: 0.85,
            show_region: true,
            show_ping: true,
            show_profile: true,
            show_playtime: true,
            show_account: true,
            position_x: 24,
            position_y: 24,
        }
    }
}
