//! BoltStrap backend entry point: Tauri builder, plugins, tray, hotkeys, the
//! background workers and the `tauri-specta` TypeScript export.

pub mod commands;
pub mod core;
pub mod error;
pub mod models;
pub mod startup;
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
    // Logging first: a release build has no console, so a silent exit is
    // otherwise impossible to diagnose after the fact.
    startup::log("================ BoltStrap starting ================");
    startup::log(&format!(
        "version {} / pid {} / exe {:?}",
        env!("CARGO_PKG_VERSION"),
        std::process::id(),
        std::env::current_exe()
    ));
    startup::log(&format!("argv: {:?}", std::env::args().collect::<Vec<_>>()));
    startup::install_panic_hook();
    startup::log(&format!("log file: {}", startup::log_path().display()));

    let builder = specta_builder();

    // Only debug builds write the bindings, so a release build never mutates the
    // checked-in `src/bindings.ts`.
    #[cfg(debug_assertions)]
    builder
        .export(Typescript::default(), BINDINGS_PATH)
        .expect("failed to export TypeScript bindings to src/bindings.ts");

    let context = tauri::generate_context!();

    // The updater plugin is only registered when tauri.conf.json actually
    // carries a pubkey + endpoints. v0.1.x ships no signing key
    // (createUpdaterArtifacts = false), so registering it could only produce a
    // failing check(); it comes back in v0.2.0 once signing exists.
    let updater_configured = {
        let config = serde_json::to_value(context.config()).unwrap_or_default();
        let updater = &config["plugins"]["updater"];
        let pubkey = updater["pubkey"]
            .as_str()
            .map(|key| !key.trim().is_empty())
            .unwrap_or(false);
        let endpoints = updater["endpoints"]
            .as_array()
            .map(|list| !list.is_empty())
            .unwrap_or(false);
        pubkey && endpoints
    };
    startup::log(&format!(
        "updater: {}",
        if updater_configured {
            "enabled (pubkey + endpoints configured)"
        } else {
            "disabled (no signing key yet, see v0.2.0)"
        }
    ));

    let mut app = tauri::Builder::default()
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

            startup::log("single-instance: another launch requested, showing main");
            show_main_window(app, "single-instance");
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(AppState::new())
        .invoke_handler(builder.invoke_handler())
        .setup(move |app| {
            // Required for `events.*.listen()` to resolve event names.
            builder.mount_events(app);
            startup::log("setup: events mounted");

            let handle = app.handle().clone();
            let state = app.state::<AppState>();

            // Tauri creates the configured windows immediately before this hook,
            // so the main window always exists here. Show it first: every later
            // step (tray, hotkey, workers, bootstrap) is cosmetic and must never
            // be able to keep the launcher invisible.
            show_main_window(&handle, "setup:start");

            // Belt and braces: if something still hides the window, force it
            // back once the event loop has settled.
            let watchdog = handle.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
                ensure_main_visible(&watchdog, "watchdog");
            });

            // UAC-free self-install + HKCU protocol takeover. Never fatal: a
            // locked-down registry must not stop the launcher from starting.
            match installer::bootstrap(&state.paths) {
                Ok(()) => startup::log("ok   installer bootstrap + protocol takeover"),
                Err(err) => startup::log(&format!(
                    "warn installer bootstrap failed (non-fatal): {err}"
                )),
            }

            // config.json / profiles/*.json / accounts.enc.json
            match state.reload_from_disk() {
                Ok(()) => startup::log("ok   persisted state loaded"),
                Err(err) => startup::log(&format!(
                    "warn persisted state unreadable (non-fatal): {err}"
                )),
            }

            // cache/recent_games.json
            let recent = log_watcher::load_recent_games(&state.paths);
            startup::log(&format!("ok   recent games loaded: {}", recent.len()));
            if !recent.is_empty() {
                *AppState::lock(&state.recent_games) = recent;
            }

            let config = state.config_snapshot();
            startup::log(&format!(
                "ok   config: language={} minimize_to_tray={} multi_instance={}",
                config.language, config.minimize_to_tray, config.multi_instance_enabled
            ));

            // Hold the singleton objects when multi-instance is enabled.
            match multi_instance::apply_setting(&state, config.multi_instance_enabled) {
                Ok(()) => startup::log("ok   multi-instance applied"),
                Err(err) => startup::log(&format!(
                    "warn multi-instance setup failed (non-fatal): {err}"
                )),
            }

            // The overlay starts click-through; F8 (or the configured hotkey) flips it.
            if let Some(overlay) = app.get_webview_window("overlay") {
                let _ = overlay.set_ignore_cursor_events(true);
                startup::log("ok   overlay set to click-through");
            } else {
                startup::log("warn overlay window missing");
            }

            // Tray and hotkey are conveniences. A taken F8 or a missing icon
            // must not stop the launcher.
            match build_tray(app) {
                Ok(()) => startup::log("ok   tray icon created"),
                Err(err) => startup::log(&format!("warn tray icon unavailable (non-fatal): {err}")),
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
                startup::log("ok   close-to-tray handler installed");
            }

            match register_hotkey(&handle, &config.overlay.toggle_hotkey) {
                Ok(()) => startup::log(&format!(
                    "ok   hotkey registered ({})",
                    config.overlay.toggle_hotkey
                )),
                Err(err) => startup::log(&format!(
                    "warn hotkey registration failed (non-fatal): {err}"
                )),
            }

            // Phase 4 background workers.
            window_tracker::spawn(handle.clone());
            log_watcher::spawn(handle.clone());
            startup::log("ok   background workers spawned");

            // Cold start from the protocol handler: `BoltStrap.exe "roblox-player:..."`.
            let argv: Vec<String> = std::env::args().collect();
            if let Some(target) = protocol::from_argv(&argv) {
                startup::log("cold start: launching from a roblox-player URI");
                let uri_handle = handle.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(err) =
                        crate::commands::home::handle_external_uri(uri_handle, target).await
                    {
                        startup::log(&format!("warn cold-start URI launch failed: {err}"));
                    }
                });
            } else {
                startup::log("cold start: no roblox-player URI, plain launch");
            }

            // Final guarantee, after every fallible step has run.
            show_main_window(&handle, "setup:end");
            startup::log("setup: done");
            Ok(())
        });

    if updater_configured {
        app = app.plugin(tauri_plugin_updater::Builder::new().build());
    }

    if let Err(err) = app.run(context) {
        startup::log(&format!("fatal: the event loop failed: {err}"));
        return;
    }

    startup::log("exit: event loop finished normally");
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

