//! Roblox web APIs: WebView login, Quick Login and AuthenticationTicket exchange.
//!
//! Only official HTTPS endpoints are used; the cookie is read from the Tauri
//! WebView cookie jar and never leaves this process unencrypted.

use std::time::{Duration, Instant};

use reqwest::header::{COOKIE, ORIGIN, REFERER};
use reqwest::StatusCode;
use serde::Deserialize;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::error::{AppError, ErrorCode};
use crate::models::account::{AccountInfo, QuickLoginSession};
use crate::state::now_ms;

pub const USER_AGENT: &str = "BoltStrap/0.1 (+https://github.com/boltstrap/boltstrap)";
pub const COOKIE_NAME: &str = ".ROBLOSECURITY";
pub const LOGIN_WEBVIEW_LABEL: &str = "boltstrap-login";

const LOGIN_URL: &str = "https://www.roblox.com/login";
const AUTHENTICATED_USER_URL: &str = "https://users.roblox.com/v1/users/authenticated";
const AVATAR_URL: &str = "https://thumbnails.roblox.com/v1/users/avatar-headshot";
const AUTH_TICKET_URL: &str = "https://auth.roblox.com/v1/authentication-ticket";

/// Quick Login ("log in with a code") endpoints. Roblox rotates these paths from
/// time to time; they are isolated here so a rotation is a one-line change.
const QUICK_LOGIN_START_URL: &str = "https://auth.roblox.com/v1/authentication/quick-login/start";
const QUICK_LOGIN_POLL_URL: &str = "https://auth.roblox.com/v1/authentication/quick-login/poll";

/// Shared HTTP client.
pub fn client() -> Result<reqwest::Client, AppError> {
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|err| AppError::network("build the HTTP client", err))
}

fn cookie_header(cookie: &str) -> String {
    format!("{COOKIE_NAME}={cookie}")
}

// ---------------------------------------------------------------------------
// Account metadata
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AuthenticatedUser {
    id: u64,
    name: String,
    display_name: String,
}

