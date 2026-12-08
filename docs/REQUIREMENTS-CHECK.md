# Requirements check (v0.1.0)

Each requirement from the original brief, with its status and the evidence for it.
✅ met · ⚠️ met with a limit (explained) · ❌ not met.

## Platforms

| # | Requirement | Status | Evidence |
|---|---|---|---|
| P1 | Runs on iPhone and iPad in **Expo Go 58.0.8 (SDK 58)** | ⚠️ | `expo-doctor` 20/20 (in CI and on a fresh clone); `expo export --platform ios` builds a 3.1 MB Hermes bundle; Metro serves an SDK `58.0.0` manifest and the iOS dev bundle (HTTP 200, 6.1 MB). **Not opened on a physical iPhone or iPad** in this session, because none was available to the automated build (see VERIFICATION §3). |
| P2 | Only libraries bundled in Expo Go; no custom native modules | ✅ | `apps/mobile/package.json`: only `expo-*`, `react-native-svg`, `@react-native-community/netinfo`, `react-native-safe-area-context`, `@expo/vector-icons`. `expo-doctor` reports no unsupported native packages. |
| P3 | First-class iPad layout | ✅ | `App.tsx` `ProjectShell`: at ≥ 768 px it uses a 280 px sidebar with the locations tree, and floor tools get a side panel. Phones get bottom tabs. Screenshots `docs/images/screenshot-ipad-survey.png` and `screenshot-iphone.png`. `app.json` has `supportsTablet: true` and every orientation. |
| P4 | Windows desktop app with **real RSSI** (Native Wifi API, `netsh` fallback) | ✅ | `apps/desktop/src/wlan.ts` (`WlanGetNetworkBssList` via koffi; `netsh` fallback). On a real Intel AX201: 53–64 BSSes per scan, a fresh scan in about 3.6 s. A point measured end to end showed −55 dBm, labeled "measured". The packaged `LOWS.exe` scans too. |
| P5 | Windows installer | ⚠️ | electron-builder NSIS and portable targets. The local build works with `--dir`. The installer itself is built on GitHub Actions (`release.yml`), because corporate antivirus on the build PC quarantines Electron's `ffmpeg.dll` during packaging (D20). The installer is unsigned (D21). |

## Organization & floor plans

| # | Requirement | Status | Evidence |
|---|---|---|---|
| O1 | Organization → Site → Building → Floor | ✅ | `core/model.ts`; `Locations.tsx`. In the E2E run: project → site "HQ" → building "Main" → floor "Level 1". |
| O2 | Import PNG/JPG | ✅ | `platform/images.ts` (image picker, camera, files); `files.web.ts` on Windows. |
| O3 | Import PDF if feasible | ⚠️ | Windows only (pdf.js renders page 1 at about 3000 px; tested at 3000×1941). Expo Go has no PDF rasterizer (D15). |
| O4 | Scale | ✅ | Scale tool; tests `computes meters per pixel…`, `rejects degenerate lines…`, `flags implausible scales…`. |
| O5 | Rotate and crop | ✅ | Plan mode: rotate 90° and a two-corner crop. Points, APs, walls, scale and anchors all move with the plan (test `remaps points on rotate and crop`). Manual check: 1200×800 cropped to 600×458 with the scale kept. A crop that would cut off points is refused. |
| O6 | Blank plan when no drawing exists | ✅ | "Blank grid" (1 m squares, scale preset), used in the E2E run. |

## Location / GPS

| # | Requirement | Status | Evidence |
|---|---|---|---|
| G1 | Auto-detect the site or building from GPS | ✅ | Overview → "Where am I?"; `core/geo.ts`; test `detects nearest site and gates GPS accuracy`. |
| G2 | GPS anchors on the plan | ✅ | Georeference with 2 anchors (similarity) or 3+ (affine, with residuals); tests `fits a similarity…`, `handles a rotated plan with three anchors…`, `rejects too few / too close anchors`. |
| G3 | Manual placement never blocked by GPS | ✅ | A tap always places a point. GPS only draws a dot and an accuracy circle. On Windows the GPS control is hidden. |

## Measurement

| # | Requirement | Status | Evidence |
|---|---|---|---|
| M1 | Record everything measurable on each platform | ✅ | **Windows:** every BSS with RSSI, channel, width, band, security, PHY, BSS Load, 11k/v/r and AP name, plus connection details. **All platforms:** HTTP RTT, gateway TCP probe, jitter, loss, download and upload throughput, DNS time, IP, subnet and network type. Shown in the E2E point detail. |
| M2 | Every value labeled with its source | ✅ | `Source` on each sample (`os-wlan`, `netsh`, `paired`, `manual`, `active-test`, `sample`, `predicted`). Tests `labels every RF value honestly as sample data`, `never presents active tests as dBm`. |
| M3 | Never present a throughput/latency proxy as dBm | ✅ | No proxy exists anywhere in the code. iOS on its own records no dBm (D4). This is enforced by a test. |
| M4 | Stop-and-go and continuous walk (Windows) | ✅ | Survey → tap; "Start walk (continuous)" with time-based placement between clicks (`core/walk.ts`, test `places samples proportionally between waypoints`). |
| M5 | Manual entry | ✅ | Manual entry mode and the point "Manual values" form (`ManualEntrySheet.tsx`). |
| M6 | LAN pairing: iPad marks points, laptop supplies RSSI | ⚠️ | `server.ts` `/rf/scan`, pairing, `lanClient.ts`. Tested with a simulated phone client against the real Windows server (it returned real scans) and by desktop tests. **Not tested from a physical iPad** (see P1). |
| M7 | Sync over LAN or by file transfer; no cloud | ✅ | Two-way LWW LAN sync (tests `syncs with last-writer-wins…`, `plans a manifest-based sync`) plus `.lows` export and import (merge or copy). |

