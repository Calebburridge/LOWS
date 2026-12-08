/** LOWS visual identity: deep-space navy, orbit cyan, signal green. */
export const BRAND = {
  name: 'LOWS',
  longName: 'Low Orbiting Wireless Scanner',
  navy: '#0B1530',
  navy2: '#142247',
  cyan: '#18C3E0',
  green: '#7BE38A',
  amber: '#F5B94A',
  red: '#E5484D',
};

/**
 * Logo mark: a signal "satellite" (dot + Wi-Fi arcs) on a tilted orbit ring.
 * Pure SVG so it renders in the app (react-native-svg), reports and icons.
 */
export function logoSvg(size = 64, opts: { background?: boolean } = {}): string {
  const bg = opts.background ?? true;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64">
${bg ? `<rect width="64" height="64" rx="14" fill="${BRAND.navy}"/>` : ''}
<ellipse cx="32" cy="34" rx="25" ry="10" fill="none" stroke="${BRAND.cyan}" stroke-width="2.6" stroke-opacity="0.9" transform="rotate(-18 32 34)"/>
<path d="M20.5 30.5a16 16 0 0 1 23 0" fill="none" stroke="${BRAND.green}" stroke-width="3.2" stroke-linecap="round"/>
<path d="M24.8 35a10 10 0 0 1 14.4 0" fill="none" stroke="${BRAND.green}" stroke-width="3.2" stroke-linecap="round"/>
<circle cx="32" cy="40.5" r="3.4" fill="${BRAND.green}"/>
<circle cx="53.5" cy="26" r="3" fill="${BRAND.cyan}"/>
</svg>`;
}
