# Verification (v0.1.0)

There were three passes, as the brief asked: **(1) requirements**, **(2) correctness and robustness**, **(3) fresh-eyes end to end**.
Environment: Windows 11 Pro (26200), Intel Wi-Fi 6 AX201, Node 24.18 / npm 11. CI runs on Ubuntu with Node 22.

## Pass 1: requirements

Every line of the brief was checked against the build. The result, with evidence for each item, is [REQUIREMENTS-CHECK.md](REQUIREMENTS-CHECK.md): no ❌. The ⚠️ items are the platform limits in [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md):

- no physical iOS device test
- PDF import only on Windows
- the installer is built in CI and unsigned
- no on-device accessibility audit

Gaps found and fixed in this pass:

| Gap | Fix |
|---|---|
| No crop tool (rotate only) | Two-corner crop that moves points, APs, walls, scale and anchors; refuses to cut off data. |
| No feedback when Windows blocks scans | Live scanner-status panel with an "Open Location settings" button and "Scan again". |
| Site notes saved on every keystroke and could clobber a sync | Local draft with Save/Discard. |
| Thresholds could be entered out of order | Validation (ordering, −110…−10 dBm) plus presets. |
| Docs claimed SNR from an assumed noise floor | Removed. SNR is drawn only where noise was recorded. |

## Pass 2: correctness and robustness

### Automated

| Check | Result |
|---|---|
| `npm run typecheck` (strict TS: core, mobile, desktop) | 0 errors |
| `npm run lint` (typescript-eslint, react-hooks) | 0 problems |
| `npm test`: core | **57/57** (math: scale, transforms, georeference, IDW bounds, PNG/deflate, walk, prediction; data: IE parsing, security, netsh parsing and location-block detection, analysis, sync, file format, CSV injection) |
| `npm test`: desktop | **10/10** (journal persistence, torn last line, compaction, blob/kv path safety, LAN auth/pairing/code rotation/rate limit, RF scan endpoint, LWW sync, blob traversal) |
| `npx expo-doctor` | 20/20 checks passed |
| `expo export --platform ios` and `--platform web` | Both bundle (Hermes iOS bundle 3.1 MB) |
| GitHub Actions CI | Green |

### Edge cases checked by hand

| Case | Result |
|---|---|
| Force-kill (`taskkill /F`) right after a point is saved | On relaunch all points were present and the last project reopened. |
| Renderer crash | Handled in code: the UI reloads automatically, at most 3 times a minute (D22). Not reproduced on purpose. |
| Windows 24H2 location gate (ERROR_ACCESS_DENIED / netsh message) | Detected, explained, and linked to the setting (unit test plus UI). |
| Wi-Fi service stopped (error 1062) or no adapter | Handled in code (status panel message); manual entry and active tests still work. Not reproduced on this PC. |
| Tapping again while a point is still measuring | "Still measuring the previous point…"; no duplicate point. |
| Gateway that drops TCP probes | Gateway latency is recorded as high/lossy and labeled "TCP probe to gateway"; the internet latency is unaffected (seen on the test network). |
| 0, 1 or 2 points, duplicate points, huge plans | Tests (`handles 0 and 1 points`, `averages duplicate points`, `caps grid size…`, `downscales huge plans only`). |
| Degenerate or implausible scale lines | Rejected or warned (tests). |
| Corrupt, garbage or old `.lows` files | Friendly errors; corrupt records are skipped and reported; v0 migrates (tests). |
| CSV formula injection (`=`, `+`, `-`, `@`) | Escaped (test). |
| LAN: no token, wrong code ×5, path traversal, `..` blob ids | 401 / code rotated / blocked (tests, plus a manual run with a simulated phone client). |
| Two devices editing the same record | Last writer wins with a deterministic tie-break; deletions propagate (test). |
| PDF plan import | Page 1 renders at 3000×1941 under the app's CSP. |
| Heatmap performance | 165 points about 0.2 s, 1,000 points about 0.5 s (Node 24). |

## Pass 3: fresh eyes, end to end

### Fresh clone

`git clone` → `npm ci` (about 77 s) → `npm run check`: typecheck, lint and **67 tests all pass**. In the same clone, `expo-doctor` passed 20/20 and `expo export --platform ios` succeeded.

### Expo Go path

`npx expo start` in the fresh clone. Requesting the manifest the way Expo Go does (`expo-platform: ios`) returns `sdkVersion 58.0.0` and name `LOWS`. The iOS dev bundle downloads with HTTP 200 (6.1 MB). **Limit:** there was no physical iPhone or iPad, so the app was not opened inside Expo Go 58.0.8 itself. The same UI was exercised at iPad and phone window sizes in the Windows app and in a browser, with no console errors.

### Windows app, new user, empty data folder

Run from source with an isolated user-data folder and driven through the UI over the DevTools protocol (`apps/desktop/scripts/cdp.mjs`), step by step as a first-time user would:

1. Create a project, then site **HQ** → building **Main** → floor **Level 1** → **Blank grid** plan.
2. **Survey:** the status panel showed "Wi-Fi scanner active (Native Wifi API)". Three taps gave three points, each with real RSSI (−55 dBm, *measured*), every BSSID in range, latency, jitter, loss, throughput and DNS.
3. **Force-kill and relaunch:** all three points were kept.
4. **Overview** shows "1 floor · 3 points · 100 % ≥ −67 dBm · 4 findings". **Issues** lists the findings with recommendations.
5. **Heatmaps → Signal:** color only along the walked strip (bounded), the legend visible, the summary correct, and SSID/band filters populated from the scan.
6. **Report and exports** were exercised on the sample project. The PDF (`samples/sample-report.pdf`) was printed by the same `printToPDF` path; CSV and `.lows` round-trip are covered by tests.

Earlier in the build, the **packaged** `win-unpacked/LOWS.exe` was also run: native scans worked from the asar-unpacked koffi binary.

### Not covered (honestly)

- A physical iPhone or iPad in Expo Go 58.0.8, including camera QR pairing and the iOS Local Network prompt.
- Installing the CI-built NSIS installer on a clean PC. CI builds it on `windows-latest`; it uses the same electron-builder configuration as the tested `--dir` build.
- Screen readers (VoiceOver/Narrator).
- Non-Intel Wi-Fi drivers, and ARM64 Windows.
