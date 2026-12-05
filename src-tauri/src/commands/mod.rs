//! Tauri IPC command surface, grouped by frontend tab.
//!
//! Phase 1 rule: every command below is a real, registered command with its final
//! signature; only the bodies are stubs. Read-only commands answer from
//! [`crate::state::AppState`], everything that needs the OS returns a typed
//! [`crate::error::AppError`] naming the phase that implements it.

pub mod accounts;
pub mod engine;
pub mod home;
pub mod mods;
pub mod overlay;
pub mod profiles;
pub mod settings;
