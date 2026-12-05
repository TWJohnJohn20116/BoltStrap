//! Unified error contract for every Tauri command.
//!
//! The frontend never receives a raw Rust error: it always gets an [`AppError`],
//! whose `code` maps 1:1 onto the i18n key `errors.<CODE>` in
//! `src/locales/{zh-TW,zh-CN,en}.json`.

use serde::{Deserialize, Serialize};

/// Error envelope returned by every IPC command.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    /// Machine-readable reason, used as the i18n lookup key.
    pub code: ErrorCode,
    /// Technical detail for the log panel / "expand" disclosure. Never shown raw to end users.
    pub details: Option<String>,
}

/// Stable error taxonomy. Values are serialized as SCREAMING_SNAKE_CASE so the
/// frontend can use them directly as i18n keys (`errors.FFLAG_NOT_ALLOWLISTED`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ErrorCode {
    /// config.json could not be read or parsed.
    ConfigReadFailed,
    /// config.json / profiles could not be written.
    ConfigWriteFailed,
    /// CryptProtectData failed.
    DpapiEncryptFailed,
    /// CryptUnprotectData failed (wrong user profile, corrupted blob, ...).
    DpapiDecryptFailed,
    /// The stored .ROBLOSECURITY cookie was rejected by Roblox.
    AccountCookieInvalid,
    /// The 6-digit Quick Login code expired before confirmation.
    QuickLoginExpired,
    /// AuthenticationTicket exchange with Roblox failed.
    AuthTicketFailed,
    /// Downloading / unpacking a Roblox client version failed.
    RobloxUpdateFailed,
    /// Hardlink creation failed and the copy fallback also failed.
    HardlinkFailed,
    /// A .boltpack archive is missing its manifest or is structurally invalid.
    #[serde(rename = "MODPACK_INVALID_FORMAT")]
    ModPackInvalidFormat,
    /// The requested FFlag is not part of the official allowlist and was blocked.
    #[serde(rename = "FFLAG_NOT_ALLOWLISTED")]
    FFlagNotAllowlisted,
    /// GlobalBasicSettings_13.xml could not be parsed.
    DiagnosticParseFailed,
    /// CreateProcess / ShellExecute on the Roblox client failed.
    ProcessLaunchFailed,
    /// Any HTTP call to a Roblox / GitHub endpoint failed.
    NetworkError,
}

impl AppError {
    /// Build an error with no technical detail.
    pub fn new(code: ErrorCode) -> Self {
        Self {
            code,
            details: None,
        }
    }

    /// Build an error carrying technical detail for the log panel.
    pub fn with_details(code: ErrorCode, details: impl Into<String>) -> Self {
        Self {
            code,
            details: Some(details.into()),
        }
    }

    /// Phase 1 placeholder used by every not-yet-implemented command.
    pub fn not_implemented(phase: &str, command: &str) -> Self {
        Self::with_details(
            ErrorCode::ProcessLaunchFailed,
            format!("{command} is scheduled for {phase} and is not implemented yet"),
        )
    }

    /// Attach / replace the technical detail.
    pub fn detail(mut self, details: impl Into<String>) -> Self {
        self.details = Some(details.into());
        self
    }

    /// Wrap a network failure (reqwest / status code) as `NetworkError`.
    pub fn network(context: &str, error: impl std::fmt::Display) -> Self {
        Self::with_details(ErrorCode::NetworkError, format!("{context}: {error}"))
    }

    /// Wrap a filesystem failure with the code that matches the operation.
    pub fn io(code: ErrorCode, context: &str, error: impl std::fmt::Display) -> Self {
        Self::with_details(code, format!("{context}: {error}"))
    }
}

impl std::fmt::Display for AppError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match &self.details {
            Some(details) => write!(f, "{:?}: {details}", self.code),
            None => write!(f, "{:?}", self.code),
        }
    }
}

impl std::error::Error for AppError {}

impl From<ErrorCode> for AppError {
    fn from(code: ErrorCode) -> Self {
        Self::new(code)
    }
}
