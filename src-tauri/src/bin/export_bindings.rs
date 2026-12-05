//! Regenerates `src/bindings.ts` from the specta command registry.
//!
//! Runs headless: it only serialises the command/event types, it never opens a
//! window or touches WebView2. CI calls it with `cargo run --bin export_bindings`
//! because test harnesses on the Windows runners fail to start with
//! STATUS_ENTRYPOINT_NOT_FOUND, while ordinary binaries run fine.

use boltstrap_lib::{specta_builder, BINDINGS_PATH};
use specta_typescript::Typescript;

fn main() {
    specta_builder()
        .export(Typescript::default(), BINDINGS_PATH)
        .expect("failed to export TypeScript bindings to src/bindings.ts");
    println!("wrote {BINDINGS_PATH}");
}
