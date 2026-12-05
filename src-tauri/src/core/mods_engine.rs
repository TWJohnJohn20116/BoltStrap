//! Appearance package engine: hardlink mounting, conflict scanning and
//! `.boltpack` import / export.
//!
//! Mounting never touches the client binary: each mod file is hard-linked (or
//! copied when the mods folder lives on another volume) into the version folder,
//! and every file we replace is backed up first so [`restore`] can put the
//! original back byte for byte.

use std::collections::BTreeMap;
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::{AppError, ErrorCode};
use crate::models::modpack::{BoltPackFile, BoltPackManifest, ModConflict, ModPack};
use crate::state::{now_ms, AppPaths};

/// Manifest file at the root of every installed mod.
pub const MOD_MANIFEST: &str = "manifest.json";
/// BoltStrap-owned per-mod state (enabled / priority). Never exported.
pub const MOD_STATE: &str = ".boltstrap-state.json";
const MANIFEST_SCHEMA: u32 = 1;

/// Per-mod state, kept out of the portable manifest.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ModState {
    #[serde(default = "default_true")]
    enabled: bool,
    #[serde(default)]
    priority: usize,
}

impl Default for ModState {
    fn default() -> Self {
        Self {
            enabled: true,
            priority: 0,
        }
    }
}

fn default_true() -> bool {
    true
}

/// One file that survives the priority pass.
#[derive(Debug, Clone)]
struct Planned {
    relative: String,
    mod_id: String,
    source: PathBuf,
    shadowed: Vec<String>,
}

/// One mounted file, recorded so it can be reverted.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MountEntry {
    pub relative_path: String,
    pub mod_id: String,
    /// Backup path relative to `cache/backups/{version}`, when a native file was replaced.
    pub backup: Option<String>,
    /// `true` when the file was hard-linked, `false` when it had to be copied.
    pub linked: bool,
}

/// The full mount record for one client version.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MountRecord {
    pub version: String,
    pub entries: Vec<MountEntry>,
}

// ---------------------------------------------------------------------------
// Discovery
// ---------------------------------------------------------------------------

/// Read every installed package, sorted by priority.
pub fn list_mods(paths: &AppPaths) -> Result<Vec<ModPack>, AppError> {
    let mut mods = Vec::new();
    let Ok(entries) = std::fs::read_dir(&paths.mods_dir) else {
        return Ok(mods);
    };

    for entry in entries.flatten() {
        if !entry.path().is_dir() {
            continue;
        }
        let dir = entry.path();
        let folder_id = entry.file_name().to_string_lossy().into_owned();
        let manifest = load_manifest(&dir);
        let state = load_state(&dir);

        let (id, name, author, version, category, preview) = match &manifest {
            Some(manifest) => (
                manifest.id.clone(),
                manifest.name.clone(),
                manifest.author.clone(),
                manifest.version.clone(),
                manifest.category.clone(),
                manifest.preview_image.clone(),
            ),
            None => (
                folder_id.clone(),
                folder_id.clone(),
                "Unknown".to_string(),
                "0.0.0".to_string(),
                "bundle".to_string(),
                None,
            ),
        };

        mods.push(ModPack {
            id,
            name,
            author,
            version,
            category,
            enabled: state.enabled,
            priority: state.priority,
            preview_image: preview,
            file_count: mod_files(&dir).len(),
        });
    }

    mods.sort_by_key(|pack| (pack.priority, pack.name.clone()));
    Ok(mods)
}

/// Files of one package, relative to its folder, with forward slashes.
pub fn mod_files(dir: &Path) -> Vec<String> {
    let mut files = Vec::new();
    collect_files(dir, dir, &mut files);
    files.sort();
    files
}

fn collect_files(root: &Path, current: &Path, out: &mut Vec<String>) {
    let Ok(entries) = std::fs::read_dir(current) else {
        return;
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_files(root, &path, out);
            continue;
        }
        let Ok(relative) = path.strip_prefix(root) else {
            continue;
        };
        let relative = relative.to_string_lossy().replace('\\', "/");
        if relative == MOD_MANIFEST || relative == MOD_STATE {
            continue;
        }
        out.push(relative);
    }
}

