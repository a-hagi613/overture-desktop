# Bundled migrations placeholder

The shell bundles this directory as `$RESOURCE/engine/drizzle` (`tauri.conf.json` → `bundle.resources`) and the
compiled engine resolves it from its own executable folder:

- macOS app bundle: `Contents/Resources/engine/drizzle`
- Windows and Linux: `engine/drizzle` next to the executable

P2 owns `engine/drizzle` and ships the real Drizzle migrations there. `scripts/build-sidecar.ts` copies that
directory here before every Rust build, replacing every staged file except this README. If the source directory
does not exist yet, the resource path still exists so the packaged smoke test can prove the launch layout.
