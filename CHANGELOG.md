# Changelog

All notable changes to `homebridge-trinnov-altitude` are documented in this file.

## [1.0.30] - 2026-12-08

- Added `CHANGELOG.md` and automated GitHub Release notes creation/updates in `.github/workflows/bump-version.yml` so Homebridge UI displays release notes for every version.

## [1.0.29] - 2026-12-08

- **Node.js 26.14 & Homebridge 2.5.1 Support:** Updated `engines` (`node: ^22.12.0 || ^24.0.0 || ^26.0.0`, `homebridge: ^1.8.0 || ^2.0.0`), added `"supports-hap"` keyword, and upgraded devDependencies (`@types/node@^26.6.11`, `homebridge@^2.5.1`, `typescript@^6.0.3`) with `ES2024` / `NodeNext`.
- Converted `'homebridge'` imports to `import type` so zero runtime `require('homebridge')` calls are emitted against ESM-only Homebridge 2.x.
- Added Homebridge 2.5+ `api.isHapEnabled()` guard in `discoverDevices()` and Node 26 / Homebridge 2.5.1 compatibility tests in `test-trinnov.mjs`.

## [1.0.28] - 2026-12-08

- Improved macOS Wake-on-LAN subnet broadcast burst, TCP connect guards, and Homebridge 2.x support.

## [1.0.27] - 2026-11-23

- Avoided throwaway port 44100 probes and flushed `bye` on disconnect.
