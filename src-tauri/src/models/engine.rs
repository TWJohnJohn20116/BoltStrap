//! Engine / diagnostics models.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// One allowlisted FFlag, as published by the official whitelist and annotated
/// with a plain-language Chinese explanation from the BoltStrap GitHub repo.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FFlagDefinition {
    pub name: String,
    /// `"bool"` | `"int"` | `"float"` | `"string"`.
    pub value_type: String,
    pub default_value: Value,
    /// Localized plain-language description (zh-TW / zh-CN).
    pub description: String,
    pub description_en: Option<String>,
    /// Grouping used by the settings UI, e.g. `"rendering"` | `"network"`.
    pub category: String,
    /// `false` = blocked by the launcher before it reaches the client.
    pub allowlisted: bool,
    pub min_launcher_version: Option<String>,
    /// Unix milliseconds of the last successful whitelist sync.
    pub last_synced_ts: Option<i64>,
}

/// Severity used by the diagnostics panel.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum DiagnosticSeverity {
    Info,
    Warning,
    Error,
}

/// One detected problem, optionally auto-fixable.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticIssue {
    /// Stable id, also accepted by `fix_diagnostic_issue`.
    pub id: String,
    pub severity: DiagnosticSeverity,
    /// i18n key describing the issue, e.g. `diagnostics.fps_cap_locked.title`.
    pub title_key: String,
    /// i18n key with the plain-language explanation, e.g.
    /// `diagnostics.fps_cap_locked.description`.
    pub description_key: Option<String>,
    /// Raw technical detail (file path, offending value, ...).
    pub detail: String,
    /// `true` when `fix_diagnostic_issue` can repair it without user input.
    pub fixable: bool,
    pub related_path: Option<String>,
}
