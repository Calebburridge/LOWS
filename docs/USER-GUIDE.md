# LOWS user guide

## 1. Concepts

| Term | Meaning |
|---|---|
| **Project** | One customer or organization. It contains sites, the network inventory and settings. |
| **Site → Building → Floor** | Where you survey. Sites and buildings can have a GPS location, so LOWS can tell you where you are. |
| **Survey** | One walk of one floor. It has a date, a surveyor, a device and a mode. A floor can have many surveys (before/after, 2.4 vs 5 GHz runs…). |
| **Point** | One measurement location on the plan, with everything measured there. |
| **Source** | Where a value came from: `os-wlan` (Windows Wi-Fi API), `netsh` (Windows fallback, approximate dBm), `paired` (laptop measured while you tapped the iPad), `manual` (typed in), `active-test` (latency/throughput/DNS), `sample` (demo data), `predicted` (simulator). |

**Moving around a plan:** drag to pan (on Windows the **middle mouse button** pans too, in every mode, without placing anything), scroll or pinch to zoom, and use the **+ / − / fit** buttons in the corner.

Everything saves automatically. The check-mark in the header turns into a disk icon while saving. **Undo** (↶) is in every floor tool.

## 2. Quick start (5 minutes)

1. **Projects → Open sample project.** Look around: **Overview**, **Floors**, **Issues**, **Network**, **Export**.
2. Open **Level 1 → Heatmaps**. Switch metrics (Signal, 2nd AP, SNR, CCI…), filter by band or SSID, and tap the map to read the value at any spot.
3. Open **Issues** and tap **Show on map** on a finding.
4. Go to **Export → Create PDF report** to see the deliverable.
5. Delete the sample when you are done: **Settings → Danger zone**.

## 3. Setting up a real survey

1. **New project**: name it after the customer or site.
2. **Floors → Add site / campus**:
   - Optionally tap **Use my current location**. LOWS can then auto-detect the site on **Overview → Where am I?**
   - Add a building, then a floor.
3. **Add a floor plan** (the floor opens in **Plan** mode). Choose one of:
   - **From Photos / Take photo / From Files**: PNG or JPG. Photograph the evacuation map if that's all you have.
   - **Import image or PDF** (Windows): the first page of a PDF is rendered at about 3000 px.
   - **Blank grid**: a 1 m grid with the scale already set, for when no drawing exists.
   - Large images are downscaled to 4096 px on the long side. **Rotate 90°** or **Crop** in Plan mode moves everything with the plan.
4. **Scale**: tap two points on something you know the length of (a long wall, a corridor), then enter its length. Longer lines are more accurate, and LOWS warns about implausible results. Without a scale, distances are approximate and the heatmap's max distance is a guess (the report says so).
5. **GPS** (optional): add 2–3 anchors far apart, either by standing there and tapping **Use my current GPS position** or by typing coordinates from a map. LOWS then shows your GPS dot and accuracy circle on the plan. You never *have* to use GPS.
6. **APs** (optional but recommended): place installed APs (and planned ones for the simulator). You can import BSSIDs from what was heard: LOWS suggests APs from scan results and estimates where they are from the strongest readings.
   - **Search APs** (top of the APs panel) filters by name, IP or model across the APs on this floor and the ones not placed on any map yet. Click a placed AP to center the map on it; click an unplaced one, then tap the map to place it.
   - **Sort by name** switches the lists between A → Z and Z → A. Click a list heading (*On this floor*, *Not placed on a map*, *Detected in scans*) to collapse or expand it. Both choices are remembered; while you search, matches are shown even in collapsed lists.

## 4. Measuring

### On Windows (real RSSI)

- **Survey → tap where you stand.** LOWS scans (about 3 s) and stores every BSSID heard: RSSI, channel, width, band, security, PHY, BSS Load, 802.11k/v/r and AP name where advertised. If **Run active tests** is on, it also records latency, throughput and DNS.
- **Start walk (continuous)**:
  1. Click your starting point.
  2. Walk at a steady pace while LOWS scans repeatedly.
  3. Click each time you pass a landmark or turn.
  4. Scans taken between clicks are placed along the line, by time.
  5. **Stop walk** when done.
