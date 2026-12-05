//! Roblox client version discovery, download and pure-client restore.
//!
//! Progress is pushed to the splash window through the typed
//! `launch-progress` event.

use std::io::Cursor;
use std::path::PathBuf;

use serde::Deserialize;
use tauri::AppHandle;
use tauri_specta::Event;

use crate::error::{AppError, ErrorCode};
use crate::models::events::LaunchProgress;
use crate::state::AppPaths;

/// Official client-version endpoint.
pub const VERSION_ENDPOINT: &str =
    "https://clientsettingscdn.roblox.com/v2/client-version/WindowsPlayer";
/// Package CDN root.
pub const CDN_ROOT: &str = "https://setup.rbxcdn.com";
/// Marker file written after a successful extraction.
const READY_MARKER: &str = ".boltstrap-ready";
/// Written next to the client so it can locate its content folder.
const APP_SETTINGS_FILE: &str = "AppSettings.xml";

/// `AppSettings.xml` content required for `RobloxPlayerBeta.exe` to boot.
pub const APP_SETTINGS_XML: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<Settings>
	<ContentFolder>content</ContentFolder>
	<BaseUrl>http://www.roblox.com</BaseUrl>
</Settings>
"#;

/// Where each deployment package is extracted inside the version folder.
///
/// Roblox ships one zip per content root; extracting everything into the version
/// root produces a client that starts but renders nothing.
pub fn package_directory(package: &str) -> &'static str {
    match package {
        "content-avatar.zip" => "content/avatar",
        "content-configs.zip" => "content/configs",
        "content-fonts.zip" => "content/fonts",
        "content-models.zip" => "content/models",
        "content-sky.zip" => "content/sky",
        "content-sounds.zip" => "content/sounds",
        "content-stylesheets.zip" => "content/stylesheets",
        "content-terrain.zip" => "content/terrain",
        "content-textures2.zip" => "content/textures",
        "content-textures3.zip" => "content/textures",
        "content-platform-fonts.zip" => "PlatformContent/pc/fonts",
        "content-platform-stylesheets.zip" => "PlatformContent/pc/css",
        "extracontent-fonts.zip" => "ExtraContent/fonts",
        "extracontent-luapackages.zip" => "ExtraContent/LuaPackages",
        "extracontent-models.zip" => "ExtraContent/models",
        "extracontent-places.zip" => "ExtraContent/places",
        "extracontent-scripts.zip" => "ExtraContent/scripts",
        "extracontent-textures.zip" => "ExtraContent/textures",
        "extracontent-translations.zip" => "ExtraContent/translations",
        "shaders.zip" => "shaders",
        "ssl.zip" => "ssl",
        // RobloxApp.zip / Libraries.zip / WebView2.zip / anything unknown: version root.
        _ => "",
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClientVersionResponse {
    client_version_upload: String,
}

/// Push one `launch-progress` event. Errors are intentionally ignored: a closed
/// splash window must not fail a launch.
pub fn emit_progress(app: &AppHandle, stage: &str, percent: u8, message_key: &str) {
    let _ = LaunchProgress {
        stage: stage.to_string(),
        percent,
        message_key: message_key.to_string(),
    }
    .emit(app);
}

/// Latest WindowsPlayer version, e.g. `version-9c3f...`.
pub async fn latest_version(client: &reqwest::Client) -> Result<String, AppError> {
    let response = client
        .get(VERSION_ENDPOINT)
        .send()
        .await
        .map_err(|err| AppError::network("GET client-version/WindowsPlayer", err))?;

    if !response.status().is_success() {
        return Err(AppError::with_details(
            ErrorCode::RobloxUpdateFailed,
            format!(
                "client-version/WindowsPlayer returned HTTP {}",
                response.status()
            ),
        ));
    }

    let body: ClientVersionResponse = response
        .json()
        .await
        .map_err(|err| AppError::network("decode client-version/WindowsPlayer", err))?;

    Ok(body.client_version_upload)
}

/// The newest locally installed version, if any.
pub fn installed_version(paths: &AppPaths) -> Option<String> {
    let entries = std::fs::read_dir(&paths.versions_dir).ok()?;

    let mut best: Option<(std::time::SystemTime, String)> = None;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if !paths.player_exe(&name).exists() {
            continue;
        }
        let modified = entry
            .metadata()
            .and_then(|meta| meta.modified())
            .unwrap_or(std::time::UNIX_EPOCH);
        if best.as_ref().map(|(ts, _)| modified > *ts).unwrap_or(true) {
            best = Some((modified, name));
        }
    }

    best.map(|(_, name)| name)
}

/// `true` when the given version is extracted and marked ready.
pub fn version_ready(paths: &AppPaths, version: &str) -> bool {
    paths.player_exe(version).exists()
        && paths.versions_dir.join(version).join(READY_MARKER).exists()
}

/// Ensure the newest client is present, downloading it when needed.
pub async fn ensure_version(
    app: &AppHandle,
    paths: &AppPaths,
    client: &reqwest::Client,
) -> Result<String, AppError> {
    emit_progress(app, "checking-update", 5, "launch.stage_checking_update");

    let latest = latest_version(client).await?;
    if version_ready(paths, &latest) {
        emit_progress(app, "checking-update", 100, "launch.stage_ready");
        return Ok(latest);
    }

    download_version(app, paths, client, &latest).await?;
    Ok(latest)
}

