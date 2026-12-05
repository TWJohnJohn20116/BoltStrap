//! Core engine layer (no UI coupling).
//!
//! Phase 2: installer / protocol / DPAPI / Roblox API / updater / multi-instance.
//! Phase 3: mods_engine / fflag_engine / diagnostics.
//! Phase 4: log_watcher (server radar) / window_tracker (focus + process lifecycle).
//!
//! Hard safety rule for every module here: no memory reads/writes, no DLL
//! injection, no DirectX hooks, no patching of Roblox binaries, no elevation.

pub mod diagnostics;
pub mod dpapi;
pub mod fflag_engine;
pub mod installer;
pub mod log_watcher;
pub mod mods_engine;
pub mod multi_instance;
pub mod protocol;
pub mod roblox_api;
pub mod updater;
pub mod window_tracker;