fn load_manifest(dir: &Path) -> Option<BoltPackManifest> {
    let raw = std::fs::read_to_string(dir.join(MOD_MANIFEST)).ok()?;
    serde_json::from_str(&raw).ok()
}

fn load_state(dir: &Path) -> ModState {
    std::fs::read_to_string(dir.join(MOD_STATE))
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn save_state(dir: &Path, state: &ModState) -> Result<(), AppError> {
    let data = serde_json::to_vec_pretty(state)
        .map_err(|err| AppError::io(ErrorCode::ConfigWriteFailed, "serialize mod state", err))?;
    std::fs::write(dir.join(MOD_STATE), data)
        .map_err(|err| AppError::io(ErrorCode::ConfigWriteFailed, "write mod state", err))
}

// ---------------------------------------------------------------------------
// Priority / conflict planning
// ---------------------------------------------------------------------------

/// Enabled packages in priority order, with the winner of every path decided.
fn plan(paths: &AppPaths) -> Result<Vec<Planned>, AppError> {
    let mut ordered: Vec<ModPack> = list_mods(paths)?
        .into_iter()
        .filter(|pack| pack.enabled)
        .collect();
    ordered.sort_by_key(|pack| pack.priority);

    let mut planned: Vec<Planned> = Vec::new();
    let mut seen: BTreeMap<String, usize> = BTreeMap::new();

    for pack in &ordered {
        let dir = paths.mods_dir.join(&pack.id);
        for relative in mod_files(&dir) {
            match seen.get(&relative) {
                Some(&index) => planned[index].shadowed.push(pack.id.clone()),
                None => {
                    seen.insert(relative.clone(), planned.len());
                    planned.push(Planned {
                        relative: relative.clone(),
                        mod_id: pack.id.clone(),
                        source: dir.join(&relative),
                        shadowed: Vec::new(),
                    });
                }
            }
        }
    }

    Ok(planned)
}

fn conflicts_from(planned: &[Planned]) -> Vec<ModConflict> {
    planned
        .iter()
        .filter(|item| !item.shadowed.is_empty())
        .map(|item| ModConflict {
            relative_path: item.relative.clone(),
            winner_mod_id: item.mod_id.clone(),
            shadowed_mod_ids: item.shadowed.clone(),
        })
        .collect()
}

/// Conflict table without touching the client folder.
pub fn conflicts(paths: &AppPaths) -> Result<Vec<ModConflict>, AppError> {
    Ok(conflicts_from(&plan(paths)?))
}

/// Enable / disable one package.
pub fn set_enabled(paths: &AppPaths, mod_id: &str, enabled: bool) -> Result<(), AppError> {
    let dir = paths.mods_dir.join(mod_id);
    if !dir.exists() {
        return Err(AppError::with_details(
            ErrorCode::ModPackInvalidFormat,
            format!("unknown mod id: {mod_id}"),
        ));
    }

    let mut state = load_state(&dir);
    state.enabled = enabled;
    save_state(&dir, &state)
}

/// Rewrite priorities from an explicit order (`0` = highest).
pub fn reorder(paths: &AppPaths, ordered_mod_ids: &[String]) -> Result<(), AppError> {
    for (priority, mod_id) in ordered_mod_ids.iter().enumerate() {
        let dir = paths.mods_dir.join(mod_id);
        if !dir.exists() {
            continue;
        }
        let mut state = load_state(&dir);
        state.priority = priority;
        save_state(&dir, &state)?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Mount / restore
// ---------------------------------------------------------------------------

fn version_dir(paths: &AppPaths, version: &str) -> PathBuf {
    paths.versions_dir.join(version)
}

fn record_file(paths: &AppPaths, version: &str) -> PathBuf {
    paths
        .cache_dir
        .join("mounts")
        .join(format!("{version}.json"))
}

fn backups_root(paths: &AppPaths, version: &str) -> PathBuf {
    paths.cache_dir.join("backups").join(version)
}

/// Mount the enabled packages into one client version and return the conflicts.
pub fn apply(paths: &AppPaths, version: &str) -> Result<Vec<ModConflict>, AppError> {
    restore(paths, version)?;

    let planned = plan(paths)?;
    let target_root = version_dir(paths, version);
    let mut record = MountRecord {
        version: version.to_string(),
        entries: Vec::new(),
    };

    for item in &planned {
        mount_one(paths, version, &target_root, item, &mut record)?;
    }

    save_record(paths, version, &record)?;
    Ok(conflicts_from(&planned))
}

fn mount_one(
    paths: &AppPaths,
    version: &str,
    target_root: &Path,
    item: &Planned,
    record: &mut MountRecord,
) -> Result<(), AppError> {
    let target = target_root.join(&item.relative);
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|err| {
            AppError::io(ErrorCode::HardlinkFailed, "create the mount folder", err)
        })?;
    }

    // Back up any native file we are about to replace. If the backup fails we
    // leave the original alone instead of destroying it.
    let mut backup = None;
    if target.exists() {
        let backup_path = backups_root(paths, version).join(&item.relative);
        if !backup_path.exists() {
            if let Some(parent) = backup_path.parent() {
                std::fs::create_dir_all(parent).map_err(|err| {
                    AppError::io(ErrorCode::HardlinkFailed, "create the backup folder", err)
                })?;
            }
            std::fs::copy(&target, &backup_path).map_err(|err| {
                AppError::io(
                    ErrorCode::HardlinkFailed,
                    "back up the original client file",
                    err,
                )
            })?;
        }
        backup = Some(item.relative.clone());
        std::fs::remove_file(&target).map_err(|err| {
            AppError::io(ErrorCode::HardlinkFailed, "replace the client file", err)
        })?;
    }

    // Hardlink first (zero extra disk), copy only across volumes / filesystems.
    let linked = match std::fs::hard_link(&item.source, &target) {
        Ok(()) => true,
        Err(_) => {
            std::fs::copy(&item.source, &target)
                .map_err(|err| AppError::io(ErrorCode::HardlinkFailed, "copy the mod file", err))?;
            false
        }
    };

    record.entries.push(MountEntry {
        relative_path: item.relative.clone(),
        mod_id: item.mod_id.clone(),
        backup,
        linked,
    });

    Ok(())
}

fn save_record(paths: &AppPaths, version: &str, record: &MountRecord) -> Result<(), AppError> {
    let file = record_file(paths, version);
    if let Some(parent) = file.parent() {
        std::fs::create_dir_all(parent).map_err(|err| {
            AppError::io(
                ErrorCode::ConfigWriteFailed,
                "create the mounts folder",
                err,
            )
        })?;
    }

    let data = serde_json::to_vec_pretty(record).map_err(|err| {
        AppError::io(
            ErrorCode::ConfigWriteFailed,
            "serialize the mount record",
            err,
        )
    })?;
    std::fs::write(&file, data)
        .map_err(|err| AppError::io(ErrorCode::ConfigWriteFailed, "write the mount record", err))
}

fn load_record(paths: &AppPaths, version: &str) -> Option<MountRecord> {
    let raw = std::fs::read_to_string(record_file(paths, version)).ok()?;
    serde_json::from_str(&raw).ok()
}

/// Remove every mounted file and put the original client files back.
pub fn restore(paths: &AppPaths, version: &str) -> Result<(), AppError> {
    let Some(record) = load_record(paths, version) else {
        return Ok(());
    };

    let target_root = version_dir(paths, version);
    for entry in &record.entries {
        let target = target_root.join(&entry.relative_path);
        if target.exists() {
            let _ = std::fs::remove_file(&target);
        }

        if let Some(backup) = &entry.backup {
            let source = backups_root(paths, version).join(backup);
            if source.exists() {
                if let Some(parent) = target.parent() {
                    let _ = std::fs::create_dir_all(parent);
                }
                std::fs::copy(&source, &target).map_err(|err| {
                    AppError::io(
                        ErrorCode::HardlinkFailed,
                        "restore the original client file",
                        err,
                    )
                })?;
                let _ = std::fs::remove_file(&source);
            }
        }
    }

    let _ = std::fs::remove_file(record_file(paths, version));
    let backups = backups_root(paths, version);
    if backups.exists() {
        let _ = std::fs::remove_dir_all(backups);
    }

    Ok(())
}

/// Re-apply the current mod set to the installed version (used after every
/// enable / disable / reorder).
pub fn refresh(paths: &AppPaths) -> Result<Vec<ModConflict>, AppError> {
    match crate::core::updater::installed_version(paths) {
        Some(version) => apply(paths, &version),
        None => conflicts(paths),
    }
}

// ---------------------------------------------------------------------------
// Import / export / delete
// ---------------------------------------------------------------------------

/// Import a `.boltpack` archive or a legacy Corestrap / Bloxstrap
/// `Modifications` folder.
pub fn import(paths: &AppPaths, source: &Path) -> Result<ModPack, AppError> {
    if !source.exists() {
        return Err(AppError::with_details(
            ErrorCode::ModPackInvalidFormat,
            format!("path does not exist: {}", source.display()),
        ));
    }

    std::fs::create_dir_all(&paths.mods_dir)
        .map_err(|err| AppError::io(ErrorCode::ConfigWriteFailed, "create the mods folder", err))?;

    if source.is_dir() {
        import_folder(paths, source)
    } else {
        import_archive(paths, source)
    }
}

fn import_folder(paths: &AppPaths, source: &Path) -> Result<ModPack, AppError> {
    let manifest = load_manifest(source);
    let fallback_name = source
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| "mod".to_string());

    let id = unique_mod_id(
        paths,
        &manifest
            .as_ref()
            .map(|manifest| manifest.id.clone())
            .unwrap_or_else(|| slug(&fallback_name)),
    );

    let target = paths.mods_dir.join(&id);
    copy_tree(source, &target)?;

    let manifest = manifest.unwrap_or_else(|| synthesize_manifest(&id, &fallback_name, "bundle"));
    let manifest = BoltPackManifest {
        id: id.clone(),
        ..manifest
    };
    write_manifest(&target, &manifest)?;

    let state = ModState {
        enabled: true,
        priority: next_priority(paths),
    };
    save_state(&target, &state)?;

    Ok(to_mod_pack(&target, &manifest, &state))
}

