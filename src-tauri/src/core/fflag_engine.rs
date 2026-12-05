//! FFlag allowlist, profile merging and `ClientAppSettings.json` generation.
//!
//! Only parameters present in the allowlist may reach the client. The allowlist
//! ships with a built-in baseline and can be refreshed from the BoltStrap GitHub
//! JSON feed into `cache/fflag_allowlist.json`.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::error::{AppError, ErrorCode};
use crate::models::config::AppConfig;
use crate::models::engine::FFlagDefinition;
use crate::models::profile::GameProfile;
use crate::state::{now_ms, AppPaths};

/// Remote allowlist feed (plain JSON array of `FFlagDefinition`).
pub const ALLOWLIST_URL: &str =
    "https://raw.githubusercontent.com/TWJohnJohn20116/BoltStrap/main/data/fflag-allowlist.json";
/// Folder the client reads its FFlag overrides from.
pub const CLIENT_SETTINGS_DIR: &str = "ClientSettings";
/// File the client reads its FFlag overrides from.
pub const CLIENT_SETTINGS_FILE: &str = "ClientAppSettings.json";

/// Where the last successful sync is cached.
pub fn cache_file(paths: &AppPaths) -> PathBuf {
    paths.cache_dir.join("fflag_allowlist.json")
}

fn definition(
    name: &str,
    value_type: &str,
    default_value: Value,
    description: &str,
    category: &str,
) -> FFlagDefinition {
    FFlagDefinition {
        name: name.to_string(),
        value_type: value_type.to_string(),
        default_value,
        description: description.to_string(),
        description_en: None,
        category: category.to_string(),
        allowlisted: true,
        min_launcher_version: None,
        last_synced_ts: None,
    }
}

/// Baseline allowlist shipped with the launcher. Covers the settings the UI
/// exposes even when the GitHub feed is unreachable.
pub fn builtin_allowlist() -> Vec<FFlagDefinition> {
    vec![
        definition(
            "DFIntTaskSchedulerTargetFps",
            "int",
            Value::from(240),
            "解除 Roblox 預設 60 FPS 上限；填入目標幀數（例如 240）。",
            "rendering",
        ),
        definition(
            "FFlagDebugGraphicsPreferD3D11",
            "bool",
            Value::from(true),
            "強制使用 Direct3D 11 渲染後端，可改善部分顯示卡的黑畫面。",
            "rendering",
        ),
        definition(
            "FFlagDebugGraphicsPreferVulkan",
            "bool",
            Value::from(false),
            "改用 Vulkan 渲染後端（僅部分顯示卡支援，需自行承擔風險）。",
            "rendering",
        ),
        definition(
            "DFIntDebugFRMQualityLevelOverride",
            "int",
            Value::from(21),
            "覆寫畫質等級（1～21，數字越高越精細）。",
            "rendering",
        ),
        definition(
            "FIntRenderShadowIntensity",
            "int",
            Value::from(0),
            "陰影強度百分比，0 表示完全關閉陰影。",
            "rendering",
        ),
        definition(
            "FFlagDisablePostFx",
            "bool",
            Value::from(false),
            "關閉後製特效（景深、泛光），可提升低階設備的幀數。",
            "rendering",
        ),
        definition(
            "DFIntS2PhysicsSenderRate",
            "int",
            Value::from(15),
            "物理同步封包頻率；提高可讓移動更平滑，但會增加流量。",
            "network",
        ),
        definition(
            "DFIntConnectionMTUSize",
            "int",
            Value::from(1400),
            "連線 MTU 大小，網路不穩定時可調低。",
            "network",
        ),
        definition(
            "FFlagHandleAltEnterFullscreenManually",
            "bool",
            Value::from(false),
            "讓 Alt+Enter 交由系統處理，避免遊戲誤切全螢幕。",
            "input",
        ),
        definition(
            "FFlagDebugSkyGray",
            "bool",
            Value::from(false),
            "將天空盒顯示為灰色，僅供除錯使用。",
            "debug",
        ),
    ]
}

/// Cached allowlist, falling back to the built-in baseline.
pub fn load_allowlist(paths: &AppPaths) -> Vec<FFlagDefinition> {
    std::fs::read_to_string(cache_file(paths))
        .ok()
        .and_then(|raw| serde_json::from_str::<Vec<FFlagDefinition>>(&raw).ok())
        .filter(|list| !list.is_empty())
        .unwrap_or_else(builtin_allowlist)
}

