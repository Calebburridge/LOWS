import { toast } from '../../ui/components';
import { files } from '../../platform/files';
import type { ExportPngFn } from './exportPng.types';

function load(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const i = new window.Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error('image failed to load'));
    i.src = src;
  });
}

export const exportHeatmapPng: ExportPngFn = async (planUri, heatUri, w, h, opacity, name, points) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(await load(planUri), 0, 0, w, h);
  ctx.globalAlpha = opacity;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(await load(heatUri), 0, 0, w, h);
  ctx.globalAlpha = 1;
  const r = Math.max(3, Math.max(w, h) / 250);
  for (const p of points) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.lineWidth = r / 3;
    ctx.strokeStyle = '#0B1530';
    ctx.stroke();
  }
  const url = c.toDataURL('image/png');
  const res = await files.exportFile(name, 'image/png', { base64: url.slice(url.indexOf(',') + 1) });
  if (res) toast(`Saved ${name}`, 'success');
};

export function ExportPngHost() {
  return null;
}