fn import_archive(paths: &AppPaths, source: &Path) -> Result<ModPack, AppError> {
    let file = std::fs::File::open(source)
        .map_err(|err| AppError::io(ErrorCode::ModPackInvalidFormat, "open the archive", err))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|err| {
        AppError::with_details(
            ErrorCode::ModPackInvalidFormat,
            format!("not a valid zip archive: {err}"),
        )
    })?;

    let manifest = archive.by_name(MOD_MANIFEST).ok().and_then(|mut entry| {
        let mut raw = String::new();
        std::io::Read::read_to_string(&mut entry, &mut raw).ok()?;
        serde_json::from_str::<BoltPackManifest>(&raw).ok()
    });

    let fallback_name = source
        .file_stem()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| "mod".to_string());

    let id = unique_mod_id(
        paths,
        &manifest
            .as_ref()
            .map(|manifest| manifest.id.clone())
            .unwrap_or_else(|| slug(&fallback_name)),
    );

    let target = paths.mods_dir.join(&id);
    std::fs::create_dir_all(&target)
        .map_err(|err| AppError::io(ErrorCode::ConfigWriteFailed, "create the mod folder", err))?;

    for index in 0..archive.len() {
        let mut entry = archive.by_index(index).map_err(|err| {
            AppError::with_details(
                ErrorCode::ModPackInvalidFormat,
                format!("read archive entry: {err}"),
            )
        })?;

        let Some(relative) = entry.enclosed_name() else {
            continue;
        };
        if relative == Path::new(MOD_MANIFEST) {
            continue;
        }

        let out_path = target.join(relative);
        if entry.is_dir() {
            std::fs::create_dir_all(&out_path).map_err(|err| {
                AppError::io(
                    ErrorCode::ModPackInvalidFormat,
                    "create package folder",
                    err,
                )
            })?;
            continue;
        }
        if let Some(parent) = out_path.parent() {
            std::fs::create_dir_all(parent).map_err(|err| {
                AppError::io(
                    ErrorCode::ModPackInvalidFormat,
                    "create package folder",
                    err,
                )
            })?;
        }
        let mut out = std::fs::File::create(&out_path).map_err(|err| {
            AppError::io(ErrorCode::ModPackInvalidFormat, "create package file", err)
        })?;
        std::io::copy(&mut entry, &mut out).map_err(|err| {
            AppError::io(ErrorCode::ModPackInvalidFormat, "write package file", err)
        })?;
    }

    let manifest = manifest.unwrap_or_else(|| synthesize_manifest(&id, &fallback_name, "bundle"));
    let manifest = BoltPackManifest {
        id: id.clone(),
        ..manifest
    };
    write_manifest(&target, &manifest)?;

    let state = ModState {
        enabled: true,
        priority: next_priority(paths),
    };
    save_state(&target, &state)?;

    Ok(to_mod_pack(&target, &manifest, &state))
}