#[derive(Debug, Deserialize)]
struct AvatarResponse {
    data: Vec<AvatarEntry>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AvatarEntry {
    image_url: Option<String>,
}

/// Resolve `/v1/users/authenticated` for a cookie.
pub async fn fetch_authenticated_user(
    client: &reqwest::Client,
    cookie: &str,
) -> Result<AccountInfo, AppError> {
    let response = client
        .get(AUTHENTICATED_USER_URL)
        .header(COOKIE, cookie_header(cookie))
        .send()
        .await
        .map_err(|err| AppError::network("GET /v1/users/authenticated", err))?;

    match response.status() {
        StatusCode::OK => {}
        StatusCode::UNAUTHORIZED => return Err(AppError::new(ErrorCode::AccountCookieInvalid)),
        status => {
            return Err(AppError::with_details(
                ErrorCode::NetworkError,
                format!("GET /v1/users/authenticated returned HTTP {status}"),
            ))
        }
    }

    let user: AuthenticatedUser = response
        .json()
        .await
        .map_err(|err| AppError::network("decode /v1/users/authenticated", err))?;

    let avatar_url = fetch_avatar_url(client, user.id).await.ok().flatten();

    Ok(AccountInfo {
        user_id: user.id.to_string(),
        username: user.name,
        display_name: user.display_name,
        avatar_url,
        is_valid: true,
        last_used_ts: now_ms(),
    })
}

async fn fetch_avatar_url(
    client: &reqwest::Client,
    user_id: u64,
) -> Result<Option<String>, AppError> {
    let response = client
        .get(AVATAR_URL)
        .query(&[
            ("userIds", user_id.to_string()),
            ("size", "150x150".to_string()),
            ("format", "Png".to_string()),
            ("isCircular", "false".to_string()),
        ])
        .send()
        .await
        .map_err(|err| AppError::network("GET thumbnails avatar-headshot", err))?;

    if !response.status().is_success() {
        return Ok(None);
    }

    let body: AvatarResponse = response
        .json()
        .await
        .map_err(|err| AppError::network("decode thumbnails avatar-headshot", err))?;

    Ok(body.data.into_iter().find_map(|entry| entry.image_url))
}

// ---------------------------------------------------------------------------
// AuthenticationTicket
// ---------------------------------------------------------------------------

/// Exchange a `.ROBLOSECURITY` cookie for a one-time AuthenticationTicket.
///
/// Roblox answers the first POST with 403 + `x-csrf-token`; the retry carries it.
pub async fn exchange_auth_ticket(
    client: &reqwest::Client,
    cookie: &str,
) -> Result<String, AppError> {
    let mut csrf_token: Option<String> = None;

    for attempt in 0..2 {
        let mut request = client
            .post(AUTH_TICKET_URL)
            .header(COOKIE, cookie_header(cookie))
            .header(REFERER, "https://www.roblox.com/")
            .header(ORIGIN, "https://www.roblox.com")
            .body(Vec::new());

        if let Some(token) = &csrf_token {
            request = request.header("x-csrf-token", token);
        }

        let response = request
            .send()
            .await
            .map_err(|err| AppError::network("POST /v1/authentication-ticket", err))?;
        let status = response.status();

        if status.is_success() {
            let ticket = response
                .headers()
                .get("rbx-authentication-ticket")
                .and_then(|value| value.to_str().ok())
                .map(str::to_string);

            return ticket.ok_or_else(|| {
                AppError::with_details(
                    ErrorCode::AuthTicketFailed,
                    "response had no rbx-authentication-ticket header",
                )
            });
        }

        if status == StatusCode::UNAUTHORIZED {
            return Err(AppError::new(ErrorCode::AccountCookieInvalid));
        }

        if status == StatusCode::FORBIDDEN && attempt == 0 {
            csrf_token = response
                .headers()
                .get("x-csrf-token")
                .and_then(|value| value.to_str().ok())
                .map(str::to_string);
            if csrf_token.is_some() {
                continue;
            }
        }

        return Err(AppError::with_details(
            ErrorCode::AuthTicketFailed,
            format!("POST /v1/authentication-ticket returned HTTP {status}"),
        ));
    }

    Err(AppError::with_details(
        ErrorCode::AuthTicketFailed,
        "csrf handshake did not complete",
    ))
}

// ---------------------------------------------------------------------------
// Quick Login
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct QuickLoginStartResponse {
    code: String,
    private_key: String,
    #[serde(default)]
    expires_in: Option<i64>,
}

/// Start a Quick Login session and hand the 6-digit code to the UI.
pub async fn start_quick_login(client: &reqwest::Client) -> Result<QuickLoginSession, AppError> {
    let response = client
        .post(QUICK_LOGIN_START_URL)
        .json(&serde_json::json!({}))
        .send()
        .await
        .map_err(|err| AppError::network("POST quick-login/start", err))?;

    if !response.status().is_success() {
        return Err(AppError::with_details(
            ErrorCode::AuthTicketFailed,
            format!("quick-login/start returned HTTP {}", response.status()),
        ));
    }

    let started: QuickLoginStartResponse = response
        .json()
        .await
        .map_err(|err| AppError::network("decode quick-login/start", err))?;

    let created_at_ts = now_ms();
    let ttl_ms = started.expires_in.unwrap_or(300).max(30) * 1000;

    Ok(QuickLoginSession {
        code: started.code,
        private_key: started.private_key,
        expires_at_ts: created_at_ts + ttl_ms,
        created_at_ts,
    })
}

/// Poll a Quick Login session.
///
/// `Ok(None)` means "still waiting"; `Ok(Some(_))` means the user confirmed and
/// Roblox handed back a session cookie.
pub async fn poll_quick_login(
    client: &reqwest::Client,
    code: &str,
    private_key: &str,
) -> Result<Option<(String, AccountInfo)>, AppError> {
    let response = client
        .post(QUICK_LOGIN_POLL_URL)
        .json(&serde_json::json!({ "code": code, "privateKey": private_key }))
        .send()
        .await
        .map_err(|err| AppError::network("POST quick-login/poll", err))?;

    let status = response.status();
    if status == StatusCode::UNAUTHORIZED || status == StatusCode::GONE {
        return Err(AppError::new(ErrorCode::QuickLoginExpired));
    }
    if status == StatusCode::ACCEPTED || status == StatusCode::NO_CONTENT {
        return Ok(None);
    }
    if !status.is_success() {
        return Ok(None);
    }

    let Some(cookie) = extract_security_cookie(&response) else {
        return Ok(None);
    };

    let info = fetch_authenticated_user(client, &cookie).await?;
    Ok(Some((cookie, info)))
}

fn extract_security_cookie(response: &reqwest::Response) -> Option<String> {
    for value in response.headers().get_all(reqwest::header::SET_COOKIE) {
        let Ok(raw) = value.to_str() else { continue };
        let Some(rest) = raw.strip_prefix(".ROBLOSECURITY=") else {
            continue;
        };
        let cookie = rest.split(';').next().unwrap_or_default().trim();
        if cookie.len() > 64 && cookie != "deleted" {
            return Some(cookie.to_string());
        }
    }
    None
}

// ---------------------------------------------------------------------------
// WebView login
// ---------------------------------------------------------------------------

/// Open the official login page in its own WebView and wait for
/// `.ROBLOSECURITY` to appear in the cookie jar.
pub async fn open_login_webview(app: &AppHandle) -> Result<String, AppError> {
    let url: tauri::Url = LOGIN_URL
        .parse()
        .map_err(|err| AppError::with_details(ErrorCode::ProcessLaunchFailed, format!("{err}")))?;

    let app_for_window = app.clone();
    app.run_on_main_thread(move || {
        let _ = WebviewWindowBuilder::new(
            &app_for_window,
            LOGIN_WEBVIEW_LABEL,
            WebviewUrl::External(url),
        )
        .title("Roblox 登入")
        .inner_size(520.0, 780.0)
        .min_inner_size(420.0, 600.0)
        .center()
        .build();
    })
    .map_err(|err| AppError::with_details(ErrorCode::ProcessLaunchFailed, err.to_string()))?;

    let deadline = Instant::now() + Duration::from_secs(300);

    loop {
        if Instant::now() >= deadline {
            close_login_webview(app);
            return Err(AppError::new(ErrorCode::QuickLoginExpired));
        }

        tokio::time::sleep(Duration::from_millis(750)).await;

        if let Some(cookie) = read_security_cookie(app) {
            close_login_webview(app);
            return Ok(cookie);
        }

        // The user closed the window themselves.
        if app.get_webview_window(LOGIN_WEBVIEW_LABEL).is_none() {
            return Err(AppError::with_details(
                ErrorCode::AuthTicketFailed,
                "login window closed before the session was captured",
            ));
        }
    }
}

fn read_security_cookie(app: &AppHandle) -> Option<String> {
    let webview = app.get_webview_window(LOGIN_WEBVIEW_LABEL)?;
    let cookies = webview.cookies().ok()?;

    cookies
        .iter()
        .find(|cookie| cookie.name() == COOKIE_NAME)
        .map(|cookie| cookie.value().to_string())
        .filter(|value| value.len() > 64 && value != "deleted")
}

fn close_login_webview(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LOGIN_WEBVIEW_LABEL) {
        let _ = window.close();
    }
}

