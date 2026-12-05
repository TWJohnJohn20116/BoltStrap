//! Two-layer profile model: the global profile plus per-game overrides.
//! `None` always means "inherit from Global".

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// A profile. `place_id == None` is the global profile.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GameProfile {
    /// `None` = Global profile; `Some("1818...")` = per-game override.
    pub place_id: Option<String>,
    pub display_name: String,
    /// `None` = inherit the global mod set; `Some([])` = explicitly mount nothing.
    pub enabled_mod_ids: Option<Vec<String>>,
    /// Allowlisted FFlag overrides, merged over the global profile.
    pub fflags: HashMap<String, Value>,
}

impl GameProfile {
    /// The default global profile.
    pub fn global_default() -> Self {
        Self {
            place_id: None,
            display_name: "Global".to_string(),
            enabled_mod_ids: None,
            fflags: HashMap::new(),
        }
    }

    /// `true` when this document is the global profile.
    pub fn is_global(&self) -> bool {
        self.place_id.is_none()
    }
}

/// A single FFlag override as resolved for one launch (global + per-game merge).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FFlagOverride {
    pub name: String,
    pub value: Value,
    pub enabled: bool,
    /// `"global"` | `"profile"` | `"modpack"` - which layer produced the value.
    pub source: String,
    pub description: Option<String>,
}
