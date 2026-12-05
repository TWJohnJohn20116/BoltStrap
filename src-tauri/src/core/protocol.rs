//! `roblox-player:` URI parsing and the Shift safe-mode check.

use serde::{Deserialize, Serialize};
use windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;

use crate::error::{AppError, ErrorCode};

/// Virtual-key code for either Shift key.
const VK_SHIFT: i32 = 0x10;
/// `GetAsyncKeyState` sets the high bit while the key is down.
const KEY_DOWN_MASK: i16 = 0x8000u16 as i16;

/// Everything a launch needs, extracted from a `roblox-player:` URI.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchTarget {
    pub raw_uri: String,
    pub place_id: String,
    pub job_id: Option<String>,
    pub launch_time: Option<String>,
    pub browser_tracker_id: Option<String>,
    pub roblox_locale: Option<String>,
    pub game_locale: Option<String>,
    pub launch_mode: Option<String>,
    /// Auth ticket embedded by the browser flow, if any.
    pub game_info: Option<String>,
    /// `true` when Shift was held: launch without any customization.
    pub shift_safe_mode: bool,
}

/// `true` when `arg` looks like a Roblox launch URI.
pub fn is_roblox_uri(arg: &str) -> bool {
    arg.starts_with("roblox-player:")
}

/// Find the first launch URI in a process argument list.
pub fn from_argv(argv: &[String]) -> Option<LaunchTarget> {
    argv.iter()
        .find(|arg| is_roblox_uri(arg))
        .and_then(|raw| parse_uri(raw).ok())
}

/// `true` while either Shift key is physically held.
pub fn shift_held() -> bool {
    unsafe { GetAsyncKeyState(VK_SHIFT) & KEY_DOWN_MASK != 0 }
}

/// Parse `roblox-player:1+launchmode:play+gameinfo:...`.
pub fn parse_uri(raw: &str) -> Result<LaunchTarget, AppError> {
    let payload = raw
        .strip_prefix("roblox-player:")
        .ok_or_else(|| {
            AppError::with_details(
                ErrorCode::ProcessLaunchFailed,
                format!("not a roblox-player URI: {raw}"),
            )
        })?
        .trim_start_matches("//");

    let mut target = LaunchTarget {
        raw_uri: raw.to_string(),
        shift_safe_mode: shift_held(),
        ..LaunchTarget::default()
    };

    let mut place_launcher_url = None;

    for segment in payload.split('+') {
        let Some((key, value)) = segment.split_once(':') else {
            continue;
        };
        let value = value.trim();
        if value.is_empty() {
            continue;
        }

        match key.to_ascii_lowercase().as_str() {
            "launchmode" => target.launch_mode = Some(value.to_string()),
            "gameinfo" => target.game_info = Some(value.to_string()),
            "launchtime" => target.launch_time = Some(value.to_string()),
            "browsertrackerid" => target.browser_tracker_id = Some(value.to_string()),
            "robloxlocale" => target.roblox_locale = Some(value.to_string()),
            "gamelocale" => target.game_locale = Some(value.to_string()),
            "placelauncherurl" => place_launcher_url = Some(value.to_string()),
            "placeid" => target.place_id = value.to_string(),
            "jobid" => target.job_id = Some(value.to_string()),
            _ => {}
        }
    }

    if let Some(url) = place_launcher_url {
        if target.place_id.is_empty() {
            target.place_id = query_param(&url, "placeId").unwrap_or_default();
        }
        if target.job_id.is_none() {
            target.job_id = query_param(&url, "jobId").filter(|job| !job.is_empty());
        }
    }

    if target.place_id.is_empty() {
        return Err(AppError::with_details(
            ErrorCode::ProcessLaunchFailed,
            format!("no placeId in roblox-player URI: {raw}"),
        ));
    }

    Ok(target)
}

/// Pull one query parameter out of a URL without pulling in a URL parser.
fn query_param(url: &str, name: &str) -> Option<String> {
    let query = url.split_once('?').map(|(_, query)| query).unwrap_or(url);
    for pair in query.split('&') {
        let Some((key, value)) = pair.split_once('=') else {
            continue;
        };
        if key.eq_ignore_ascii_case(name) && !value.is_empty() {
            return Some(percent_decode(value));
        }
    }
    None
}

fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        match bytes[index] {
            b'%' if index + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[index + 1..index + 3]).ok();
                match hex.and_then(|hex| u8::from_str_radix(hex, 16).ok()) {
                    Some(byte) => {
                        out.push(byte);
                        index += 3;
                    }
                    None => {
                        out.push(bytes[index]);
                        index += 1;
                    }
                }
            }
            b'+' => {
                out.push(b' ');
                index += 1;
            }
            byte => {
                out.push(byte);
                index += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "roblox-player:1+launchmode:play+gameinfo:ABC123+launchtime:1712345678901+placelauncherurl:https://assetgame.roblox.com/game/PlaceLauncher.ashx?request=RequestGame&placeId=1818&jobId=abc-def&isPlayTogetherGame=false+browsertrackerid:98765+robloxLocale:zh_tw+gameLocale:zh_tw+channel:";

    #[test]
    fn parses_place_and_job_from_launcher_url() {
        let target = parse_uri(SAMPLE).expect("sample URI must parse");
        assert_eq!(target.place_id, "1818");
        assert_eq!(target.job_id.as_deref(), Some("abc-def"));
        assert_eq!(target.launch_time.as_deref(), Some("1712345678901"));
        assert_eq!(target.launch_mode.as_deref(), Some("play"));
        assert_eq!(target.game_info.as_deref(), Some("ABC123"));
        assert_eq!(target.roblox_locale.as_deref(), Some("zh_tw"));
    }

    #[test]
    fn accepts_explicit_placeid_segments() {
        let target = parse_uri("roblox-player:1+launchmode:play+placeId:920587237").unwrap();
        assert_eq!(target.place_id, "920587237");
        assert!(target.job_id.is_none());
    }

    #[test]
    fn rejects_non_roblox_schemes_and_missing_place() {
        assert!(parse_uri("https://www.roblox.com/games/1818").is_err());
        assert!(parse_uri("roblox-player:1+launchmode:play").is_err());
    }

    #[test]
    fn percent_decodes_query_values() {
        assert_eq!(percent_decode("a%20b+c"), "a b c");
    }

    #[test]
    fn detects_roblox_uris_in_argv() {
        let argv = vec![
            "C:\\BoltStrap\\BoltStrap.exe".to_string(),
            SAMPLE.to_string(),
        ];
        assert!(is_roblox_uri(&argv[1]));
        assert_eq!(
            from_argv(&argv).map(|t| t.place_id),
            Some("1818".to_string())
        );
    }
}
