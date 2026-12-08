// Bundles main + preload (including @lows/core TypeScript) with esbuild.
import { build } from 'esbuild';
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const common = { bundle: true, platform: 'node', target: 'node22', format: 'cjs', sourcemap: true, logLevel: 'info', external: ['electron', 'koffi'] };
await build({ ...common, entryPoints: ['src/main.ts'], outfile: 'dist/main.js' });
await build({ ...common, entryPoints: ['src/preload.ts'], outfile: 'dist/preload.js' });

// pdf.js for importing PDF floor plans (rendered in a hidden window)
const pdfRoot = dirname(require.resolve('pdfjs-dist/package.json'));
mkdirSync('pdfjs', { recursive: true });
for (const f of ['pdf.min.mjs', 'pdf.worker.min.mjs']) copyFileSync(join(pdfRoot, 'legacy', 'build', f), join('pdfjs', f));