/// Package the selected mods into `.boltpack`, with a BLAKE3 digest per file.
pub fn export(
    paths: &AppPaths,
    mod_ids: &[String],
    output: &Path,
    mut meta: BoltPackManifest,
) -> Result<(), AppError> {
    if mod_ids.is_empty() {
        return Err(AppError::with_details(
            ErrorCode::ModPackInvalidFormat,
            "no mod selected for export",
        ));
    }

    if let Some(parent) = output.parent() {
        std::fs::create_dir_all(parent).map_err(|err| {
            AppError::io(
                ErrorCode::ConfigWriteFailed,
                "create the export folder",
                err,
            )
        })?;
    }

    let file = std::fs::File::create(output)
        .map_err(|err| AppError::io(ErrorCode::ConfigWriteFailed, "create the .boltpack", err))?;
    let mut writer = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);

    let mut files: Vec<BoltPackFile> = Vec::new();

    for mod_id in mod_ids {
        let dir = paths.mods_dir.join(mod_id);
        if !dir.exists() {
            return Err(AppError::with_details(
                ErrorCode::ModPackInvalidFormat,
                format!("unknown mod id: {mod_id}"),
            ));
        }

        for relative in mod_files(&dir) {
            let bytes = std::fs::read(dir.join(&relative)).map_err(|err| {
                AppError::io(ErrorCode::ModPackInvalidFormat, "read a mod file", err)
            })?;

            files.push(BoltPackFile {
                path: relative.clone(),
                blake3: Some(blake3::hash(&bytes).to_hex().to_string()),
                size: Some(bytes.len() as u64),
            });

            writer.start_file(&relative, options).map_err(|err| {
                AppError::with_details(
                    ErrorCode::ModPackInvalidFormat,
                    format!("add {relative} to the archive: {err}"),
                )
            })?;
            writer.write_all(&bytes).map_err(|err| {
                AppError::io(ErrorCode::ModPackInvalidFormat, "write the archive", err)
            })?;
        }
    }

    meta.files = files;
    meta.created_at_ts = Some(now_ms());
    if meta.id.is_empty() {
        meta.id = slug(&meta.name);
    }

    let manifest = serde_json::to_vec_pretty(&meta).map_err(|err| {
        AppError::io(
            ErrorCode::ModPackInvalidFormat,
            "serialize manifest.json",
            err,
        )
    })?;

    writer.start_file(MOD_MANIFEST, options).map_err(|err| {
        AppError::with_details(
            ErrorCode::ModPackInvalidFormat,
            format!("add manifest.json: {err}"),
        )
    })?;
    writer
        .write_all(&manifest)
        .map_err(|err| AppError::io(ErrorCode::ModPackInvalidFormat, "write manifest.json", err))?;

    writer.finish().map_err(|err| {
        AppError::with_details(
            ErrorCode::ModPackInvalidFormat,
            format!("finalize the archive: {err}"),
        )
    })?;

    Ok(())
}

