// Copies the Expo web export (apps/mobile/dist-web) into ./web for packaging.
import { cpSync, existsSync, rmSync } from 'node:fs';
const src = '../mobile/dist-web';
if (!existsSync(src)) throw new Error('Run `npm run export:web -w @lows/mobile` first');
rmSync('web', { recursive: true, force: true });
cpSync(src, 'web', { recursive: true });
console.log('copied web export → web/');
