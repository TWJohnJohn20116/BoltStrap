//! Process-wide application state, managed by Tauri and injected into commands
//! through `tauri::State<'_, AppState>`.
//!
//! Phase 2 keeps the in-memory copy authoritative while `core::installer`
//! persists it: config.json / profiles/*.json / accounts.enc.json are loaded on
//! startup and written back on every mutation.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Mutex, MutexGuard};

use serde::{Deserialize, Serialize};

use crate::core::dpapi::StoredAccount;
use crate::core::installer;
use crate::core::multi_instance::MultiInstanceGuard;
use crate::error::AppError;
use crate::models::account::AccountInfo;
use crate::models::config::AppConfig;
use crate::models::modpack::ModPack;
use crate::models::profile::GameProfile;
use crate::models::session::{ActiveGameSession, RecentGame};

/// Every path the launcher owns. Everything lives under `%LocalAppData%\BoltStrap`
/// so the launcher never needs administrator rights (no UAC prompt, ever).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppPaths {
    pub root: PathBuf,
    pub config_file: PathBuf,
    pub accounts_file: PathBuf,
    pub profiles_dir: PathBuf,
    pub mods_dir: PathBuf,
    pub splash_assets_dir: PathBuf,
    pub cache_dir: PathBuf,
    pub versions_dir: PathBuf,
    /// `%LocalAppData%\BoltStrap\Logs` - BoltStrap's own diagnostics log.
    pub launcher_logs_dir: PathBuf,
    /// `%LocalAppData%\Roblox\logs` - the client's native connection log that
    /// Phase 4 `core::log_watcher` tails for JobId / server region.
    pub roblox_logs_dir: PathBuf,
}

impl AppPaths {
    /// Resolve `%LocalAppData%` for the current user.
    pub fn detect() -> Self {
        let local_app_data = std::env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("."));
        Self::from_local_app_data(local_app_data)
    }

    /// Build the full path set from an explicit `%LocalAppData%` root.
    pub fn from_local_app_data(local_app_data: PathBuf) -> Self {
        let root = local_app_data.join("BoltStrap");
        Self {
            config_file: root.join("config.json"),
            accounts_file: root.join("accounts.enc.json"),
            profiles_dir: root.join("profiles"),
            mods_dir: root.join("mods"),
            splash_assets_dir: root.join("splash_assets"),
            cache_dir: root.join("cache"),
            versions_dir: root.join("Versions"),
            launcher_logs_dir: root.join("Logs"),
            roblox_logs_dir: local_app_data.join("Roblox").join("logs"),
            root,
        }
    }

    /// Create every directory BoltStrap itself owns. Idempotent.
    ///
    /// `roblox_logs_dir` is deliberately *not* created: it belongs to the Roblox
    /// client and only needs to be read.
    pub fn ensure_dirs(&self) -> std::io::Result<()> {
        for dir in [
            &self.root,
            &self.profiles_dir,
            &self.mods_dir,
            &self.splash_assets_dir,
            &self.cache_dir,
            &self.versions_dir,
            &self.launcher_logs_dir,
        ] {
            std::fs::create_dir_all(dir)?;
        }
        Ok(())
    }

    /// `RobloxPlayerBeta.exe` for a given client version.
    pub fn player_exe(&self, version: &str) -> PathBuf {
        self.versions_dir.join(version).join("RobloxPlayerBeta.exe")
    }
}

/// Shared runtime state. One instance per process, registered with `manage()`.
pub struct AppState {
    pub paths: AppPaths,
    /// Cached global configuration, mirrored to `config.json`.
    pub config: Mutex<AppConfig>,
    /// Global profile + per-game overrides, mirrored to `profiles/*.json`.
    pub profiles: Mutex<Vec<GameProfile>>,
    /// Stored accounts. The cookie only ever exists DPAPI-encrypted in here.
    pub accounts: Mutex<Vec<StoredAccount>>,
    /// Installed mod packages, already sorted by `priority` (Phase 3 fills this).
    pub mods: Mutex<Vec<ModPack>>,
    /// Live Roblox sessions keyed by PID.
    pub sessions: Mutex<HashMap<u32, ActiveGameSession>>,
    /// Recently played games (newest first).
    pub recent_games: Mutex<Vec<RecentGame>>,
    /// PID of the Roblox window that currently owns the foreground, if any.
    pub focused_pid: Mutex<Option<u32>>,
    /// `true` when the overlay accepts mouse input (click-through disabled).
    pub overlay_interactive: AtomicBool,
    /// PID of the process that currently holds `ROBLOX_singletonMutex`.
    pub singleton_holder_pid: Mutex<Option<u32>>,
    /// Keeps the Win32 singleton mutex + event alive while multi-instance is on.
    pub multi_instance: Mutex<Option<MultiInstanceGuard>>,
}