/// Show, unminimize and focus the main window, logging every failure.
///
/// `show()` is deliberately called more than once during startup: the window is
/// created hidden (`visible: false`), so a single missed call would leave the
/// user staring at nothing.
fn show_main_window(app: &AppHandle, reason: &str) {
    let Some(window) = app.get_webview_window("main") else {
        startup::log(&format!("warn window: main is missing ({reason})"));
        return;
    };

    if let Err(err) = window.show() {
        startup::log(&format!("warn window.show failed ({reason}): {err}"));
    }
    if let Err(err) = window.unminimize() {
        startup::log(&format!("warn window.unminimize failed ({reason}): {err}"));
    }
    if let Err(err) = window.set_focus() {
        startup::log(&format!("warn window.set_focus failed ({reason}): {err}"));
    }

    match window.is_visible() {
        Ok(visible) => startup::log(&format!("window: main visible={visible} ({reason})")),
        Err(err) => startup::log(&format!("warn window.is_visible failed ({reason}): {err}")),
    }
}

/// Re-show the main window only when it is genuinely hidden.
fn ensure_main_visible(app: &AppHandle, reason: &str) {
    let Some(window) = app.get_webview_window("main") else {
        startup::log(&format!("warn window: main is missing ({reason})"));
        return;
    };

    match window.is_visible() {
        Ok(true) => startup::log(&format!("window: main still visible ({reason})")),
        Ok(false) => {
            startup::log(&format!("window: main is hidden, forcing show ({reason})"));
            show_main_window(app, reason);
        }
        Err(err) => startup::log(&format!("warn window.is_visible failed ({reason}): {err}")),
    }
}
