# Staged web UI

`scripts/build-sidecar.ts` builds `@overture/web` and copies `web/dist` here before the Tauri build. The
directory is ignored by git except for this placeholder, which keeps the Tauri resource path valid in a checkout
that has not run the UI build yet.