## Heatmaps & analysis

| # | Requirement | Status | Evidence |
|---|---|---|---|
| H1 | Light green (great) → dark red (bad) | ✅ | `core/thresholds.ts`; test `produces a light-green to dark-red gradient`. |
| H2 | No color where there is no signal or no data | ✅ | Below the bad threshold, or no sample within R, is transparent. Tests `never colors beyond the max distance`, `handles 0 and 1 points`. Seen in the E2E screenshot: only the walked strip is colored. |
| H3 | Bounded interpolation | ✅ | Max distance (8 m) plus hull clipping with a buffer (`interpolate.ts`, RESEARCH §3). |
| H4 | Legend always visible | ✅ | An on-map legend overlay in Heatmaps, also on PNG exports and in the report. |
| H5 | Colorblind option | ✅ | Settings → Palette → viridis. |
| H6 | Extra metrics | ✅ | 2nd AP, SNR, AP count, CCI, utilization, rate, down/up, latency, jitter, loss, per-AP coverage, predicted coverage and a survey compare. |
| H7 | Issues list with recommendations | ✅ | `core/analysis.ts` (more than a dozen rules), test `finds the designed-in problems`; Issues screen with "Show on map". |

## Network information, export, data safety

| # | Requirement | Status | Evidence |
|---|---|---|---|
| N1 | Network information store | ✅ | APs and radios, SSIDs, VLANs, subnets/DHCP, controllers, ISP, switches, channel plan, notes (`RecordForm.tsx`, `core/forms.ts`). |
| E1 | PDF report | ✅ | `core/report.ts` → `printToPDF` / `expo-print`. Sample: `samples/sample-report.pdf`. |
| E2 | CSV / JSON | ✅ | Points, BSS observations and AP CSVs (formula-injection safe, by test). `.lows` is JSON. |
| E3 | PNG | ✅ | Heatmap PNG with plan and legend. |
| E4 | Backup / restore | ✅ | `.lows` per project; "Back up all projects"; import with merge or copy. Tests `round-trips`, `rejects garbage…`, `skips individually corrupt records…`, `migrates v0 files`. |
| S1 | Autosave | ✅ | Each edit writes immediately; a save-state icon is shown in the header. |
| S2 | Crash-safe | ✅ | Journal with fsync and torn-line tolerance (tests). **Manual:** force-killed Electron (`taskkill /F`) right after a point was saved; on relaunch all 3 points were there and the project reopened. iOS uses SQLite WAL. |
| S3 | Offline | ✅ | No network needed except for the optional internet speed and latency targets (marked as such). |

## Quality

| # | Requirement | Status | Evidence |
|---|---|---|---|
| Q1 | Light/dark, accessibility | ⚠️ | System/light/dark theme; accessibility labels on icon buttons (the E2E driver finds controls by them); colors always come with text (legend ranges, grade names). Not audited with VoiceOver on a device. |
| Q2 | Strict TypeScript; zero lint or type errors | ✅ | `npm run check` passes on a fresh clone and in CI. |
| Q3 | Unit tests for the math | ✅ | 57 core tests + 10 desktop tests. |
| Q4 | Logo | ✅ | `docs/images/logo.png`; app icons generated from it (`npm run icons`). |
| Q5 | Sample project | ✅ | `samples/sample-project.lows` and "Open sample project" in the app. |

## Repository & delivery

| # | Requirement | Status | Evidence |
|---|---|---|---|
| R1 | Keep the MIT LICENSE; replace the README | ✅ | `LICENSE` unchanged; new README with an architecture diagram and run steps. |
| R2 | Work on `initial-build`, commit and push often, `.gitignore` | ✅ | Branch history; `.gitignore` covers builds, `node_modules`, env files and generated output. |
| R3 | CI (optional) | ✅ | `ci.yml` is green on GitHub. |
| R4 | Docs: RESEARCH, DECISIONS, REQUIREMENTS-CHECK, VERIFICATION, USER-GUIDE, KNOWN-LIMITATIONS, CHANGELOG | ✅ | `docs/`, `CHANGELOG.md`. |
| R5 | PR into `main`, not merged | ✅ | Opened at the end of this build (link in the final report). |
| R6 | Release v0.1.0 with the Windows installer | ✅ | Tag `v0.1.0` → `release.yml` attaches `LOWS-Setup-0.1.0-x64.exe`, `LOWS-Portable-0.1.0-x64.exe` and `SHA256SUMS.txt`. |
| R7 | No secrets or personal data committed | ✅ | No tokens in the repo. Commits use the noreply address. Screenshots use only the generated sample data; real network names seen during testing are kept out of the repo. |
