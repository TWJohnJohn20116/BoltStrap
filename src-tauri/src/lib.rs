//! BoltStrap backend entry point: Tauri builder, plugins, tray, hotkeys, the
//! background workers and the `tauri-specta` TypeScript export.

pub mod commands;
pub mod core;
pub mod error;
pub mod models;
pub mod state;

use std::sync::atomic::Ordering;

use specta_typescript::Typescript;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_specta::{collect_commands, collect_events, Builder, Event};

use crate::core::{installer, log_watcher, multi_instance, protocol, window_tracker};
use crate::models::events::{
    FocusedSessionChanged, LaunchProgress, OverlayInteractiveToggled, UriAccountPickerRequested,
};
use crate::state::AppState;

/// Where `bindings.ts` is written, relative to `src-tauri/`.
pub const BINDINGS_PATH: &str = "../src/bindings.ts";

/// Build the complete IPC description: every command, every event, every type.
///
/// The same builder drives three things: the Tauri invoke handler, the event
/// registry, and the TypeScript export - so the frontend contract can never drift
/// from the Rust signatures.
pub fn specta_builder() -> Builder<tauri::Wry> {
    Builder::<tauri::Wry>::new()
        .commands(collect_commands![
            // Home / core
            commands::home::get_recent_games,
            commands::home::launch_game,
            commands::home::launch_from_uri_selection,
            commands::home::get_system_health,
            // Accounts
            commands::accounts::list_accounts,
            commands::accounts::open_webview_login,
            commands::accounts::start_quick_login,
            commands::accounts::poll_quick_login,
            commands::accounts::remove_account,
            // Profiles
            commands::profiles::list_profiles,
            commands::profiles::save_profile,
            commands::profiles::delete_profile,
            // Mods
            commands::mods::list_mods,
            commands::mods::toggle_mod,
            commands::mods::reorder_mods,
            commands::mods::import_mod_package,
            commands::mods::export_boltpack,
            commands::mods::delete_mod,
            // Engine / diagnostics
            commands::engine::sync_fflag_allowlist,
            commands::engine::run_diagnostics,
            commands::engine::fix_diagnostic_issue,
            // Appearance / settings
            commands::settings::get_app_config,
            commands::settings::save_app_config,
            commands::settings::restore_clean_roblox,
            // Overlay
            commands::overlay::get_focused_session,
            commands::overlay::set_overlay_interactive,
            commands::overlay::overlay_reconnect,
            commands::overlay::overlay_server_hop,
        ])
        .events(collect_events![
            UriAccountPickerRequested,
            LaunchProgress,
            FocusedSessionChanged,
            OverlayInteractiveToggled,
        ])
        // Unix timestamps (i64) and counts (usize) cross the IPC boundary as plain
        // JS numbers; every value we send fits comfortably inside 2^53.
        .dangerously_cast_bigints_to_number()
}