// ---------------------------------------------------------------------------
// Public server list (server hop)
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
struct PublicServersResponse {
    data: Vec<PublicServer>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PublicServer {
    id: String,
    playing: Option<u32>,
    max_players: Option<u32>,
    ping: Option<u32>,
}

/// Public servers for one place, used by `overlay_server_hop`.
pub async fn public_servers(
    client: &reqwest::Client,
    place_id: &str,
) -> Result<Vec<crate::models::session::ServerInfo>, AppError> {
    let url = format!(
        "https://games.roblox.com/v1/games/{place_id}/servers/Public?sortOrder=Asc&limit=100"
    );

    let response = client
        .get(&url)
        .send()
        .await
        .map_err(|err| AppError::network("GET servers/Public", err))?;

    if !response.status().is_success() {
        return Err(AppError::with_details(
            ErrorCode::NetworkError,
            format!("servers/Public returned HTTP {}", response.status()),
        ));
    }

    let body: PublicServersResponse = response
        .json()
        .await
        .map_err(|err| AppError::network("decode servers/Public", err))?;

    Ok(body
        .data
        .into_iter()
        .map(|server| crate::models::session::ServerInfo {
            job_id: server.id,
            region: None,
            estimated_ping_ms: server.ping,
            player_count: server.playing,
            max_players: server.max_players,
        })
        .collect())
}
