//! Windows DPAPI wrapper plus the on-disk account store.
//!
//! The `.ROBLOSECURITY` cookie is encrypted with `CryptProtectData` (per-user,
//! per-machine) and stored base64-encoded in `accounts.enc.json`. The plaintext
//! cookie never touches the disk and never crosses the IPC boundary.

use std::path::Path;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{LocalFree, HLOCAL};
use windows::Win32::Security::Cryptography::{
    CryptProtectData, CryptUnprotectData, CRYPT_INTEGER_BLOB,
};

use crate::error::{AppError, ErrorCode};
use crate::models::account::AccountInfo;
use crate::state::now_ms;

const STORE_VERSION: u32 = 1;

fn empty_blob() -> CRYPT_INTEGER_BLOB {
    CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    }
}

/// Copy a DPAPI output blob into a Vec and release the LocalAlloc'ed buffer.
unsafe fn take_blob(blob: &CRYPT_INTEGER_BLOB) -> Vec<u8> {
    if blob.pbData.is_null() || blob.cbData == 0 {
        return Vec::new();
    }

    let bytes = std::slice::from_raw_parts(blob.pbData, blob.cbData as usize).to_vec();
    let _ = LocalFree(HLOCAL(blob.pbData as *mut core::ffi::c_void));
    bytes
}

/// Encrypt with the current user's DPAPI master key.
pub fn protect(plaintext: &[u8]) -> Result<Vec<u8>, AppError> {
    let input = CRYPT_INTEGER_BLOB {
        cbData: plaintext.len() as u32,
        pbData: plaintext.as_ptr() as *mut u8,
    };
    let mut output = empty_blob();

    unsafe {
        CryptProtectData(&input, PCWSTR::null(), None, None, None, 0, &mut output)
            .map_err(|err| AppError::with_details(ErrorCode::DpapiEncryptFailed, err.message()))?;
        Ok(take_blob(&output))
    }
}

/// Decrypt a blob produced by [`protect`] on this user account / machine.
pub fn unprotect(ciphertext: &[u8]) -> Result<Vec<u8>, AppError> {
    let input = CRYPT_INTEGER_BLOB {
        cbData: ciphertext.len() as u32,
        pbData: ciphertext.as_ptr() as *mut u8,
    };
    let mut output = empty_blob();

    unsafe {
        CryptUnprotectData(&input, None, None, None, None, 0, &mut output)
            .map_err(|err| AppError::with_details(ErrorCode::DpapiDecryptFailed, err.message()))?;
        Ok(take_blob(&output))
    }
}

/// One stored account: public metadata plus the encrypted cookie.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredAccount {
    pub user_id: String,
    pub username: String,
    pub display_name: String,
    pub avatar_url: Option<String>,
    pub is_valid: bool,
    pub last_used_ts: i64,
    /// base64(DPAPI blob) - never a plaintext cookie.
    pub cookie_ciphertext: String,
}

impl StoredAccount {
    /// Public IPC view (no ciphertext).
    pub fn to_info(&self) -> AccountInfo {
        AccountInfo {
            user_id: self.user_id.clone(),
            username: self.username.clone(),
            display_name: self.display_name.clone(),
            avatar_url: self.avatar_url.clone(),
            is_valid: self.is_valid,
            last_used_ts: self.last_used_ts,
        }
    }

    /// Decrypt the cookie for a launch. Stays in memory for the shortest possible time.
    pub fn cookie(&self) -> Result<String, AppError> {
        let raw = BASE64
            .decode(self.cookie_ciphertext.as_bytes())
            .map_err(|err| {
                AppError::with_details(ErrorCode::DpapiDecryptFailed, err.to_string())
            })?;
        let plaintext = unprotect(&raw)?;
        String::from_utf8(plaintext)
            .map_err(|err| AppError::with_details(ErrorCode::DpapiDecryptFailed, err.to_string()))
    }

    /// Build a store entry from a freshly captured cookie.
    pub fn from_cookie(cookie: &str, info: AccountInfo) -> Result<Self, AppError> {
        let ciphertext = protect(cookie.as_bytes())?;
        Ok(Self {
            user_id: info.user_id,
            username: info.username,
            display_name: info.display_name,
            avatar_url: info.avatar_url,
            is_valid: true,
            last_used_ts: if info.last_used_ts == 0 {
                now_ms()
            } else {
                info.last_used_ts
            },
            cookie_ciphertext: BASE64.encode(ciphertext),
        })
    }

    /// Refresh the public metadata without touching the cookie.
    pub fn refresh_metadata(&mut self, info: &AccountInfo) {
        self.username = info.username.clone();
        self.display_name = info.display_name.clone();
        self.avatar_url = info.avatar_url.clone();
        self.is_valid = info.is_valid;
    }
}

/// Serialized shape of `accounts.enc.json`.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AccountStoreFile {
    version: u32,
    accounts: Vec<StoredAccount>,
}

/// Read the account store. A missing file is a first run, not an error.
pub fn load_accounts(path: &Path) -> Result<Vec<StoredAccount>, AppError> {
    if !path.exists() {
        return Ok(Vec::new());
    }

    let raw = std::fs::read_to_string(path)
        .map_err(|err| AppError::io(ErrorCode::ConfigReadFailed, "read accounts.enc.json", err))?;

    let store: AccountStoreFile = serde_json::from_str(&raw)
        .map_err(|err| AppError::io(ErrorCode::ConfigReadFailed, "parse accounts.enc.json", err))?;

    Ok(store.accounts)
}

/// Write the account store atomically (temp file + rename).
pub fn save_accounts(path: &Path, accounts: &[StoredAccount]) -> Result<(), AppError> {
    let store = AccountStoreFile {
        version: STORE_VERSION,
        accounts: accounts.to_vec(),
    };

    let data = serde_json::to_vec_pretty(&store).map_err(|err| {
        AppError::io(
            ErrorCode::ConfigWriteFailed,
            "serialize accounts.enc.json",
            err,
        )
    })?;

    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, data).map_err(|err| {
        AppError::io(ErrorCode::ConfigWriteFailed, "write accounts.enc.json", err)
    })?;
    std::fs::rename(&tmp, path).map_err(|err| {
        AppError::io(
            ErrorCode::ConfigWriteFailed,
            "commit accounts.enc.json",
            err,
        )
    })?;
    Ok(())
}
