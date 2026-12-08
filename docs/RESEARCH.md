# Research notes

These notes record what we checked before designing LOWS. They cover what each platform can actually measure, what "good" Wi-Fi means, and how to draw honest heatmaps. Version numbers are as of December 2026.

## 1. What each platform can measure

### iPhone / iPad in Expo Go (SDK 58, Expo Go 58.0.8)

| Data | Available? | How / why not |
|---|---|---|
| RSSI (dBm) of the connected AP | **No** | There is no public iOS API. `NEHotspotNetwork.signalStrength` is only populated for apps with the *Hotspot Helper* entitlement, which Apple grants case by case to carrier and hotspot vendors. Expo Go can't carry it, and Expo Go can't load custom native modules either. |
| Scan list (nearby SSIDs/BSSIDs, channels) | **No** | Not exposed on iOS at all, by any public API. |
| Connected SSID/BSSID | No (in Expo Go) | `NEHotspotNetwork.fetchCurrent` needs the *Access Wi-Fi Information* entitlement plus location permission. Expo Go doesn't have the entitlement. |
| IP address, network type | Yes | `expo-network` and `@react-native-community/netinfo` (bundled in Expo Go). |
| Latency, throughput, DNS | Yes | Timed `fetch()`: HTTP round-trip time (labeled HTTP RTT, never "ping"), timed download and upload, and DNS-over-HTTPS lookups. |
| GPS | Yes | `expo-location`. Accuracy indoors is usually 5–30 m, so LOWS treats GPS as a helper (site detection, an accuracy circle) and never as the way points are placed. |
| Camera (photograph a plan, scan the pairing QR) | Yes | `expo-camera`, `expo-image-picker`. |
| Local storage | Yes | `expo-sqlite` (WAL journal) and `expo-file-system`. |
| LAN HTTP to another device | Yes | `fetch()`. iOS 14+ asks for **Local Network** permission the first time. |

**Conclusion.** On iOS, LOWS records what can be measured honestly and labels it. To get true RF data, the iPad pairs with a Windows laptop over the LAN. The laptop does the scan at the moment the user taps the iPad, and the sample is stored with source `paired`. Manual entry of readings from another tool is also supported, with source `manual`.

### Windows 10/11 desktop

| Data | API | Notes |
|---|---|---|
| Per-BSS RSSI (dBm), link quality, frequency, PHY type, IEs | `WlanGetNetworkBssList` (`WLAN_BSS_ENTRY`, 360 bytes on x64) | IEs are parsed for: SSID, DS channel, HT/VHT/HE operation (channel width), RSN AKMs (security), BSS Load (stations, channel utilization), RM/BSS-transition/FT (802.11k/v/r), Cisco AP-name IE. |
| Trigger a fresh scan | `WlanScan` | Asynchronous. Results arrive within about 2–4 s. LOWS waits about 3.5 s, or 2 s when scanning back-to-back. |
| Connection (SSID, BSSID, rates, auth, cipher) | `WlanQueryInterface(wlan_intf_opcode_current_connection)` | Gives `WLAN_CONNECTION_ATTRIBUTES` (604 bytes). |
| Connected RSSI | `WlanQueryInterface(wlan_intf_opcode_rssi = 0x10000102)` | Returns a LONG in dBm. |
| Fallback | `netsh wlan show interfaces` / `show networks mode=bssid` | Gives signal as a percentage only. LOWS converts it with the documented linear mapping (0 % = −100 dBm, 100 % = −50 dBm) and adds a warning that the values are approximate. |

**Windows 11 24H2 location gate.** Since 24H2, `WlanScan`, `WlanGetNetworkBssList` and the `netsh wlan show networks` command fail with `ERROR_ACCESS_DENIED` (or print a location-permission message) unless **Location services** and **Let desktop apps access your location** are on. LOWS detects both forms and shows a fix that links to `ms-settings:privacy-location`.

**How LOWS calls the API.** Electron's main process uses [koffi](https://koffi.dev) 3.x (FFI over N-API, prebuilt binaries, no compiler needed). Koffi 3 returns pointers as BigInt. Electron disables external ArrayBuffers, so `koffi.view()` can't be used to read native memory. Instead LOWS copies each returned block into a Node `Buffer` with `RtlMoveMemory` and decodes the struct fields at fixed offsets. This was tested on an Intel Wi-Fi 6 AX201 under Windows 11: 53–64 BSSes per scan, a fresh scan in about 3.6 s, and IE-derived security, width, utilization and 11k/v/r flags all correct.

## 2. What "good Wi-Fi" means (default thresholds)

The default thresholds follow widely published enterprise design guidance from Cisco, Aruba/HPE and Ekahau, plus common practice for VoWLAN:

