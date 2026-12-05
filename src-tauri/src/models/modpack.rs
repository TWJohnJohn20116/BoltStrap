//! Mod package models (`%LocalAppData%\BoltStrap\mods\<id>\manifest.json`).

use serde::{Deserialize, Serialize};

/// An installed appearance package.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ModPack {
    pub id: String,
    pub name: String,
    pub author: String,
    pub version: String,
    /// `"cursor"` | `"font"` | `"sound"` | `"skybox"` | `"bundle"`.
    pub category: String,
    pub enabled: bool,
    /// Lower number wins. `0` has the highest priority.
    pub priority: usize,
    pub preview_image: Option<String>,
    pub file_count: usize,
}

/// One file claimed by more than one enabled package.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ModConflict {
    /// Path relative to the Roblox `content` root.
    pub relative_path: String,
    /// The package whose file is actually linked.
    pub winner_mod_id: String,
    /// Packages that lost, ordered by ascending priority.
    pub shadowed_mod_ids: Vec<String>,
}

/// `.boltpack` manifest (`manifest.json` at the archive root).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BoltPackManifest {
    /// Manifest schema version, currently `1`.
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    pub author: String,
    pub version: String,
    pub description: Option<String>,
    pub category: String,
    pub preview_image: Option<String>,
    pub homepage: Option<String>,
    /// Minimum launcher semver able to install this package.
    pub min_launcher_version: Option<String>,
    /// Payload files, paths relative to the archive root.
    pub files: Vec<BoltPackFile>,
    /// Unix milliseconds at which the package was packed.
    pub created_at_ts: Option<i64>,
}

/// One payload entry of a `.boltpack`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BoltPackFile {
    pub path: String,
    /// BLAKE3 hex digest, used to verify the import.
    pub blake3: Option<String>,
    pub size: Option<u64>,
}
