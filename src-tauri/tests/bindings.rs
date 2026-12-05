//! Regenerates `src/bindings.ts` from the specta command registry.
//!
//! This lives in an integration test (not a `#[cfg(test)]` module) on purpose:
//! the lib unit-test harness cannot start on Windows CI runners, while a plain
//! test binary like this one runs headless and keeps the IPC contract honest.

use boltstrap_lib::{specta_builder, BINDINGS_PATH};
use specta_typescript::Typescript;

#[test]
fn export_bindings() {
    specta_builder()
        .export(Typescript::default(), BINDINGS_PATH)
        .expect("failed to export TypeScript bindings to src/bindings.ts");
}