/// Start the launcher. Called from `main.rs`.
pub fn run() {
    let builder = specta_builder();

    // Only debug builds write the bindings, so a release build never mutates the
    // checked-in `src/bindings.ts`.
    #[cfg(debug_assertions)]
    builder
        .export(Typescript::default(), BINDINGS_PATH)
        .expect("failed to export TypeScript bindings to src/bindings.ts");

    tauri::Builder::default()
        // Must be the first plugin: a second instance hands its argv to the
        // running process instead of starting a second launcher.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            let handle = app.clone();

            if let Some(target) = protocol::from_argv(&argv) {
                tauri::async_runtime::spawn(async move {
                    if let Err(err) =
                        crate::commands::home::handle_external_uri(handle, target).await
                    {
                        eprintln!("BoltStrap: external URI launch failed: {err}");
                    }
                });
                return;
            }

            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(AppState::new())
        .invoke_handler(builder.invoke_handler())
        .setup(move |app| {
            // Required for `events.*.listen()` to resolve event names.
            builder.mount_events(app);

            let handle = app.handle().clone();
            let state = app.state::<AppState>();

            // UAC-free self-install + HKCU protocol takeover.
            if let Err(err) = installer::bootstrap(&state.paths) {
                eprintln!("BoltStrap: installer bootstrap failed: {err}");
            }

            // config.json / profiles/*.json / accounts.enc.json
            if let Err(err) = state.reload_from_disk() {
                eprintln!("BoltStrap: could not load persisted state: {err}");
            }

            // cache/recent_games.json
            let recent = log_watcher::load_recent_games(&state.paths);
            if !recent.is_empty() {
                *AppState::lock(&state.recent_games) = recent;
            }

            let config = state.config_snapshot();

            // Hold the singleton objects when multi-instance is enabled.
            if let Err(err) = multi_instance::apply_setting(&state, config.multi_instance_enabled) {
                eprintln!("BoltStrap: multi-instance setup failed: {err}");
            }

            // The overlay starts click-through; F8 (or the configured hotkey) flips it.
            if let Some(overlay) = app.get_webview_window("overlay") {
                let _ = overlay.set_ignore_cursor_events(true);
            }

            if let Err(err) = build_tray(app) {
                eprintln!("BoltStrap: tray icon unavailable: {err}");
            }

            // Close-to-tray instead of exiting.
            if let Some(window) = app.get_webview_window("main") {
                let window_handle = window.clone();
                let app_handle = handle.clone();
                window.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        let state = app_handle.state::<AppState>();
                        if state.config_snapshot().minimize_to_tray {
                            api.prevent_close();
                            let _ = window_handle.hide();
                        }
                    }
                });
                let _ = window.show();
            }

            if let Err(err) = register_hotkey(&handle, &config.overlay.toggle_hotkey) {
                eprintln!("BoltStrap: hotkey registration failed: {err}");
            }

            // Phase 4 background workers.
            window_tracker::spawn(handle.clone());
            log_watcher::spawn(handle.clone());

            // Cold start from the protocol handler: `BoltStrap.exe "roblox-player:..."`.
            let argv: Vec<String> = std::env::args().collect();
            if let Some(target) = protocol::from_argv(&argv) {
                let uri_handle = handle.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(err) =
                        crate::commands::home::handle_external_uri(uri_handle, target).await
                    {
                        eprintln!("BoltStrap: cold-start URI launch failed: {err}");
                    }
                });
            }

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running BoltStrap");
}

/// System tray: show the main window / quit.
fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "顯示 BoltStrap", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "結束 BoltStrap", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &quit])?;

    let mut builder = TrayIconBuilder::with_id("boltstrap-tray")
        .menu(&menu)
        .tooltip("BoltStrap")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
            }
            "quit" => app.exit(0),
            _ => {}
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;
    Ok(())
}

/// (Re)bind the overlay hotkey. Safe to call on every settings save.
pub(crate) fn register_hotkey(app: &AppHandle, raw: &str) -> Result<(), String> {
    let shortcut: Shortcut = raw
        .parse()
        .unwrap_or_else(|_| Shortcut::new(None, Code::F8));

    let manager = app.global_shortcut();
    let _ = manager.unregister_all();

    manager
        .on_shortcut(shortcut, move |app, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                toggle_overlay_interactive(app);
            }
        })
        .map_err(|err| err.to_string())
}

/// Flip the overlay between click-through and interactive.
fn toggle_overlay_interactive(app: &AppHandle) {
    let state = app.state::<AppState>();
    let interactive = !state.overlay_interactive.load(Ordering::SeqCst);
    state
        .overlay_interactive
        .store(interactive, Ordering::SeqCst);

    if let Some(window) = app.get_webview_window("overlay") {
        let _ = window.set_ignore_cursor_events(!interactive);
        if interactive {
            let _ = window.set_focus();
        }
    }

    let _ = OverlayInteractiveToggled { interactive }.emit(app);
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `cargo test --lib export_bindings` regenerates `src/bindings.ts` without
    /// opening a window, which keeps CI honest about the IPC contract.
    #[test]
    fn export_bindings() {
        specta_builder()
            .export(Typescript::default(), BINDINGS_PATH)
            .expect("failed to export TypeScript bindings");
    }
}
