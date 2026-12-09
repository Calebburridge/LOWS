<p align="center"><img src="docs/images/logo.png" width="96" alt="LOWS logo"></p>

# LOWS — Low Orbiting Wireless Scanner

LOWS is an offline tool for Wi-Fi site surveys and heatmaps.

- **Windows laptop:** the app reads real signal strength (RSSI) from the Wi-Fi adapter through the Windows Native Wifi API.
- **iPhone and iPad:** the app runs inside **Expo Go**, with an iPad-first layout. Mark where you stand on a floor plan, run latency, throughput and DNS tests, and manage the project.
- **Together:** pair an iPad with the laptop and every point you tap on the iPad records the laptop's real RSSI for every access point in range.

There is no cloud and no account. Your data stays on your devices, and they talk to each other directly over your local network.

| Heatmap (Windows) | Issues & recommendations |
|---|---|
| ![Signal heatmap of the sample floor](docs/images/screenshot-heatmap.png) | ![Issues list](docs/images/screenshot-issues.png) |

| Survey mode at iPad size | Phone layout | Network information |
|---|---|---|
| ![Survey at iPad size](docs/images/screenshot-ipad-survey.png) | ![Phone layout](docs/images/screenshot-iphone.png) | ![Network inventory](docs/images/screenshot-network.png) |

*(The UI is the same on every platform. These screenshots were captured in the Windows app at each device's window size. A sample PDF report is in [`samples/sample-report.pdf`](samples/sample-report.pdf).)*

---

## What it does

- **Projects:** Organization → Site → Building → Floor. Optional GPS lets the app detect which site or building you are at. GPS never blocks anything: you can always place points by tapping.
- **Floor plans:**
  - Import PNG or JPG from Photos, the camera or Files. On Windows you can also import PDF (first page).
  - Start on a blank 1 m grid.
  - Rotate or crop.
  - Set the scale by drawing a line over a known distance.
  - Georeference with 2–3 GPS anchors; the GPS accuracy circle is shown.
- **Surveys:**
  - Tap your position to measure ("stop-and-go"). On Windows, "continuous walk" places points along your path.
  - Manual entry mode for readings taken with another tool.
  - Points can be moved, re-measured or deleted, and every action can be undone.
- **Heatmaps:**
  - Metrics: signal (RSSI), 2nd-strongest AP, SNR, AP count, co-channel interference, channel utilization, link rate, download/upload throughput, latency, jitter, packet loss, and per-AP coverage.
  - Colors run **light green = great → dark red = bad**. Where there is no usable signal or no measurement nearby there is **no color**, and color never spreads past the max distance (default 8 m) or outside the walked area.
  - The legend is always visible. A colorblind-safe (viridis) palette is available.
  - Filters by band, SSID and survey.
  - Predicted coverage (AP placement simulator using walls), plus a before/after comparison.
- **Analysis:** an issues list with recommendations for:
  - dead and weak zones, and points below the voice target
  - 2.4 GHz-only areas and low redundancy (no second AP)
  - sticky-client risk
  - co-channel overlap, non-1/6/11 channels and 40 MHz on 2.4 GHz
  - too many SSIDs, open or legacy security, high channel utilization
  - unknown BSSIDs broadcasting your SSIDs
  - poor performance
- **Network information store:** APs (with radios, MAC, IP, serial, mount), SSIDs, VLANs, subnets/DHCP, controllers, ISP circuits, switches, channel plan, site notes.
- **Controller CSV import:** load your AP list (name, IP, model, and per-band channel, power, utilization and noise) from a controller export. LOWS flags overlapping 2.4 GHz channels, high utilization, elevated noise and unbalanced band power.
- **Export:**
  - PDF report: cover, executive summary, heatmaps with legends, AP inventory, network config, findings, methodology, raw appendix, and optional QR AP labels.
  - CSV (points, BSS observations, AP inventory) and heatmap PNGs.
  - `.lows` project files: back up and restore, or move projects between devices. Importing merges changes (newest edit wins per item).
- **Data safety:** everything is saved the moment you make a change. Storage is SQLite (WAL) on iOS and a crash-safe append-only journal on Windows. The app works fully offline.
- **Honest data:** every value is labeled with where it came from: OS Wi-Fi API, `netsh`, paired laptop, manual entry, active test, or sample. A throughput or latency proxy is never presented as dBm.

> **Why the iPhone can't measure RSSI:** Apple provides no public API for Wi-Fi signal strength, scan results or nearby BSSIDs. Expo Go cannot load custom native code either. On iOS, LOWS records what *can* be measured (latency, throughput, DNS and the connected network's IP details). For real dBm you pair the iPad with the Windows laptop, or type readings in from another tool. See [RESEARCH.md](docs/RESEARCH.md).

## Architecture

