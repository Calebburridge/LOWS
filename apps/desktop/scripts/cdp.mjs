// Minimal Chrome DevTools Protocol driver for smoke-testing the running app.
// Usage: node scripts/cdp.mjs eval "<js>"   |   node scripts/cdp.mjs shot out.png
import { writeFileSync } from 'node:fs';
const port = process.env.CDP_PORT ?? '9333';
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = list.find((t) => t.type === 'page' && t.url.startsWith('app://lows/') && !t.url.includes('pdfjs')) ?? list.find((t) => t.type === 'page');
if (!page) throw new Error('LOWS page not found');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) pending.get(d.id)(d);
});
const call = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const [cmd, arg] = process.argv.slice(2);
if (cmd === 'eval') {
  const r = await call('Runtime.evaluate', { expression: arg, awaitPromise: true, returnByValue: true });
  console.log(JSON.stringify(r.result?.result?.value ?? r.result, null, 1));
} else if (cmd === 'mdrag') {
  // mdrag x1,y1 x2,y2  -- drag with the middle mouse button
  const [x1, y1] = arg.split(',').map(Number);
  const [x2, y2] = process.argv[4].split(',').map(Number);
  await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'middle', buttons: 4, clickCount: 1 });
  for (let i = 1; i <= 10; i++) await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1 + ((x2 - x1) * i) / 10, y: y1 + ((y2 - y1) * i) / 10, button: 'middle', buttons: 4 });
  await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'middle', buttons: 0, clickCount: 1 });
  console.log('middle-dragged', arg, '->', process.argv[4]);
} else if (cmd === 'click' || cmd === 'clickLabel') {
  // click x,y  |  clickLabel "<aria-label or exact text>"
  let x, y;
  if (cmd === 'click') [x, y] = arg.split(',').map(Number);
  else {
    const r = await call('Runtime.evaluate', { returnByValue: true, expression: `(() => { const want = ${JSON.stringify(arg)}; const els = [...document.querySelectorAll('[aria-label],[role=button],div,span')]; const el = els.find(e => e.getAttribute('aria-label') === want) || els.find(e => e.textContent === want && e.children.length === 0); if (!el) return null; el.scrollIntoView({block:'center'}); const b = el.getBoundingClientRect(); return [b.x + b.width/2, b.y + b.height/2]; })()` });
    const v = r.result?.result?.value;
    if (!v) { console.log('not found:', arg); process.exit(2); }
    [x, y] = v;
  }
  for (const type of ['mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  console.log('clicked', Math.round(x), Math.round(y));
} else if (cmd === 'shotAt') {
  // shotAt <w>,<h>[,light] <out.png> — emulate a device size (e.g. iPad 1180,820) and capture
  const [w, h, scheme] = arg.split(',');
  await call('Emulation.setDeviceMetricsOverride', { width: Number(w), height: Number(h), deviceScaleFactor: 1, mobile: Number(w) < 900 });
  if (scheme) await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
  await new Promise((r) => setTimeout(r, 2500));
  const r = await call('Page.captureScreenshot', { format: 'png' });
  writeFileSync(process.argv[4], Buffer.from(r.result.data, 'base64'));
  console.log('saved', process.argv[4]);
} else if (cmd === 'type') {
  await call('Input.insertText', { text: arg });
  console.log('typed');
} else if (cmd === 'key') {
  for (const type of ['keyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type, key: arg, code: arg, windowsVirtualKeyCode: arg === 'Enter' ? 13 : 0 });
  console.log('key', arg);
} else if (cmd === 'shot') {
  const r = await call('Page.captureScreenshot', { format: 'png' });
  writeFileSync(arg, Buffer.from(r.result.data, 'base64'));
  console.log('saved', arg);
}
ws.close();
