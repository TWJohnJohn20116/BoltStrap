//! `GlobalBasicSettings_13.xml` diagnostics and one-click repairs.

use std::path::PathBuf;

use crate::error::{AppError, ErrorCode};
use crate::models::engine::{DiagnosticIssue, DiagnosticSeverity};
use crate::state::AppPaths;

/// Roblox's user settings document.
pub const SETTINGS_FILE: &str = "GlobalBasicSettings_13.xml";
/// The frame-rate cap property inside it.
const FPS_CAP_TAG: &str = "FramerateCap";
/// Issue ids accepted by [`fix`].
pub const ISSUE_FPS_LOCKED: &str = "fps_cap_locked";
pub const ISSUE_FPS_CONFLICT: &str = "fps_cap_conflict";
pub const ISSUE_SETTINGS_UNREADABLE: &str = "settings_unreadable";

/// Frame rate written by the one-click fix.
const TARGET_FPS: f64 = 240.0;

/// `%LocalAppData%\Roblox\GlobalBasicSettings_13.xml`.
pub fn settings_path(paths: &AppPaths) -> PathBuf {
    paths
        .roblox_logs_dir
        .parent()
        .map(|parent| parent.to_path_buf())
        .unwrap_or_else(|| PathBuf::from("."))
        .join(SETTINGS_FILE)
}

/// Scan the settings document and the installed client for common problems.
pub fn run(paths: &AppPaths) -> Result<Vec<DiagnosticIssue>, AppError> {
    let path = settings_path(paths);
    if !path.exists() {
        return Ok(Vec::new());
    }

    let raw = std::fs::read_to_string(&path).map_err(|err| {
        AppError::io(
            ErrorCode::DiagnosticParseFailed,
            "read GlobalBasicSettings_13.xml",
            err,
        )
    })?;

    let mut issues = Vec::new();
    let cap = extract_float(&raw, FPS_CAP_TAG);

    if let Some(cap) = cap {
        if cap > 0.0 && cap <= 60.0 {
            issues.push(DiagnosticIssue {
                id: ISSUE_FPS_LOCKED.to_string(),
                severity: DiagnosticSeverity::Warning,
                title_key: "diagnostics.fps_cap_locked.title".to_string(),
                description_key: Some("diagnostics.fps_cap_locked.description".to_string()),
                detail: format!("FramerateCap = {cap}"),
                fixable: true,
                related_path: Some(path.display().to_string()),
            });
        }
    }

    if cap.map(|cap| cap > 0.0).unwrap_or(false) && has_target_fps_fflag(paths) {
        issues.push(DiagnosticIssue {
            id: ISSUE_FPS_CONFLICT.to_string(),
            severity: DiagnosticSeverity::Warning,
            title_key: "diagnostics.fps_cap_conflict.title".to_string(),
            description_key: Some("diagnostics.fps_cap_conflict.description".to_string()),
            detail: "FramerateCap is set while DFIntTaskSchedulerTargetFps is also applied"
                .to_string(),
            fixable: true,
            related_path: Some(path.display().to_string()),
        });
    }

    if extract_float(&raw, FPS_CAP_TAG).is_none() && !raw.contains("<Item") {
        issues.push(DiagnosticIssue {
            id: ISSUE_SETTINGS_UNREADABLE.to_string(),
            severity: DiagnosticSeverity::Error,
            title_key: "diagnostics.settings_unreadable.title".to_string(),
            description_key: Some("diagnostics.settings_unreadable.description".to_string()),
            detail: format!(
                "{} does not look like a Roblox settings document",
                path.display()
            ),
            fixable: false,
            related_path: Some(path.display().to_string()),
        });
    }

    Ok(issues)
}

