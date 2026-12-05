//! Account commands. Cookies never cross the IPC boundary: only [`AccountInfo`].

use tauri::{AppHandle, State};

use crate::core::dpapi::StoredAccount;
use crate::core::roblox_api;
use crate::error::{AppError, ErrorCode};
use crate::models::account::{AccountInfo, QuickLoginSession};
use crate::state::AppState;

/// All stored accounts, most recently used first.
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub fn list_accounts(state: State<'_, AppState>) -> Result<Vec<AccountInfo>, AppError> {
    Ok(state.account_infos())
}

/// Open the official Roblox login WebView, capture `.ROBLOSECURITY`, encrypt it
/// with DPAPI and store it.
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub async fn open_webview_login(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<AccountInfo, AppError> {
    let client = roblox_api::client()?;
    let cookie = roblox_api::open_login_webview(&app).await?;
    let info = roblox_api::fetch_authenticated_user(&client, &cookie).await?;

    store_account(&state, &cookie, info.clone())?;
    Ok(info)
}

/// Start a Roblox Quick Login (6-digit code) session.
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub async fn start_quick_login(state: State<'_, AppState>) -> Result<QuickLoginSession, AppError> {
    let client = roblox_api::client()?;
    let _ = &state;
    roblox_api::start_quick_login(&client).await
}

/// Poll a Quick Login session; `Ok(Some(account))` once the user confirmed.
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub async fn poll_quick_login(
    state: State<'_, AppState>,
    code: String,
    private_key: String,
) -> Result<Option<AccountInfo>, AppError> {
    if code.len() != 6 || !code.chars().all(|c| c.is_ascii_digit()) {
        return Err(AppError::with_details(
            ErrorCode::QuickLoginExpired,
            format!("malformed quick-login code: {code:?}"),
        ));
    }

    let client = roblox_api::client()?;
    let Some((cookie, info)) = roblox_api::poll_quick_login(&client, &code, &private_key).await?
    else {
        return Ok(None);
    };

    store_account(&state, &cookie, info.clone())?;
    Ok(Some(info))
}

/// Remove an account and its encrypted credential.
#[tauri::command(rename_all = "camelCase")]
#[specta::specta]
pub async fn remove_account(state: State<'_, AppState>, user_id: String) -> Result<(), AppError> {
    let removed = {
        let mut accounts = AppState::lock(&state.accounts);
        let before = accounts.len();
        accounts.retain(|account| account.user_id != user_id);
        before != accounts.len()
    };

    if !removed {
        return Err(AppError::with_details(
            ErrorCode::ConfigReadFailed,
            format!("no stored account with user_id={user_id}"),
        ));
    }

    state.persist_accounts()
}

/// Insert or replace an account and flush `accounts.enc.json`.
fn store_account(state: &AppState, cookie: &str, info: AccountInfo) -> Result<(), AppError> {
    let stored = StoredAccount::from_cookie(cookie, info)?;

    {
        let mut accounts = AppState::lock(&state.accounts);
        match accounts
            .iter_mut()
            .find(|account| account.user_id == stored.user_id)
        {
            Some(slot) => *slot = stored,
            None => accounts.push(stored),
        }
    }

    state.persist_accounts()
}
