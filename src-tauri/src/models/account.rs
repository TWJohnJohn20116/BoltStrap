//! Account models. A plaintext `.ROBLOSECURITY` cookie never leaves this crate.

use serde::{Deserialize, Serialize};

/// Public account view. The cookie is stripped before serialization.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AccountInfo {
    pub user_id: String,
    pub username: String,
    pub display_name: String,
    pub avatar_url: Option<String>,
    /// `false` once Roblox rejects the stored cookie.
    pub is_valid: bool,
    /// Unix milliseconds of the last successful launch with this account.
    pub last_used_ts: i64,
}

/// Payload of `start_quick_login`: the 6-digit code the user types into the
/// official Roblox "Quick Login" page, plus the key used to poll the result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct QuickLoginSession {
    /// 6-digit code shown to the user, e.g. `"418302"`.
    pub code: String,
    /// Opaque key handed back to `poll_quick_login`.
    pub private_key: String,
    /// Unix milliseconds at which `code` stops being accepted.
    pub expires_at_ts: i64,
    /// Unix milliseconds at which the session was created.
    pub created_at_ts: i64,
}
