//! UAC-free self-install, HKCU protocol takeover and JSON persistence.
//!
//! Everything here writes under `HKEY_CURRENT_USER` and
//! `%LocalAppData%\BoltStrap`, so the launcher never requests elevation.

use std::path::{Path, PathBuf};

use serde::de::DeserializeOwned;
use serde::Serialize;
use winreg::enums::HKEY_CURRENT_USER;
use winreg::RegKey;

use crate::error::{AppError, ErrorCode};
use crate::models::config::AppConfig;
use crate::models::profile::GameProfile;
use crate::state::AppPaths;

/// `HKCU\Software\Classes\roblox-player`
pub const PROTOCOL_KEY: &str = "Software\\Classes\\roblox-player";
/// `HKCU\Software\BoltStrap`
pub const APP_KEY: &str = "Software\\BoltStrap";
/// Name of the launcher binary inside the install root.
pub const LAUNCHER_EXE: &str = "BoltStrap.exe";

/// Create the data tree, copy the launcher into `%LocalAppData%` and claim the
/// `roblox-player:` protocol. Safe to call on every start.
pub fn bootstrap(paths: &AppPaths) -> Result<(), AppError> {
    paths.ensure_dirs().map_err(|err| {
        AppError::io(
            ErrorCode::ConfigWriteFailed,
            "create the BoltStrap data directories",
            err,
        )
    })?;

    let exe = install_exe(paths)?;
    register_protocol_handler(&exe)
}

/// Copy the running binary into `%LocalAppData%\BoltStrap\BoltStrap.exe`.
///
/// A running executable cannot be overwritten, so a failed copy is ignored: the
/// dev build keeps running from its build directory and simply owns the protocol
/// with that path.
pub fn install_exe(paths: &AppPaths) -> Result<PathBuf, AppError> {
    let current = std::env::current_exe()
        .map_err(|err| AppError::io(ErrorCode::ConfigWriteFailed, "locate the running exe", err))?;
    let target = paths.root.join(LAUNCHER_EXE);

    if current != target {
        let _ = std::fs::copy(&current, &target);
        if target.exists() {
            return Ok(target);
        }
        return Ok(current);
    }

    Ok(target)
}

/// Write the `roblox-player:` protocol registration under HKCU.
pub fn register_protocol_handler(exe: &Path) -> Result<(), AppError> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let command = format!("\"{}\" \"%1\"", exe.display());

    let (protocol, _) = hkcu.create_subkey(PROTOCOL_KEY).map_err(|err| {
        AppError::io(
            ErrorCode::ConfigWriteFailed,
            "create HKCU\\Software\\Classes\\roblox-player",
            err,
        )
    })?;
    protocol
        .set_value("", &"URL:roblox-player Protocol")
        .map_err(|err| AppError::io(ErrorCode::ConfigWriteFailed, "set protocol name", err))?;
    protocol
        .set_value("URL Protocol", &"")
        .map_err(|err| AppError::io(ErrorCode::ConfigWriteFailed, "set URL Protocol", err))?;

    let (shell, _) = hkcu
        .create_subkey(format!("{PROTOCOL_KEY}\\shell\\open\\command"))
        .map_err(|err| {
            AppError::io(
                ErrorCode::ConfigWriteFailed,
                "create protocol command key",
                err,
            )
        })?;
    shell
        .set_value("", &command)
        .map_err(|err| AppError::io(ErrorCode::ConfigWriteFailed, "set protocol command", err))?;

    let (app, _) = hkcu.create_subkey(APP_KEY).map_err(|err| {
        AppError::io(
            ErrorCode::ConfigWriteFailed,
            "create HKCU\\Software\\BoltStrap",
            err,
        )
    })?;
    app.set_value("InstallPath", &exe.display().to_string())
        .map_err(|err| AppError::io(ErrorCode::ConfigWriteFailed, "set InstallPath", err))?;
    app.set_value("Version", &env!("CARGO_PKG_VERSION"))
        .map_err(|err| AppError::io(ErrorCode::ConfigWriteFailed, "set Version", err))?;

    Ok(())
}

/// The command string currently registered for `roblox-player:`.
pub fn registered_command() -> Option<String> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let key = hkcu
        .open_subkey(format!("{PROTOCOL_KEY}\\shell\\open\\command"))
        .ok()?;
    key.get_value::<String, _>("").ok()
}

