import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { MAX_PLAN_PX, imageSize, base64ToBytes, planDownscale } from '@lows/core';
import { files } from './files';

export interface PlanImage {
  base64: string;
  mime: string;
  width: number;
  height: number;
  name?: string;
  downscale?: number;
}

async function normalize(uri: string, w: number, h: number, name?: string, forcePng = false): Promise<PlanImage> {
  const f = planDownscale(w, h, MAX_PLAN_PX);
  const ctx = ImageManipulator.manipulate(uri);
  if (f < 1) ctx.resize({ width: Math.round(w * f), height: Math.round(h * f) });
  const img = await ctx.renderAsync();
  const png = forcePng || (name ?? '').toLowerCase().endsWith('.png');
  const res = await img.saveAsync({ base64: true, compress: png ? 1 : 0.88, format: png ? SaveFormat.PNG : SaveFormat.JPEG });
  if (!res.base64) throw new Error('Could not read the image');
  return { base64: res.base64, mime: png ? 'image/png' : 'image/jpeg', width: res.width, height: res.height, name, downscale: f < 1 ? f : undefined };
}

/**
 * Import a floor plan from the photo library, camera or a file (PNG/JPG; PDF
 * on Windows). Very large images are downscaled to ≤ 4096 px to stay within
 * iPhone memory limits; the factor is recorded.
 */
export async function pickPlanImage(source: 'library' | 'camera' | 'file'): Promise<PlanImage | null> {
  if (source === 'library' || source === 'camera') {
    if (source === 'camera') {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) throw new Error('Camera permission denied. Enable it in Settings › Expo Go, or import from Photos/Files instead.');
    }
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1, allowsEditing: true, exif: false };
    const res = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    if (res.canceled || !res.assets?.[0]) return null;
    const a = res.assets[0];
    return normalize(a.uri, a.width, a.height, a.fileName ?? 'plan.jpg');
  }
  const doc = await files.pickDocument(['png', 'jpg', 'jpeg', 'pdf']);
  if (!doc) return null;
  const isPdf = doc.name.toLowerCase().endsWith('.pdf') || doc.mime === 'application/pdf';
  if (isPdf) {
    const r = await files.rasterizePdf(doc.base64);
    if (!r) {
      throw new Error(
        Platform.OS === 'web'
          ? 'Could not render this PDF. Export the page as PNG/JPG and import that.'
          : 'PDF floor plans can’t be rendered inside Expo Go. Open the PDF on your iPad (Files app), take a screenshot or export the page as an image, then import the image — or import the PDF on the Windows app and sync.',
      );
    }
    return normalize(`data:image/png;base64,${r.base64}`, r.width, r.height, doc.name.replace(/\.pdf$/i, '.png'), true);
  }
  const size = imageSize(base64ToBytes(doc.base64.slice(0, 400_000)));
  if (!size) throw new Error('That file is not a PNG or JPEG image.');
  const uri = doc.uri ?? `data:${size.mime};base64,${doc.base64}`;
  return normalize(uri, size.width, size.height, doc.name);
}

/** Crop to an integer pixel rectangle (plan pixel coordinates). */
export async function cropPlan(uri: string, mime: string, rect: { x: number; y: number; width: number; height: number }): Promise<PlanImage> {
  const ctx = ImageManipulator.manipulate(uri);
  ctx.crop({ originX: rect.x, originY: rect.y, width: rect.width, height: rect.height });
  const img = await ctx.renderAsync();
  const png = mime === 'image/png';
  const res = await img.saveAsync({ base64: true, compress: png ? 1 : 0.9, format: png ? SaveFormat.PNG : SaveFormat.JPEG });
  return { base64: res.base64!, mime, width: res.width, height: res.height };
}

export async function rotatePlan(uri: string, mime: string): Promise<PlanImage> {
  const ctx = ImageManipulator.manipulate(uri);
  ctx.rotate(90);
  const img = await ctx.renderAsync();
  const png = mime === 'image/png';
  const res = await img.saveAsync({ base64: true, compress: png ? 1 : 0.9, format: png ? SaveFormat.PNG : SaveFormat.JPEG });
  return { base64: res.base64!, mime, width: res.width, height: res.height };
}