async fn download_version(
    app: &AppHandle,
    paths: &AppPaths,
    client: &reqwest::Client,
    version: &str,
) -> Result<(), AppError> {
    let packages = fetch_packages(client, version).await;
    let total = packages.len().max(1);

    for (index, package) in packages.iter().enumerate() {
        let url = format!("{CDN_ROOT}/{version}-{package}");
        let bytes = client
            .get(&url)
            .send()
            .await
            .map_err(|err| AppError::network(&format!("GET {url}"), err))?
            .error_for_status()
            .map_err(|err| {
                AppError::with_details(
                    ErrorCode::RobloxUpdateFailed,
                    format!("download {url}: {err}"),
                )
            })?
            .bytes()
            .await
            .map_err(|err| AppError::network(&format!("read {url}"), err))?
            .to_vec();

        // Each package owns one content root - see package_directory().
        let target = paths
            .versions_dir
            .join(version)
            .join(package_directory(package));
        tokio::task::spawn_blocking(move || extract_zip(&target, bytes))
            .await
            .map_err(|err| {
                AppError::with_details(ErrorCode::RobloxUpdateFailed, err.to_string())
            })??;

        let percent = 10 + ((index + 1) as u8).saturating_mul(80) / total as u8;
        emit_progress(app, "downloading", percent, "launch.stage_checking_update");
    }

    let version_dir = paths.versions_dir.join(version);

    // The client refuses to boot without AppSettings.xml.
    std::fs::write(version_dir.join(APP_SETTINGS_FILE), APP_SETTINGS_XML)
        .map_err(|err| AppError::io(ErrorCode::RobloxUpdateFailed, "write AppSettings.xml", err))?;

    std::fs::write(version_dir.join(READY_MARKER), b"ok").map_err(|err| {
        AppError::io(
            ErrorCode::RobloxUpdateFailed,
            "write the version marker",
            err,
        )
    })?;

    emit_progress(app, "starting", 95, "launch.stage_starting");
    Ok(())
}

/// Read `rbxPkgManifest.txt` and return the package file names.
async fn fetch_packages(client: &reqwest::Client, version: &str) -> Vec<String> {
    let url = format!("{CDN_ROOT}/{version}-rbxPkgManifest.txt");

    let Ok(response) = client.get(&url).send().await else {
        return vec!["RobloxApp.zip".to_string()];
    };
    if !response.status().is_success() {
        return vec!["RobloxApp.zip".to_string()];
    }

    let Ok(text) = response.text().await else {
        return vec!["RobloxApp.zip".to_string()];
    };

    let packages: Vec<String> = text
        .lines()
        .map(str::trim)
        .filter(|line| line.ends_with(".zip"))
        .map(str::to_string)
        .collect();

    if packages.is_empty() {
        vec!["RobloxApp.zip".to_string()]
    } else {
        packages
    }
}

/// Extract one package into `target`, rejecting path traversal.
fn extract_zip(target: &PathBuf, bytes: Vec<u8>) -> Result<(), AppError> {
    std::fs::create_dir_all(target).map_err(|err| {
        AppError::io(
            ErrorCode::RobloxUpdateFailed,
            "create the version folder",
            err,
        )
    })?;

    let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|err| {
        AppError::with_details(
            ErrorCode::RobloxUpdateFailed,
            format!("open package archive: {err}"),
        )
    })?;

    for index in 0..archive.len() {
        let mut entry = archive.by_index(index).map_err(|err| {
            AppError::with_details(
                ErrorCode::RobloxUpdateFailed,
                format!("read archive entry: {err}"),
            )
        })?;

        let Some(relative) = entry.enclosed_name() else {
            continue;
        };
        let out_path = target.join(relative);

        if entry.is_dir() {
            std::fs::create_dir_all(&out_path).map_err(|err| {
                AppError::io(ErrorCode::RobloxUpdateFailed, "create package folder", err)
            })?;
            continue;
        }

        if let Some(parent) = out_path.parent() {
            std::fs::create_dir_all(parent).map_err(|err| {
                AppError::io(ErrorCode::RobloxUpdateFailed, "create package folder", err)
            })?;
        }

        let mut out = std::fs::File::create(&out_path).map_err(|err| {
            AppError::io(ErrorCode::RobloxUpdateFailed, "create package file", err)
        })?;
        std::io::copy(&mut entry, &mut out).map_err(|err| {
            AppError::io(ErrorCode::RobloxUpdateFailed, "write package file", err)
        })?;
    }

    Ok(())
}

/// `restore_clean_roblox`: wipe caches and the managed client folder, then
/// re-download the official package set.
pub async fn restore_clean(
    app: &AppHandle,
    paths: &AppPaths,
    client: &reqwest::Client,
) -> Result<(), AppError> {
    emit_progress(app, "restoring", 5, "launch.stage_checking_update");

    // Phase 3: restore the original files before the folder is deleted.
    for version in installed_versions(paths) {
        let _ = crate::core::mods_engine::restore(paths, &version);
    }

    if paths.versions_dir.exists() {
        std::fs::remove_dir_all(&paths.versions_dir).map_err(|err| {
            AppError::io(
                ErrorCode::RobloxUpdateFailed,
                "remove the Versions folder",
                err,
            )
        })?;
    }

    if paths.cache_dir.exists() {
        let _ = std::fs::remove_dir_all(&paths.cache_dir);
    }
    std::fs::create_dir_all(&paths.cache_dir).map_err(|err| {
        AppError::io(
            ErrorCode::ConfigWriteFailed,
            "recreate the cache folder",
            err,
        )
    })?;

    let latest = latest_version(client).await?;
    download_version(app, paths, client, &latest).await?;

    emit_progress(app, "done", 100, "launch.stage_ready");
    Ok(())
}

/// Every installed version directory (used by restore / mount cleanup).
pub fn installed_versions(paths: &AppPaths) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(&paths.versions_dir) else {
        return Vec::new();
    };

    entries
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .collect()
}
