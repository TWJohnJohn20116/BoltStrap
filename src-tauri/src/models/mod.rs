//! Shared data structures crossing the IPC boundary.
//!
//! Every type in this module is `#[derive(Serialize, Deserialize, specta::Type)]`
//! and `#[serde(rename_all = "camelCase")]` so the generated
//! `src/bindings.ts` matches the serde wire format exactly.

pub mod account;
pub mod config;
pub mod engine;
pub mod events;
pub mod modpack;
pub mod profile;
pub mod session;
