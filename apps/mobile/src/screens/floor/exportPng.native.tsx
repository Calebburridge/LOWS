import React, { useEffect, useRef, useState } from 'react';
import { Image, View, StyleSheet } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { captureRef } from 'react-native-view-shot';
import { files } from '../../platform/files';
import { toast } from '../../ui/components';
import type { ExportPngFn } from './exportPng.types';

type Job = { planUri: string; heatUri: string; w: number; h: number; opacity: number; name: string; points: { x: number; y: number }[]; resolve: () => void; reject: (e: Error) => void };
let enqueue: ((j: Job) => void) | null = null;

/** Composites plan + heatmap off-screen and captures it with react-native-view-shot. */
export const exportHeatmapPng: ExportPngFn = (planUri, heatUri, w, h, opacity, name, points) =>
  new Promise((resolve, reject) => {
    if (!enqueue) return reject(new Error('Export host not mounted'));
    enqueue({ planUri, heatUri, w, h, opacity, name, points, resolve, reject });
  });

export function ExportPngHost() {
  const [job, setJob] = useState<Job | null>(null);
  const loaded = useRef(0);
  const ref = useRef<React.ComponentRef<typeof View>>(null);
  useEffect(() => {
    enqueue = (j) => {
      loaded.current = 0;
      setJob(j);
    };
    return () => {
      enqueue = null;
    };
  }, []);
  const onLoad = async () => {
    loaded.current++;
    if (loaded.current < 2 || !job) return;
    try {
      await new Promise((r) => setTimeout(r, 150));
      const base64 = await captureRef(ref, { format: 'png', result: 'base64' });
      await files.exportFile(job.name, 'image/png', { base64 });
      toast(`Exported ${job.name}`, 'success');
      job.resolve();
    } catch (e) {
      toast(`PNG export failed: ${(e as Error).message}`, 'error');
      job.reject(e as Error);
    } finally {
      setJob(null);
    }
  };
  if (!job) return null;
  const f = Math.min(1, 2048 / Math.max(job.w, job.h));
  const W = Math.round(job.w * f);
  const H = Math.round(job.h * f);
  return (
    <View style={{ position: 'absolute', left: -W - 100, top: 0 }} pointerEvents="none">
      <View ref={ref} collapsable={false} style={{ width: W, height: H, backgroundColor: '#fff' }}>
        <Image source={{ uri: job.planUri }} style={{ width: W, height: H }} onLoad={onLoad} />
        <Image source={{ uri: job.heatUri }} style={[StyleSheet.absoluteFill, { opacity: job.opacity }]} onLoad={onLoad} resizeMode="stretch" />
        <Svg style={StyleSheet.absoluteFill} viewBox={`0 0 ${job.w} ${job.h}`}>
          {job.points.map((p, i) => (
            <Circle key={i} cx={p.x} cy={p.y} r={Math.max(job.w, job.h) / 250} fill="#fff" stroke="#0B1530" strokeWidth={Math.max(job.w, job.h) / 900} />
          ))}
        </Svg>
      </View>
    </View>
  );
}
