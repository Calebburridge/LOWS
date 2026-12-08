import * as DocumentPicker from 'expo-document-picker';
import * as Sharing from 'expo-sharing';
import * as Print from 'expo-print';
import { File, Paths } from 'expo-file-system';
import { base64ToBytes } from '@lows/core';
import type { FileApi, PickedFile } from './files.types';

const UTI: Record<string, string> = {
  'application/pdf': 'com.adobe.pdf',
  'text/csv': 'public.comma-separated-values-text',
  'application/json': 'public.json',
  'image/png': 'public.png',
};

export const files: FileApi = {
  async exportFile(name, mime, data) {
    const f = new File(Paths.cache, name);
    if (f.exists) f.delete();
    f.create();
    if (data.base64 != null) f.write(base64ToBytes(data.base64));
    else f.write(data.text ?? '');
    if (!(await Sharing.isAvailableAsync())) return f.uri;
    await Sharing.shareAsync(f.uri, { mimeType: mime, UTI: UTI[mime], dialogTitle: name });
    return name;
  },
  async pickDocument(exts) {
    const res = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: false, type: '*/*' });
    if (res.canceled || !res.assets?.[0]) return null;
    const a = res.assets[0];
    const name = a.name ?? 'file';
    const ext = name.split('.').pop()?.toLowerCase() ?? '';
    if (exts.length && !exts.includes(ext)) throw new Error(`Please choose a ${exts.map((e) => '.' + e).join(' / ')} file (got “${name}”).`);
    const f = new File(a.uri);
    const picked: PickedFile = { name, mime: a.mimeType ?? 'application/octet-stream', base64: await f.base64(), uri: a.uri };
    return picked;
  },
  async exportPdf(html, name) {
    const { uri } = await Print.printToFileAsync({ html, width: 612, height: 792 });
    const dest = new File(Paths.cache, name);
    if (dest.exists) dest.delete();
    new File(uri).move(dest);
    await Sharing.shareAsync(dest.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: name });
    return name;
  },
  async rasterizePdf() {
    return null;
  },
};
