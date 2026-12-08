// Loaded by raster.html in a hidden window (CSP forbids inline scripts).
import * as pdfjs from './pdf.min.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = './pdf.worker.min.mjs';
// Renders page 1 of a PDF (base64) to a PNG, long side ≈ 3000 px (≤ 4096).
window.renderFirstPage = async (b64) => {
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const doc = await pdfjs.getDocument({ data: bytes, isEvalSupported: false }).promise;
    const page = await doc.getPage(1);
    const v1 = page.getViewport({ scale: 1 });
    const scale = Math.min(4096 / Math.max(v1.width, v1.height), 3000 / Math.max(v1.width, v1.height));
    const vp = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, canvas, viewport: vp }).promise;
    const url = canvas.toDataURL('image/png');
    return { base64: url.slice(url.indexOf(',') + 1), width: canvas.width, height: canvas.height };
  } catch (e) {
    return { error: 'Could not read this PDF: ' + (e && e.message ? e.message : e) };
  }
};