/// `true` when BoltStrap owns the protocol and points at an existing binary.
pub fn protocol_handler_ok() -> bool {
    let Some(command) = registered_command() else {
        return false;
    };
    let Some(exe) = command.split('"').nth(1) else {
        return false;
    };
    Path::new(exe).exists()
}

// ---------------------------------------------------------------------------
// config.json
// ---------------------------------------------------------------------------

/// Read `config.json`. A missing file yields the defaults (first run).
pub fn load_config(paths: &AppPaths) -> Result<AppConfig, AppError> {
    if !paths.config_file.exists() {
        return Ok(AppConfig::default());
    }
    read_json(&paths.config_file, "config.json")
}

/// Write `config.json` atomically.
pub fn save_config(paths: &AppPaths, config: &AppConfig) -> Result<(), AppError> {
    write_json(&paths.config_file, config, "config.json")
}

// ---------------------------------------------------------------------------
// profiles/*.json
// ---------------------------------------------------------------------------

/// Global profile first, then every `profiles/{place_id}.json`.
pub fn load_profiles(paths: &AppPaths) -> Result<Vec<GameProfile>, AppError> {
    let global = load_config(paths)?.global_profile;
    let mut profiles = vec![global];

    if !paths.profiles_dir.exists() {
        return Ok(profiles);
    }

    let entries = std::fs::read_dir(&paths.profiles_dir).map_err(|err| {
        AppError::io(
            ErrorCode::ConfigReadFailed,
            "list the profiles directory",
            err,
        )
    })?;

    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|ext| ext.to_str()) != Some("json") {
            continue;
        }
        match read_json::<GameProfile>(&path, "profile override") {
            Ok(profile) if profile.place_id.is_some() => profiles.push(profile),
            Ok(_) => {}
            Err(err) => {
                // One broken override must not take the whole profile list down.
                eprintln!(
                    "BoltStrap: skipping unreadable profile {}: {err}",
                    path.display()
                );
            }
        }
    }

    profiles.sort_by(|a, b| a.display_name.cmp(&b.display_name));
    Ok(profiles)
}

/// Insert or replace a profile. `placeId == None` updates `config.json`.
pub fn save_profile(paths: &AppPaths, profile: &GameProfile) -> Result<(), AppError> {
    match profile.place_id.as_deref() {
        None => {
            let mut config = load_config(paths)?;
            config.global_profile = profile.clone();
            save_config(paths, &config)
        }
        Some(place_id) => {
            std::fs::create_dir_all(&paths.profiles_dir).map_err(|err| {
                AppError::io(
                    ErrorCode::ConfigWriteFailed,
                    "create the profiles directory",
                    err,
                )
            })?;
            write_json(&profile_file(paths, place_id), profile, "profile override")
        }
    }
}

/// Delete one per-game override.
pub fn delete_profile(paths: &AppPaths, place_id: &str) -> Result<(), AppError> {
    let file = profile_file(paths, place_id);
    if !file.exists() {
        return Err(AppError::with_details(
            ErrorCode::ConfigReadFailed,
            format!("no profile override for place_id={place_id}"),
        ));
    }
    std::fs::remove_file(&file).map_err(|err| {
        AppError::io(
            ErrorCode::ConfigWriteFailed,
            "delete the profile override",
            err,
        )
    })
}

fn profile_file(paths: &AppPaths, place_id: &str) -> PathBuf {
    paths.profiles_dir.join(format!("{place_id}.json"))
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

fn read_json<T: DeserializeOwned>(path: &Path, label: &str) -> Result<T, AppError> {
    let raw = std::fs::read_to_string(path)
        .map_err(|err| AppError::io(ErrorCode::ConfigReadFailed, label, err))?;
    serde_json::from_str(&raw).map_err(|err| AppError::io(ErrorCode::ConfigReadFailed, label, err))
}

fn write_json<T: Serialize>(path: &Path, value: &T, label: &str) -> Result<(), AppError> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|err| AppError::io(ErrorCode::ConfigWriteFailed, label, err))?;
    }

    let data = serde_json::to_vec_pretty(value)
        .map_err(|err| AppError::io(ErrorCode::ConfigWriteFailed, label, err))?;

    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, data)
        .map_err(|err| AppError::io(ErrorCode::ConfigWriteFailed, label, err))?;
    std::fs::rename(&tmp, path)
        .map_err(|err| AppError::io(ErrorCode::ConfigWriteFailed, label, err))?;
    Ok(())
}
