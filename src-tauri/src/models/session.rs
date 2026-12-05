//! Live session, server and system-health models.

use serde::{Deserialize, Serialize};

/// A running Roblox client tracked by the launcher.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ActiveGameSession {
    pub pid: u32,
    pub account_username: String,
    pub place_id: String,
    pub job_id: Option<String>,
    /// Name of the profile that was applied on launch.
    pub profile_name: String,
    /// e.g. `"Tokyo, JP"`, resolved from the client log.
    pub server_region: Option<String>,
    pub estimated_ping_ms: Option<u32>,
    /// Unix milliseconds.
    pub started_at_ts: i64,
}

/// Server metadata parsed from the Roblox log (`log_watcher`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ServerInfo {
    pub job_id: String,
    pub region: Option<String>,
    pub estimated_ping_ms: Option<u32>,
    pub player_count: Option<u32>,
    pub max_players: Option<u32>,
}

/// One entry of the home screen "recently played" list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RecentGame {
    pub place_id: String,
    pub name: String,
    pub icon_url: Option<String>,
    /// Unix milliseconds of the last launch.
    pub last_played_ts: i64,
    pub last_account_username: Option<String>,
    /// Total playtime in seconds.
    pub playtime_seconds: u64,
    pub is_favorite: bool,
}

/// Result of `get_system_health`, rendered by the home screen status card.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SystemHealth {
    /// `roblox-player:` is registered to BoltStrap under HKCU.
    pub protocol_handler_ok: bool,
    pub roblox_installed: bool,
    /// Installed client version, e.g. `"version-9c3f..."`.
    pub roblox_version: Option<String>,
    pub latest_roblox_version: Option<String>,
    pub update_available: bool,
    /// Number of diagnostics reporting a locked frame rate.
    pub locked_fps_issues: u32,
    pub mod_conflict_count: u32,
    pub accounts_count: u32,
    /// PID holding `ROBLOX_singletonMutex`, `None` when multi-instance is off.
    pub multi_instance_holder_pid: Option<u32>,
    /// Unix milliseconds of this probe.
    pub last_checked_ts: i64,
}
