# Rekindle

## Chrome Extension Versioning
- Whenever any runtime file under `extension/` (anything outside `extension/test/`) or `scripts/build-extension.mjs` changes, bump `version` in `extension/manifest.json` (e.g. patch increment) and rebuild (`npm run build:extension`) so reloading the extension in `chrome://extensions` visibly confirms the new version.
- CI enforces this on pull requests via `scripts/check-extension-version.mjs`.