| Grade | RSSI | Typical use |
|---|---|---|
| Excellent | ≥ −50 dBm | Highest MCS / data rates |
| Good | −51 … −60 | Reliable data and video |
| Fair | −61 … −67 | **−67 dBm is the common minimum for voice / real-time** |
| Poor | −68 … −75 | Basic data; retries and roaming problems likely |
| Bad | −76 … −85 | Unreliable |
| (no color) | < −85 or no data | No usable signal |

Other design targets used in the analysis:

- **SNR:** at least 25 dB for voice and real-time use, and at least 20 dB for data.
- **Secondary coverage:** a second AP at −67 dBm or better wherever you need seamless roaming (voice, RTLS).
- **Co-channel / AP count:** APs above the *overlap threshold* (default −82 dBm) count as "heard". More than two or three APs on the same channel suggests co-channel contention.
- **2.4 GHz:** use only channels 1, 6 and 11 (North America) at 20 MHz width. 40 MHz on 2.4 GHz is flagged.
- **SSIDs:** more than 4 SSIDs per radio wastes airtime on beacons, so it is flagged. Open SSIDs and WEP/TKIP/WPA1 are flagged too.
- **Channel utilization (BSS Load IE):** 60 % or higher is flagged as a capacity warning.

Users can change every threshold. Settings has presets for Voice (−67), Data (−72) and Location/RTLS (−65).

## 3. Heatmap interpolation

Survey tools differ a lot in how far they "paint" color away from a measurement. Over-extrapolation is the classic way heatmaps lie. LOWS uses these rules:

- **Bounded modified Shepard IDW.** Franke–Little weights `((R−d)/(R·d))^p` are used over the k nearest samples (default k = 10, p = 2) inside a **maximum distance R (default 8 m)**. Beyond R from any sample there is **no color**.
- **Survey-area clipping.** Color is also clipped to the convex hull of the measured points plus a buffer (default 2 m), so the map never shows colored corners nobody walked. Edges fade out over the last 20 % of R, so the boundary is visible and not a hard cliff.
- **No-signal handling.** Weaker than the "bad" threshold, or nothing heard, is drawn transparent (no color), as the spec requires.
- Duplicate samples at the same spot are merged. A spatial hash keeps the k-nearest search fast: the sample floor (165 points) computes in about 0.2 s and 1,000 points in about 0.5 s on a laptop CPU (Node 24). Grids are capped at 240 cells per side.
- **Rendering.** The grid is sampled bilinearly to plan pixels and encoded as PNG by a pure-TypeScript encoder (fixed-Huffman deflate). That means no canvas and no native modules, and it works identically in Expo Go, the browser and Node.
- **Predicted heatmaps.** These use a log-distance path-loss model (indoor exponent 3.0 / 3.2 / 3.3 for 2.4 / 5 / 6 GHz) plus wall attenuation per crossing, from common planning tables. At 2.4 / 5 GHz the losses are: drywall 3 / 4 dB, wood 4 / 6, glass 2 / 4, brick 8 / 12, concrete 12 / 18, metal 20 / 26, elevator 25 / 30. They are always labeled *predicted* and never mixed with measured data.

## 4. Sync design

LAN-only, no cloud. Each record carries `updatedAt` and `updatedBy`, and the merge is **last-writer-wins per record**. Ties break on the device id and deletions use tombstones, which makes sync idempotent and order-independent (tested). Plans and images are stored as blobs addressed by id and copied when one side lacks them. The same merge runs when you import a `.lows` file that already exists on the device.

## 5. Sources consulted

- Apple Developer documentation: NEHotspotNetwork, NEHotspotHelper, Access Wi-Fi Information entitlement, Local Network privacy (iOS 14+).
- Expo SDK 58 documentation: the list of modules bundled in Expo Go, expo-sqlite, expo-file-system (new `File`/`Paths` API), expo-camera `CameraView`, expo-image-manipulator `manipulate()`.
- Microsoft Learn: Native Wifi API (`wlanapi.h`), `WLAN_BSS_ENTRY`, `WLAN_CONNECTION_ATTRIBUTES`, `WLAN_INTF_OPCODE`. Also the Windows 11 24H2 changes to Wi-Fi API access and location consent.
- IEEE 802.11-2020 element definitions (RSN, BSS Load, HT/VHT/HE Operation, RM Enabled Capabilities, Extended Capabilities, Mobility Domain).
- Cisco *Enterprise Mobility Design Guide* and *Voice over WLAN Design Guide* (−67 dBm, SNR 25 dB, 20 % cell overlap). Aruba/HPE VRD RF design. Ekahau design-requirement presets.
- Shepard (1968) and Franke & Little (1982) on inverse-distance weighting.
