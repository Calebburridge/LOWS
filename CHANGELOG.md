# Changelog

All notable changes to LOWS are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [SemVer](https://semver.org/).

## [Unreleased]

## [0.3.0] — 2026-12-09

### Added

- **Search APs** in a floor's APs panel: filter by name, IP or model across the APs on this floor and the APs not placed on any map. Picking a placed AP centers and zooms the map on it; picking an unplaced one starts placing it.
- **Sort and collapse AP lists** in a floor's APs panel: A → Z or Z → A by name, and collapsible *On this floor*, *Not placed on a map* and *Detected in scans* sections. Both settings are remembered on the device.
- **Middle mouse button drag pans the map** on Windows, in every floor mode. It never places a point or AP.

### Changed

- Expo SDK 58 patch updates (expo 58.1.2, react-native 0.88.2, expo-file-system 58.0.17, expo-status-bar 58.0.6, @expo/metro-runtime 58.0.19), as now required by `expo-doctor`.
- The Windows app's test data folder (`LOWS_USER_DATA`) is applied before the single-instance check, so a test copy can run next to the normal app.

## [0.2.0] — 2026-12-08

### Added

- **Import access points from a controller CSV** (Network › Access points › Import CSV). Reads the columns Name, IP Address, Mode, Type and, per band, Channel, Power, Utilization and Noise, in any order; 6 GHz, MAC and Serial columns work too. A preview shows what will be added or updated first. APs are matched by name, so importing a newer export updates them without touching their placement or notes.
- Channel width is read from controller channel notation: `52+` / `144-` = 40 MHz, `36E` = 80 MHz, `36S` = 160 MHz.
- **AP inventory findings** in Issues and the PDF report, from the imported (controller-reported) values: 2.4 GHz channels other than 1/6/11, 40 MHz on 2.4 GHz, channel utilization ≥ 60 % (critical at ≥ 80 %), noise floor above −85 dBm, and 2.4 GHz transmit power not at least 3 dB below 5 GHz.
- The AP list, AP CSV export and report show per-radio utilization and noise.

### Fixed

- Windows: saving no longer reports an error when antivirus or the search indexer briefly locks a project file during journal compaction. The rename is retried, and compaction can never fail a save (the data was already written).
- Windows: `npm run desktop` and `npm run mobile` failed with `Unable to resolve "@lows/core"` when the terminal's path used a lowercase drive letter (`c:\dev\LOWS`). Expo now starts from a normalized path.
- Desktop tests: the LAN server test uses an OS-assigned free port, so it no longer fails when a random port is taken on CI.

## [0.1.0] — 2026-12-08

First release.

### Added

**Platforms**
- iPhone/iPad app for **Expo Go 58** (SDK 58), with an iPad-first layout: a sidebar plus a map and side panel on wide screens, tabs plus a bottom panel on phones. Light and dark mode.
- **Windows app** (Electron) using the same UI. Real Wi-Fi scanning comes from the Native Wifi API (`wlanapi.dll` via koffi), with a `netsh` fallback and Windows 11 24H2 location-consent detection with a one-click fix.

**Projects and floor plans**
- Organization → Site → Building → Floor hierarchy, with optional GPS site/building detection.
- Floor plans:
  - Import PNG/JPG from Photos, the camera or Files, or PDF on Windows (pdf.js).
  - Blank grid.
  - Rotate and crop; everything on the floor moves with the plan.
  - Scale calibration with a sanity check.
  - 2–3 point GPS georeferencing (similarity/affine) with accuracy circle.

**Surveys**
- Stop-and-go tap-to-measure on every platform; continuous walk mode on Windows.
- Manual entry; move, re-measure and delete points; undo for every edit.
- Active tests: HTTP latency/jitter/loss, gateway TCP probe, download/upload throughput, DNS-over-HTTPS.
- **LAN pairing** (6-digit code or QR): the iPad places points while the laptop records real RSSI. Two-way LAN sync (last-writer-wins per record, tombstones, blobs).

**Heatmaps and analysis**
- Heatmaps:
  - Metrics: RSSI, 2nd AP, SNR, AP count, co-channel, channel utilization, link rate, throughput up/down, latency, jitter, loss, per-AP coverage.
  - Bounded IDW (max distance) and survey-area clipping.
  - Light green → dark red; no color for no signal or no data.
  - Always-visible legend and a colorblind (viridis) palette.
  - Band/SSID/survey filters.
  - Predicted (AP simulator with walls) and compare views; PNG export.
- Analysis: an issues list with recommendations, 17 rules (coverage, roaming, channel plan, security, capacity, rogue BSSIDs, performance).

**Data and export**
- Network information store: APs and radios, SSIDs, VLANs, subnets/DHCP, controllers/platforms, ISP circuits, switches, channel plan, site notes and notes log.
- Export:
  - PDF report: cover, executive summary, heatmaps with legends, inventory, network config, findings, methodology, raw appendix, QR AP labels.
  - CSV (points, observations, APs).
  - `.lows` project files with merge-on-import; back up all projects.
- Storage:
  - Crash-safe local storage: SQLite WAL on iOS; an fsync'd append-only journal with atomic compaction on Windows.
  - Autosave on every change; fully offline.
- Data-source labels on every value; a proxy is never shown as dBm.

**Samples, brand and tooling**
- Sample project (simulated 7-AP floor and a second site) and a sample PDF report.
- LOWS logo and app icons.
- Tooling:
  - Strict TypeScript across the monorepo, ESLint, 67 unit tests.
  - GitHub Actions CI: typecheck, lint, tests, expo-doctor, iOS + web bundling.
  - A tag-triggered Windows installer build (NSIS + portable) with SHA-256 checksums.