/// Apply the one-click fix for one issue id.
pub fn fix(paths: &AppPaths, issue_id: &str) -> Result<(), AppError> {
    let path = settings_path(paths);

    match issue_id {
        ISSUE_FPS_LOCKED | ISSUE_FPS_CONFLICT => {
            if !path.exists() {
                return Err(AppError::with_details(
                    ErrorCode::DiagnosticParseFailed,
                    format!("settings file not found: {}", path.display()),
                ));
            }

            let raw = std::fs::read_to_string(&path).map_err(|err| {
                AppError::io(
                    ErrorCode::DiagnosticParseFailed,
                    "read GlobalBasicSettings_13.xml",
                    err,
                )
            })?;

            let updated = replace_float(&raw, FPS_CAP_TAG, TARGET_FPS).ok_or_else(|| {
                AppError::with_details(
                    ErrorCode::DiagnosticParseFailed,
                    format!("{FPS_CAP_TAG} tag not found in {}", path.display()),
                )
            })?;

            write_atomic(&path, &updated)
        }
        ISSUE_SETTINGS_UNREADABLE => Err(AppError::with_details(
            ErrorCode::DiagnosticParseFailed,
            "the settings document is corrupt; delete it and restart Roblox",
        )),
        other => Err(AppError::with_details(
            ErrorCode::DiagnosticParseFailed,
            format!("unknown or unfixable issue id: {other}"),
        )),
    }
}

fn has_target_fps_fflag(paths: &AppPaths) -> bool {
    let Ok(entries) = std::fs::read_dir(&paths.versions_dir) else {
        return false;
    };

    for entry in entries.flatten() {
        let file = entry
            .path()
            .join(crate::core::fflag_engine::CLIENT_SETTINGS_DIR)
            .join(crate::core::fflag_engine::CLIENT_SETTINGS_FILE);

        if let Ok(raw) = std::fs::read_to_string(&file) {
            if raw.contains("DFIntTaskSchedulerTargetFps") {
                return true;
            }
        }
    }

    false
}

fn write_atomic(path: &std::path::Path, contents: &str) -> Result<(), AppError> {
    let tmp = path.with_extension("xml.tmp");
    std::fs::write(&tmp, contents).map_err(|err| {
        AppError::io(ErrorCode::DiagnosticParseFailed, "write the temp file", err)
    })?;
    std::fs::rename(&tmp, path).map_err(|err| {
        AppError::io(
            ErrorCode::DiagnosticParseFailed,
            "commit the settings file",
            err,
        )
    })
}

/// Read `<float name="...">VALUE</float>`.
fn extract_float(xml: &str, name: &str) -> Option<f64> {
    let marker = format!("name=\"{name}\"");
    let start = xml.find(&marker)?;
    let rest = &xml[start..];
    let open = rest.find('>')? + 1;
    let close = rest[open..].find('<')? + open;
    rest[open..close].trim().parse::<f64>().ok()
}

/// Rewrite `<float name="...">VALUE</float>` in place.
fn replace_float(xml: &str, name: &str, value: f64) -> Option<String> {
    let marker = format!("name=\"{name}\"");
    let start = xml.find(&marker)?;
    let rest = &xml[start..];
    let open = rest.find('>')? + 1;
    let close = rest[open..].find('<')? + open;

    let mut out = String::with_capacity(xml.len() + 8);
    out.push_str(&xml[..start + open]);
    out.push_str(&format!("{value}"));
    out.push_str(&xml[start + close..]);
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r#"<roblox version="4">
	<Item class="UserGameSettings">
		<Properties>
			<float name="FramerateCap">30</float>
		</Properties>
	</Item>
</roblox>"#;

    #[test]
    fn reads_and_rewrites_the_framerate_cap() {
        assert_eq!(extract_float(SAMPLE, FPS_CAP_TAG), Some(30.0));
        let updated = replace_float(SAMPLE, FPS_CAP_TAG, 240.0).expect("tag present");
        assert_eq!(extract_float(&updated, FPS_CAP_TAG), Some(240.0));
        assert!(updated.contains("name=\"FramerateCap\">240<"));
    }

    #[test]
    fn missing_tag_is_none() {
        assert!(extract_float("<roblox/>", FPS_CAP_TAG).is_none());
        assert!(replace_float("<roblox/>", FPS_CAP_TAG, 1.0).is_none());
    }
}