impl AppState {
    /// Production constructor: paths resolved from `%LocalAppData%`.
    pub fn new() -> Self {
        Self::with_paths(AppPaths::detect())
    }

    /// Test / portable constructor.
    pub fn with_paths(paths: AppPaths) -> Self {
        Self {
            paths,
            config: Mutex::new(AppConfig::default()),
            profiles: Mutex::new(vec![GameProfile::global_default()]),
            accounts: Mutex::new(Vec::new()),
            mods: Mutex::new(Vec::new()),
            sessions: Mutex::new(HashMap::new()),
            recent_games: Mutex::new(Vec::new()),
            focused_pid: Mutex::new(None),
            overlay_interactive: AtomicBool::new(false),
            singleton_holder_pid: Mutex::new(None),
            multi_instance: Mutex::new(None),
        }
    }

    /// Poison-tolerant lock helper: a panicking command must not brick the launcher.
    pub fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
        mutex
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Snapshot of the current configuration.
    pub fn config_snapshot(&self) -> AppConfig {
        Self::lock(&self.config).clone()
    }

    /// Snapshot of the live sessions, ordered by PID for stable UI rendering.
    pub fn session_snapshot(&self) -> Vec<ActiveGameSession> {
        let mut sessions: Vec<ActiveGameSession> =
            Self::lock(&self.sessions).values().cloned().collect();
        sessions.sort_by_key(|s| s.pid);
        sessions
    }

    /// Public account views (no ciphertext, no cookie).
    pub fn account_infos(&self) -> Vec<AccountInfo> {
        let mut accounts: Vec<AccountInfo> = Self::lock(&self.accounts)
            .iter()
            .map(StoredAccount::to_info)
            .collect();
        accounts.sort_by(|a, b| b.last_used_ts.cmp(&a.last_used_ts));
        accounts
    }

    /// Find a stored account by user id.
    pub fn account(&self, user_id: &str) -> Option<StoredAccount> {
        Self::lock(&self.accounts)
            .iter()
            .find(|account| account.user_id == user_id)
            .cloned()
    }

    /// Load config / profiles / accounts from disk into memory.
    ///
    /// A missing file is not an error (first run); a malformed file is reported so
    /// the UI can offer "reset settings".
    pub fn reload_from_disk(&self) -> Result<(), AppError> {
        let config = installer::load_config(&self.paths)?;
        let profiles = installer::load_profiles(&self.paths)?;
        let accounts = crate::core::dpapi::load_accounts(&self.paths.accounts_file)?;

        *Self::lock(&self.config) = config;
        *Self::lock(&self.profiles) = profiles;
        *Self::lock(&self.accounts) = accounts;
        Ok(())
    }

    /// Persist the in-memory configuration and mirror it in the cache.
    pub fn persist_config(&self, config: &AppConfig) -> Result<(), AppError> {
        installer::save_config(&self.paths, config)?;
        *Self::lock(&self.config) = config.clone();
        Ok(())
    }

    /// Persist the whole account list (ciphertext included).
    pub fn persist_accounts(&self) -> Result<(), AppError> {
        let accounts = Self::lock(&self.accounts).clone();
        crate::core::dpapi::save_accounts(&self.paths.accounts_file, &accounts)
    }
}

impl Default for AppState {
    fn default() -> Self {
        Self::new()
    }
}

/// Unix milliseconds, the single timestamp unit used across the IPC boundary.
pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as i64)
        .unwrap_or_default()
}
