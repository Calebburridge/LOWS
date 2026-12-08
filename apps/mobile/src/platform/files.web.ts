import type { FileApi } from './files.types';
import { desktop } from './desktop';

function download(name: string, href: string) {
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export const files: FileApi = {
  async exportFile(name, mime, data) {
    const d = desktop();
    const ext = name.split('.').pop() ?? '*';
    if (d) return d.files.save(name, data, [{ name: ext.toUpperCase(), extensions: [ext] }]);
    const href = data.base64 != null ? `data:${mime};base64,${data.base64}` : URL.createObjectURL(new Blob([data.text ?? ''], { type: mime }));
    download(name, href);
    return name;
  },
  async pickDocument(exts) {
    const d = desktop();
    if (d) {
      const r = await d.files.open(exts.length ? [{ name: exts.join('/').toUpperCase(), extensions: exts }] : undefined);
      return r ? { name: r.name, mime: r.mime, base64: r.base64 } : null;
    }
    return new Promise((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file';
      if (exts.length) input.accept = exts.map((e) => '.' + e).join(',');
      input.onchange = () => {
        const file = input.files?.[0];
        if (!file) return resolve(null);
        const reader = new FileReader();
        reader.onload = () => {
          const url = String(reader.result);
          resolve({ name: file.name, mime: file.type || 'application/octet-stream', base64: url.slice(url.indexOf(',') + 1) });
        };
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      };
      input.click();
    });
  },
  async exportPdf(html, name) {
    const d = desktop();
    if (d) return d.files.printToPdf(html, name);
    const w = window.open('', '_blank');
    if (!w) throw new Error('Pop-up blocked');
    w.document.write(html);
    w.document.close();
    w.focus();
    w.print();
    return name;
  },
  async rasterizePdf(base64) {
    const d = desktop();
    return d ? d.files.rasterizePdf(base64) : null;
  },
};