/// Delete a package and drop its mount record so nothing stays linked.
pub fn delete(paths: &AppPaths, mod_id: &str) -> Result<(), AppError> {
    let dir = paths.mods_dir.join(mod_id);
    if !dir.exists() {
        return Err(AppError::with_details(
            ErrorCode::ModPackInvalidFormat,
            format!("unknown mod id: {mod_id}"),
        ));
    }

    if let Some(version) = crate::core::updater::installed_version(paths) {
        restore(paths, &version)?;
    }

    std::fs::remove_dir_all(&dir)
        .map_err(|err| AppError::io(ErrorCode::HardlinkFailed, "delete the mod folder", err))
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

fn to_mod_pack(dir: &Path, manifest: &BoltPackManifest, state: &ModState) -> ModPack {
    ModPack {
        id: manifest.id.clone(),
        name: manifest.name.clone(),
        author: manifest.author.clone(),
        version: manifest.version.clone(),
        category: manifest.category.clone(),
        enabled: state.enabled,
        priority: state.priority,
        preview_image: manifest.preview_image.clone(),
        file_count: mod_files(dir).len(),
    }
}

fn write_manifest(dir: &Path, manifest: &BoltPackManifest) -> Result<(), AppError> {
    let data = serde_json::to_vec_pretty(manifest).map_err(|err| {
        AppError::io(
            ErrorCode::ModPackInvalidFormat,
            "serialize manifest.json",
            err,
        )
    })?;
    std::fs::write(dir.join(MOD_MANIFEST), data)
        .map_err(|err| AppError::io(ErrorCode::ModPackInvalidFormat, "write manifest.json", err))
}

fn synthesize_manifest(id: &str, name: &str, category: &str) -> BoltPackManifest {
    BoltPackManifest {
        schema_version: MANIFEST_SCHEMA,
        id: id.to_string(),
        name: name.to_string(),
        author: "Unknown".to_string(),
        version: "1.0.0".to_string(),
        description: Some("Imported from a legacy Modifications folder".to_string()),
        category: category.to_string(),
        preview_image: None,
        homepage: None,
        min_launcher_version: Some(env!("CARGO_PKG_VERSION").to_string()),
        files: Vec::new(),
        created_at_ts: Some(now_ms()),
    }
}

fn copy_tree(source: &Path, target: &Path) -> Result<(), AppError> {
    std::fs::create_dir_all(target).map_err(|err| {
        AppError::io(
            ErrorCode::ModPackInvalidFormat,
            "create the mod folder",
            err,
        )
    })?;

    let entries = std::fs::read_dir(source).map_err(|err| {
        AppError::io(
            ErrorCode::ModPackInvalidFormat,
            "read the source folder",
            err,
        )
    })?;

    for entry in entries.flatten() {
        let path = entry.path();
        let destination = target.join(entry.file_name());

        if path.is_dir() {
            copy_tree(&path, &destination)?;
            continue;
        }

        if path
            .file_name()
            .map(|name| name == MOD_STATE)
            .unwrap_or(false)
        {
            continue;
        }

        std::fs::copy(&path, &destination)
            .map_err(|err| AppError::io(ErrorCode::ModPackInvalidFormat, "copy a mod file", err))?;
    }

    Ok(())
}

fn next_priority(paths: &AppPaths) -> usize {
    list_mods(paths)
        .map(|mods| mods.iter().map(|pack| pack.priority + 1).max().unwrap_or(0))
        .unwrap_or(0)
}

fn unique_mod_id(paths: &AppPaths, candidate: &str) -> String {
    let base = if candidate.trim().is_empty() {
        "mod".to_string()
    } else {
        slug(candidate)
    };

    if !paths.mods_dir.join(&base).exists() {
        return base;
    }

    for suffix in 2..1000 {
        let candidate = format!("{base}-{suffix}");
        if !paths.mods_dir.join(&candidate).exists() {
            return candidate;
        }
    }

    format!("{base}-{}", now_ms())
}

/// `"Cool Cursor Pack"` -> `"cool-cursor-pack"`.
fn slug(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut last_dash = false;

    for ch in input.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            last_dash = false;
        } else if !last_dash && !out.is_empty() {
            out.push('-');
            last_dash = true;
        }
    }

    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "mod".to_string()
    } else {
        trimmed
    }
}