/// Refresh the allowlist from the GitHub feed and cache it.
///
/// A network failure is not fatal: the cache (or the built-in baseline) is
/// returned so the engine keeps working offline.
pub async fn sync(
    paths: &AppPaths,
    client: &reqwest::Client,
) -> Result<Vec<FFlagDefinition>, AppError> {
    let remote = client
        .get(ALLOWLIST_URL)
        .send()
        .await
        .and_then(|response| response.error_for_status());

    let Ok(response) = remote else {
        return Ok(load_allowlist(paths));
    };

    let Ok(mut fetched) = response.json::<Vec<FFlagDefinition>>().await else {
        return Ok(load_allowlist(paths));
    };

    if fetched.is_empty() {
        return Ok(load_allowlist(paths));
    }

    // Keep the Chinese explanations for names the feed does not describe.
    let builtin = builtin_allowlist();
    for item in &mut fetched {
        item.last_synced_ts = Some(now_ms());
        if item.description.trim().is_empty() {
            if let Some(base) = builtin.iter().find(|base| base.name == item.name) {
                item.description = base.description.clone();
            }
        }
    }

    if let Some(parent) = cache_file(paths).parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(data) = serde_json::to_vec_pretty(&fetched) {
        let _ = std::fs::write(cache_file(paths), data);
    }

    Ok(fetched)
}

/// Merge Global + per-game FFlag overrides (per-game wins).
pub fn merge_profiles(global: &GameProfile, game: Option<&GameProfile>) -> BTreeMap<String, Value> {
    let mut merged: BTreeMap<String, Value> = BTreeMap::new();

    for (name, value) in &global.fflags {
        merged.insert(name.clone(), value.clone());
    }
    if let Some(game) = game {
        for (name, value) in &game.fflags {
            merged.insert(name.clone(), value.clone());
        }
    }

    merged
}

/// Resolve the effective FFlag map for one launch.
pub fn resolve_for_launch(
    config: &AppConfig,
    game: Option<&GameProfile>,
) -> BTreeMap<String, Value> {
    merge_profiles(&config.global_profile, game)
}

/// Reject anything that is not on the allowlist.
pub fn validate(
    allowlist: &[FFlagDefinition],
    values: &BTreeMap<String, Value>,
) -> Result<(), AppError> {
    let blocked: Vec<&str> = values
        .keys()
        .filter(|name| {
            !allowlist
                .iter()
                .any(|definition| definition.allowlisted && &definition.name == *name)
        })
        .map(String::as_str)
        .collect();

    if blocked.is_empty() {
        return Ok(());
    }

    Err(AppError::with_details(
        ErrorCode::FFlagNotAllowlisted,
        format!("blocked FFlags (not allowlisted): {}", blocked.join(", ")),
    ))
}

/// Write `ClientSettings/ClientAppSettings.json` inside one version folder.
pub fn write_client_settings(
    version_dir: &Path,
    values: &BTreeMap<String, Value>,
) -> Result<(), AppError> {
    let dir = version_dir.join(CLIENT_SETTINGS_DIR);
    std::fs::create_dir_all(&dir)
        .map_err(|err| AppError::io(ErrorCode::ConfigWriteFailed, "create ClientSettings", err))?;

    let data = serde_json::to_vec_pretty(values).map_err(|err| {
        AppError::io(
            ErrorCode::ConfigWriteFailed,
            "serialize ClientAppSettings.json",
            err,
        )
    })?;

    let file = dir.join(CLIENT_SETTINGS_FILE);
    let tmp = file.with_extension("json.tmp");
    std::fs::write(&tmp, data).map_err(|err| {
        AppError::io(
            ErrorCode::ConfigWriteFailed,
            "write ClientAppSettings.json",
            err,
        )
    })?;
    std::fs::rename(&tmp, &file).map_err(|err| {
        AppError::io(
            ErrorCode::ConfigWriteFailed,
            "commit ClientAppSettings.json",
            err,
        )
    })?;

    Ok(())
}

/// Remove the override file (used by safe mode).
pub fn remove_client_settings(version_dir: &Path) -> Result<(), AppError> {
    let file = version_dir
        .join(CLIENT_SETTINGS_DIR)
        .join(CLIENT_SETTINGS_FILE);
    if file.exists() {
        std::fs::remove_file(&file).map_err(|err| {
            AppError::io(
                ErrorCode::ConfigWriteFailed,
                "remove ClientAppSettings.json",
                err,
            )
        })?;
    }
    Ok(())
}