```mermaid
flowchart LR
  subgraph Shared["Shared TypeScript"]
    CORE["packages/core<br/>data model · RF math · IDW heatmaps<br/>analysis · sync (LWW) · .lows format<br/>PDF report HTML · PNG encoder"]
    UI["apps/mobile<br/>React Native UI (Expo SDK 58)<br/>iPad/iPhone + react-native-web"]
  end
  subgraph iOS["iPhone / iPad — Expo Go 58"]
    UI_IOS["LOWS UI"]
    SQL[(expo-sqlite<br/>WAL)]
    TESTS["active tests<br/>latency · throughput · DNS"]
  end
  subgraph WIN["Windows — Electron"]
    UI_WIN["LOWS UI<br/>(Expo web export)"]
    MAIN["main process"]
    WLAN["wlanapi.dll via koffi<br/>(netsh fallback)"]
    JOURNAL[(append-only<br/>JSONL journal)]
    LAN["LAN service :47800<br/>pair · rf/scan · sync · speed"]
  end
  CORE --> UI
  UI --> UI_IOS
  UI --> UI_WIN
  UI_IOS --- SQL
  UI_IOS --- TESTS
  UI_WIN -- "window.lowsDesktop bridge" --> MAIN
  MAIN --- WLAN
  MAIN --- JOURNAL
  MAIN --- LAN
  UI_IOS <-- "Wi-Fi LAN, token auth<br/>RSSI per tap + 2-way sync" --> LAN
```

- **`packages/core`:** platform-free logic (strict TypeScript, 57 unit tests): RF/channel math, IE parsing, bounded IDW interpolation, survey-area clipping, PNG encoding, analysis, sync, file format, CSV, report.
- **`apps/mobile`:** the single UI codebase. It runs natively in Expo Go on iOS and as a web export inside the Windows app. Platform differences live in `*.native.ts` / `*.web.ts` files.
- **`apps/desktop`:** the Electron host. It serves the UI from `app://` and exposes a typed bridge (`DesktopBridge` in core) for storage, Wi-Fi scanning, files, PDF and the LAN server (10 tests).

## Run it (under 5 minutes)

**Requirements:**
- Node.js **22.12 or newer** (24 LTS works). Check with `node -v`.
- Git.
- For iOS: **Expo Go 58.0.8** (SDK 58) from the App Store.

```bash
git clone https://github.com/Calebburridge/LOWS.git
cd LOWS
git checkout initial-build   # until the PR is merged
npm install
```

### iPhone / iPad (Expo Go)

```bash
npm run mobile            # = npx expo start, in apps/mobile
```

1. Put your phone or iPad on the **same Wi-Fi** as your computer.
2. Scan the QR code from the terminal with the iOS **Camera** app. It opens in Expo Go.
3. If the QR code doesn't connect (guest Wi-Fi, VPN, client isolation), use a tunnel instead:

   ```bash
   cd apps/mobile && npx expo start --tunnel
   ```

   - **LAN mode** (default) is fastest. Both devices must reach each other.
   - **Tunnel mode** works across networks but is slower.
4. In the app, tap **Open sample project** to explore heatmaps, issues and the report right away.

### Windows

The easiest route is to download the installer from the [latest release (v0.3.0)](https://github.com/Calebburridge/LOWS/releases/tag/v0.3.0):

- **`LOWS-Setup-0.3.0-x64.exe`** installs LOWS. It's unsigned, so in SmartScreen click **More info → Run anyway**.
- **`LOWS-Portable-0.3.0-x64.exe`** runs without installing.

To run from source instead:

```bash
node node_modules/electron/install.js   # one-time: download the Electron runtime
npm run desktop                          # builds the web UI + main process, then starts Electron
```

To build the installer yourself, run `npm run dist -w @lows/desktop`. The output goes to `apps/desktop/release/`.

**Windows 11 24H2 and later:** Wi-Fi scan results need Location access. Turn on **Settings → Privacy & security → Location → Location services** and **Let desktop apps access your location**. LOWS detects when this is blocked and links you to the setting. The first time LOWS starts its LAN service, allow it through Windows Firewall on **private** networks so an iPad can pair.

### Pair iPad ↔ laptop

1. On Windows, go to **Export → Pair an iPhone / iPad**. It shows the address, a 6-digit code and a QR code.
2. On the iPad, go to **Settings → Pair with LOWS on Windows**. Scan the QR code, or type the address and code.
3. On iOS, allow **Local Network** access when asked.

From then on, every point you place on the iPad records the laptop's scan (taken at that moment) with source **paired**. **Sync** copies projects between the two devices in both directions.

## Development

```bash
npm run typecheck   # strict TS: core, mobile, desktop
npm run lint        # ESLint (typescript-eslint, react-hooks)
npm test            # vitest: core math/data (57) + desktop storage/LAN (10)
npm run sample      # regenerate samples/sample-project.lows + docs/images previews
npm run icons -w @lows/core   # re-render app icons from the logo
```

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs the checks above, `expo-doctor`, and iOS + web bundling on every push. Pushing a `v*` tag builds the Windows installer on a clean Windows runner and attaches it to the GitHub Release ([`release.yml`](.github/workflows/release.yml)).

## Documentation

- [User guide](docs/USER-GUIDE.md): survey workflow, settings, troubleshooting
- [Known limitations](docs/KNOWN-LIMITATIONS.md)
- [Research](docs/RESEARCH.md): platform APIs, Wi-Fi design thresholds, interpolation
- [Decisions](docs/DECISIONS.md): every ambiguous choice and why
- [Requirements check](docs/REQUIREMENTS-CHECK.md): each requirement ✅ / ⚠️ / ❌ with evidence
- [Verification](docs/VERIFICATION.md): three verification passes
- [Changelog](CHANGELOG.md)

## License

[MIT](LICENSE)
