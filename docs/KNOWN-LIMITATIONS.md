# Known limitations (v0.3.0)

These are honest limits, most of them set by the platform rather than by choice.

## Platform limits

1. **iPhone/iPad cannot measure Wi-Fi signal strength.**
   - iOS has no public API for RSSI, scan lists or BSSIDs, and Expo Go cannot add native modules.
   - On iOS alone, LOWS measures latency, throughput, DNS and IP details only.
   - Signal heatmaps on iOS need the **paired Windows laptop** or **manual entry**. (See RESEARCH §1.)
2. **No connected SSID/BSSID on iOS in Expo Go.** That needs an entitlement Expo Go doesn't have.
3. **No ICMP ping anywhere.** Expo Go and browsers can't send ICMP. Latency is HTTP round-trip time, or a TCP-connect probe to the gateway. Both are labeled as such and are slightly higher than ping.
4. **The gateway is a guess on iOS.** It's the `.1` of the local /24 and is labeled "(assumed)". On networks with a different gateway, or where the gateway blocks TCP probes, the gateway latency may be missing or high. The internet latency target is unaffected.
5. **Windows 11 24H2+ needs Location access** for Wi-Fi scan results. LOWS detects this and offers a one-click fix, but it can't grant the permission for you.
6. **The `netsh` fallback is approximate.** `netsh` reports signal in percent. Converted dBm values are approximate (±5 dB) and are labeled `netsh`. The native API is used whenever possible.
7. **Noise floor is rarely available.** Windows drivers usually don't report noise, so SNR heatmaps are often empty. LOWS never invents a noise value.
8. **Scan timing.** A fresh Windows scan takes about 3–4 s. Back-to-back scans are throttled by Windows, and some drivers return cached results (flagged `cached`). In continuous-walk mode, positions between clicks are interpolated by time.
9. **802.11 details depend on the driver.** Channel width, BSS Load (utilization and stations) and AP-name IEs come from what the AP advertises and what the driver passes on. Some APs don't send BSS Load, and only some vendors (e.g. Cisco/Aruba) put an AP name in beacons.

## Product limits in this version

10. **PDF floor plans only on Windows** (page 1). On iOS, export the page as PNG/JPG first.
11. **The plan crop is rectangular**, and it won't cut away existing points or APs (enlarge the selection or move them first). Images over 4096 px on the long side are downscaled on import.
12. **LAN sync needs both devices on the same reachable network.** Guest networks and client isolation block it; use `.lows` file export/import instead.
13. **LAN traffic is HTTP, not HTTPS**, with token authentication. It's fine on a trusted LAN, but don't pair over untrusted public Wi-Fi.
14. **Sync is last-writer-wins per record.** If two people edit the *same* AP record at the same time on different devices, the later edit wins whole; fields are not merged. Points, the bulk of the data, are never edited concurrently in practice.
15. **Predicted heatmaps are only as good as the walls and AP data** you enter. They use a simple log-distance model, not ray tracing, and are clearly labeled *predicted*.
16. **No multi-floor bleed analysis.** Each floor is analyzed on its own.
17. **The Windows installer is unsigned.** SmartScreen warns on first run: click *More info → Run anyway*. Verify the SHA-256 checksums published with the release.
18. **Windows Firewall** asks the first time the LAN service starts. Allow *private* networks, or the iPad can't pair.
19. **The Windows app is x64 only.** ARM64 Windows may run it under emulation; this hasn't been tested.
20. **Android isn't a target.** The code runs in Expo Go on Android and Android *can* read RSSI, but that isn't wired up or tested in v0.1.0.

## What was verified where

- **Tested here:**
  - Core logic: 57 unit tests.
  - Windows storage and LAN server: 10 tests.
  - The Windows app, run from source and as a packaged build on Windows 11 with an Intel AX201 adapter: real scans, a point measured end to end, crop, PDF rasterize, LAN pairing, scan and sync from a simulated phone client.
  - The UI in a browser at desktop, iPad and phone sizes.
  - iOS and web bundles built with `expo export`; `expo-doctor` 20/20.
- **Not tested on a physical iPhone or iPad in this session**, because none was available to the automated build. The iOS bundle is produced by the same Metro pipeline Expo Go uses, and uses only Expo Go 58 modules. See VERIFICATION.md for exactly what was and wasn't covered.
