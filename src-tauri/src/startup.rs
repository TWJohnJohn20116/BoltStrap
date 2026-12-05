//! Startup logging and a global panic hook.
//!
//! Release builds run with `windows_subsystem = "windows"`, so a panic or an
//! early `Err` prints absolutely nothing the user can see. Every step of the
//! launch sequence therefore appends a timestamped line to
//! `%LocalAppData%\\BoltStrap\\Logs\\startup.log`, which is the only way to find
//! out why a window never appeared.

use std::io::Write;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

/// Rotate the log once it grows past 1 MiB.
const MAX_LOG_BYTES: u64 = 1024 * 1024;

/// `%LocalAppData%\\BoltStrap\\Logs\\startup.log`
pub fn log_path() -> PathBuf {
    std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir)
        .join("BoltStrap")
        .join("Logs")
        .join("startup.log")
}

/// Append one timestamped line. Never panics: logging must not become a crash
/// source of its own.
pub fn log(message: &str) {
    let path = log_path();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }

    if let Ok(meta) = std::fs::metadata(&path) {
        if meta.len() > MAX_LOG_BYTES {
            let _ = std::fs::rename(&path, path.with_extension("log.old"));
        }
    }

    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
    {
        let _ = writeln!(file, "[{}] {}", timestamp(), message);
    }
}

/// Install a panic hook that appends the message, its location and a backtrace
/// to `startup.log` before the process dies. Call once, at the top of `run()`.
pub fn install_panic_hook() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let location = info
            .location()
            .map(|loc| format!("{}:{}:{}", loc.file(), loc.line(), loc.column()))
            .unwrap_or_else(|| "unknown location".to_string());
        log(&format!("PANIC {} at {location}", payload(info.payload())));
        log(&format!(
            "PANIC backtrace:\n{}",
            std::backtrace::Backtrace::force_capture()
        ));
        // Keep the default behaviour (stderr in debug builds) as well.
        previous(info);
    }));
}

fn payload(payload: &(dyn std::any::Any + Send)) -> String {
    if let Some(text) = payload.downcast_ref::<&str>() {
        (*text).to_string()
    } else if let Some(text) = payload.downcast_ref::<String>() {
        text.clone()
    } else {
        "<non-string panic payload>".to_string()
    }
}

/// `2026-12-05T08:04:13.123Z` (UTC).
fn timestamp() -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    let (year, month, day, hour, minute, second) = civil(now.as_secs() as i64);
    format!(
        "{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{:03}Z",
        now.subsec_millis()
    )
}

/// Unix seconds -> UTC civil time (Howard Hinnant's civil_from_days).
fn civil(secs: i64) -> (i64, u32, u32, u32, u32, u32) {
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);

    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;

    let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let year = yoe + era * 400 + i64::from(month <= 2);

    (
        year,
        month,
        day,
        (rem / 3_600) as u32,
        ((rem % 3_600) / 60) as u32,
        (rem % 60) as u32,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn epoch_is_1970() {
        assert_eq!(civil(0), (1970, 1, 1, 0, 0, 0));
    }

    #[test]
    fn known_timestamp() {
        // 2026-12-05T06:08:32Z
        assert_eq!(civil(1_765_500_512), (2026, 12, 5, 6, 8, 32));
    }
}
