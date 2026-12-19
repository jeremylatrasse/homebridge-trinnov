# Changelog

All notable changes to `homebridge-trinnov-altitude` are documented in this file.

## [1.0.36] - 2026-12-19

- **Socket Teardown Hardening:** Added a no-op `'error'` listener after `sock.removeAllListeners()` in `TrinnovClient.disconnect()` so late socket errors during shutdown cannot cause an uncaught exception.
- **Repository Cleanup:** Removed tracked Xcode cache files (`27.2-27B52/Xcode/`).

## [1.0.35] - 2026-12-13

- **Homebridge Verified Readiness:** Added an early `config` null/object guard in `TrinnovAltitudePlatform`, avoided writing empty discovery files when all devices are invalid, wrapped `async` `setInterval` callbacks in `try/catch`, removed the premature Verified badge from `README.md`, updated `config.schema.json` and `MAINTAINING.md`, and expanded CI testing to Node `22`, `24`, and `26`.

## [1.0.34] - 2026-12-10

- Guarded optional `InputDeviceType` and `TargetVisibilityState` characteristics in `registerInputSource` (`src/platformAccessory.ts`) so older or customized HAP/Homebridge environments without those characteristics do not throw.

## [1.0.33] - 2026-12-10

- Version bump release following the CI workflow update in `1.0.32`.

## [1.0.32] - 2026-12-10

- Upgraded `actions/checkout` and `actions/setup-node` to `v7` in `.github/workflows/bump-version.yml` for Node 24 runner compatibility.

## [1.0.31] - 2026-12-10

- Preserved configured `InputSource` names and visibility in Apple Home (`src/platformAccessory.ts`).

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