- The panel shows the scanner status. If Windows is blocking scans (Windows 11 24H2+), click **Open Location settings**. Turn on **Location services** and **Let desktop apps access your location**, then click **Scan again**.

### On iPhone/iPad, paired with the laptop (recommended)

1. **Settings → Pair with LOWS on Windows** (once). Scan the QR code shown on the laptop under **Export → Pair an iPhone / iPad**.
2. Carry both devices together. Each tap on the iPad asks the laptop for a fresh scan, so the RSSI is real and labeled `paired`.
3. Latency and throughput then run against the laptop over the LAN, which isolates the Wi-Fi hop.
4. Use **Export → Sync this project now** to send the survey back to the laptop, or to pull its work.

### On iPhone/iPad alone

- Each tap records latency (HTTP round-trip), throughput, DNS lookup time and IP details. Heatmaps for these metrics work. **Signal (dBm) heatmaps need paired or manual data** (Apple gives apps no RSSI).
- **Manual entry mode**: each tap opens a form for RSSI, SSID, BSSID and channel read from another tool (for example a Wi-Fi analyzer on a laptop or the AP's client table).

### Point tools

Tap a point to select it:

- **Move**: tap its new spot.
- **Re-measure**.
- **Manual values**: add or override values; these are kept separately and labeled `manual`.
- **Delete**.
- **APs heard** lists every BSS at that spot.

## 5. Heatmaps

| Metric | What it shows | Good → bad |
|---|---|---|
| Signal | Strongest AP RSSI (dBm) | −50 → −85; weaker = no color |
| 2nd AP | Second-strongest *different* AP. Roaming and redundancy. | Same scale |
| SNR | RSSI − noise floor. Only drawn where a noise value was recorded (Windows drivers rarely report noise), so it is often empty. | ≥ 25 dB → < 10 |
| APs | Number of APs above the overlap threshold | 2–3 ideal; 0 is bad, and so are too many |
| CCI | Other APs on the same channel as the strongest | 0 → 4+ |
| Util | Channel utilization from BSS Load | low → high |
| Rate | Link rate (connected) | high → low |
| Down / Up | Measured throughput | high → low |
| Latency / Jitter / Loss | Active test results | low → high |
| AP | Coverage of one selected AP | RSSI scale |

- **Max distance** (Settings, default 8 m): no color is drawn farther than this from a real measurement.
- **Clip to surveyed area**: no color outside the walked area plus a buffer (default 2 m).
- **Predicted** uses the AP inventory, transmit power and the walls you traced. It is labeled *predicted* everywhere.
- **Compare** shows the difference between two surveys (for example before/after moving an AP).
- **Export PNG** saves the plan plus the heatmap plus the legend.
- **Colorblind-safe palette**: Settings → Palette → viridis.

## 6. Issues & recommendations

LOWS analyzes each floor against your thresholds. It looks for:

- dead and weak zones, and points below the voice target
- 2.4 GHz-only spots and low redundancy
- sticky-client risk
- co-channel contention, non-standard 2.4 GHz channels and 40 MHz on 2.4 GHz
- too many SSIDs, open or legacy security, high utilization
- unknown BSSIDs advertising your SSIDs (possible rogue or neighbor misconfiguration)
- poor performance with good signal

Each finding explains *why* and *what to do*, and **Show on map** highlights the affected points.

## 7. Network information

**Network** stores, per site:

- Access points: model, MAC, serial, IP, mount, radios with channel/width/power, install state.
- SSIDs: security, band, VLAN, hidden, captive portal.
- VLANs.
- Subnets and DHCP: scope, gateway, DNS, lease.
- Controllers and platforms: UniFi, Meraki, Aruba, Cisco, Ruckus, Mist… with URL and version (never passwords).
- ISP circuits.
- Switches.
- Channel plan and RF settings.
- Free-form site notes and a notes log.

All of it appears in the report.

### Importing access points from your controller

**Network › Access points › Import CSV** adds or updates APs from a controller export. Choose the file, or paste the CSV text. The expected columns are:

```
Name,IP Address,Mode,Type,5GHz Channel,5GHz Power,5GHz Utilization,5GHz Noise,2.4GHz Channel,2.4GHz Power,2.4GHz Utilization,2.4GHz Noise
```

- Column order and spelling are flexible ("IP", "AP Name", "2.4 GHz channel" all work). 6 GHz columns and MAC / Serial columns are read too; anything else is ignored and listed.
- Units in cells are fine (`15 dBm`, `38%`). Channel notation sets the width: `36` = 20 MHz, `52+` or `144-` = 40 MHz, `36E` = 80 MHz, `36S` = 160 MHz.
- A **preview** shows how many APs are new and how many will be updated, plus any rows it could not read. Nothing is saved until you click **Import**.
- APs are matched **by name**. Re-importing a newer export updates channels, power, utilization and noise but keeps each AP's position on the plan, BSSIDs and notes. APs not in the file are left alone. New APs are added unplaced: open a floor in **APs** mode, pick the AP under *Not placed on a map*, click **Place on map** and tap its spot.
- APs go into the site selected at the top of the Network page.

Utilization and noise are the **controller's** numbers at the time of the export (labeled as such), not LOWS measurements. They drive the "AP inventory" findings in **Issues**: overlapping 2.4 GHz channels, 40 MHz on 2.4 GHz, high utilization, elevated noise, and 2.4 GHz power set too close to 5 GHz.

## 8. Export, backup and sync

- **PDF report** (choose metrics, raw appendix, network section, QR AP labels). On iOS it opens the share sheet; on Windows it opens a save dialog.
- **CSV**:
  - points (one row per point)
  - BSS observations (one row per BSS per point)
  - AP inventory
- **`.lows` project file**: the whole project, including plans. Use it for backup or to move between devices. Importing a project that already exists **merges** it (the newest edit of each item wins). **Import as copy** keeps both.
- **Back up all projects** (Projects screen) writes one file with every project.
- **LAN sync** (when paired): two-way, newest edit wins, deletions sync too. Plans and images are copied when missing.

## 9. Settings

- **Project:** name, organization and "prepared by" (report cover), units (ft/m).
- **Signal thresholds**, with Voice / Data / RTLS presets. They are validated: each must be stronger than the next, and all must fall within −110…−10 dBm.
- **Palette:** standard green→red, or colorblind-safe viridis.
- **Heatmap interpolation:** max distance, grid cell, IDW power, area buffer, overlap threshold, 2nd-AP target.
- **Active tests:** targets, sizes, ping count, timeout, and throughput on/off.
- **This device:** surveyor name, device name, appearance (system/light/dark).
- **Pairing** (iOS).

## 10. Troubleshooting

| Problem | Fix |
|---|---|
| Windows says scans are blocked by Location | Click **Open Location settings** (Survey panel), or go to Settings → Privacy & security → Location. Turn on *Location services* and *Let desktop apps access your location*. Click **Scan again**. |
| Windows: "No Wi-Fi adapter" / "Wi-Fi is turned off" | Enable the adapter or radio. Check that the *WLAN AutoConfig* service is running. |
| Values look rounded or approximate on Windows | LOWS fell back to `netsh` (percent → dBm). The warning on the point says why. The native API is preferred automatically when available. |
| iPad can't find the laptop | Same Wi-Fi network (not guest or isolated). Allow LOWS in Windows Firewall (private). On iOS: Settings → Privacy → Local Network → Expo Go **on**. Use **Test connection** on the pairing screen. |
| Expo Go can't load the app | Use `npx expo start --tunnel`, and check that you are on Expo Go **58**. |
| "Not paired (or pairing expired)" | Pair again. Codes change after each pairing. |
| Heatmap looks patchy | Walk denser (3–5 m spacing), or raise *Max distance* a little. Patches are honest: they mean "not measured". |
| No color at all | Set the scale; make sure the metric has data (e.g. Signal needs Windows, paired or manual data); check the filters. |
| Report PDF is large | Untick the raw appendix, or include fewer heatmaps. |
