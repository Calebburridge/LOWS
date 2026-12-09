import React, { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Animated, Image, PanResponder, Platform, StyleSheet, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, G, Line, Rect, Text as SvgText, Polyline } from 'react-native-svg';
import { fitTransform, zoomAt, screenToImage, type Pt, type ViewTransform } from '@lows/core';
import { IconButton } from './components';
import { useTheme } from './theme';

export interface Marker {
  id: string;
  x: number;
  y: number;
  color: string;
  label?: string;
  selected?: boolean;
  highlight?: boolean;
  /** hollow marker (e.g. point without RF data) */
  hollow?: boolean;
}

export interface ApMarker {
  id: string;
  x: number;
  y: number;
  name: string;
  planned?: boolean;
  selected?: boolean;
}

export interface LineOverlay {
  a: Pt;
  b: Pt;
  color: string;
  width?: number;
  dashed?: boolean;
  label?: string;
}

export interface MapViewProps {
  planUri: string | null;
  planWidth: number;
  planHeight: number;
  heatmapUri?: string | null;
  heatmapOpacity?: number;
  markers?: Marker[];
  aps?: ApMarker[];
  lines?: LineOverlay[];
  path?: Pt[];
  /** GPS dot in plan px with accuracy radius in px */
  gps?: { x: number; y: number; radiusPx: number; good: boolean } | null;
  pins?: { x: number; y: number; color: string; label?: string }[];
  onTap?: (p: Pt) => void;
  onLongPress?: (p: Pt) => void;
  onMarkerPress?: (id: string) => void;
  onApPress?: (id: string) => void;
  /** a bump value: when it changes the view re-fits */
  fitKey?: string;
  /** Center the view on this plan point whenever `key` changes (zooming in if needed). */
  focus?: { x: number; y: number; key: string } | null;
  children?: ReactNode;
  accessibilityLabel?: string;
}

const MIN_SCALE_FACTOR = 0.5; // relative to fit
const MAX_SCALE = 8;
/** paint stroke under fill so outlined labels stay legible (web + iOS); not in react-native-svg typings */
const PAINT_STROKE = { paintOrder: 'stroke' } as object;

/**
 * Pan/pinch/wheel-zoomable floor plan with heatmap overlay and vector markers.
 * Uses RN's own PanResponder + Animated so it behaves identically in Expo Go
 * (iOS) and in the Windows app (react-native-web). Marker sizes are
 * re-computed when a gesture ends so they stay a constant size on screen.
 */
export function MapView(props: MapViewProps) {
  const t = useTheme();
  const { planWidth: W, planHeight: H } = props;
  const container = useRef<React.ComponentRef<typeof View>>(null);
  const size = useRef({ w: 0, h: 0 });
  const origin = useRef({ x: 0, y: 0 });
  const view = useRef<ViewTransform>({ tx: 0, ty: 0, scale: 1 });
  const fitScale = useRef(1);
  const anim = useRef({ tx: new Animated.Value(0), ty: new Animated.Value(0), s: new Animated.Value(1) }).current;
  const [zoom, setZoom] = useState(1);
  const propsRef = useRef(props);
  propsRef.current = props;

  /** true once the user pans/zooms; until then the plan re-fits on resize/rotation */
  const userMoved = useRef(false);
  const apply = useCallback(
    (v: ViewTransform, commit = false) => {
      view.current = v;
      anim.tx.setValue(v.tx);
      anim.ty.setValue(v.ty);
      anim.s.setValue(v.scale);
      if (commit) setZoom(v.scale);
    },
    [anim],
  );

  const fit = useCallback(() => {
    const { w, h } = size.current;
    if (!w || !h || !W || !H) return;
    const v = fitTransform(W, H, w, h, 12);
    fitScale.current = v.scale;
    userMoved.current = false;
    apply(v, true);
  }, [W, H, apply]);

  useEffect(() => {
    fit();
  }, [fit, props.fitKey]);

  const measureOrigin = () => {
    container.current?.measureInWindow((x, y) => {
      origin.current = { x, y };
    });
  };

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    const prev = size.current;
    if (prev.w === width && prev.h === height) return measureOrigin();
    size.current = { w: width, h: height };
    measureOrigin();
    if (prev.w === 0 || !userMoved.current) fit();
    else {
      // keep what the user was looking at centered (e.g. iPad rotation, side panel)
      const v = view.current;
      apply({ ...v, tx: v.tx + (width - prev.w) / 2, ty: v.ty + (height - prev.h) / 2 }, true);
      fitScale.current = fitTransform(W, H, width, height, 12).scale;
    }
  };

  const clampScale = (s: number) => Math.min(MAX_SCALE, Math.max(fitScale.current * MIN_SCALE_FACTOR, s));

  // --- gestures
  const g = useRef({ t0: 0, moved: false, startView: view.current, pinch: null as null | { d0: number; img: Pt; s0: number }, start: { x: 0, y: 0 }, maxTouches: 0, longTimer: null as ReturnType<typeof setTimeout> | null, longFired: false });

  const local = (e: GestureResponderEvent): Pt => ({ x: e.nativeEvent.pageX - origin.current.x, y: e.nativeEvent.pageY - origin.current.y });

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (e) => {
          measureOrigin();
          const s = g.current;
          s.t0 = Date.now();
          s.moved = false;
          s.longFired = false;
          s.startView = view.current;
          s.pinch = null;
          s.start = local(e);
          s.maxTouches = e.nativeEvent.touches?.length || 1;
          if (s.longTimer) clearTimeout(s.longTimer);
          const at = s.start;
          s.longTimer = setTimeout(() => {
            if (!s.moved && s.maxTouches === 1 && propsRef.current.onLongPress) {
              s.longFired = true;
              propsRef.current.onLongPress(screenToImage(at, view.current));
            }
          }, 550);
        },
        onPanResponderMove: (e, gs) => {
          const s = g.current;
          const touches = e.nativeEvent.touches ?? [];
          s.maxTouches = Math.max(s.maxTouches, touches.length);
          if (touches.length >= 2) {
            const a = { x: touches[0]!.pageX - origin.current.x, y: touches[0]!.pageY - origin.current.y };
            const b = { x: touches[1]!.pageX - origin.current.x, y: touches[1]!.pageY - origin.current.y };
            const d = Math.hypot(a.x - b.x, a.y - b.y);
            const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
            if (!s.pinch) s.pinch = { d0: Math.max(d, 1), img: screenToImage(mid, view.current), s0: view.current.scale };
            const scale = clampScale((s.pinch.s0 * d) / s.pinch.d0);
            s.moved = true;
            userMoved.current = true;
            apply({ scale, tx: mid.x - s.pinch.img.x * scale, ty: mid.y - s.pinch.img.y * scale });
            return;
          }
          if (s.pinch) {
            // went from two fingers to one: re-baseline
            s.pinch = null;
            s.startView = view.current;
            s.start = local(e);
            return;
          }
          const p = local(e);
          const dx = p.x - s.start.x;
          const dy = p.y - s.start.y;
          if (!s.moved && Math.hypot(gs.dx, gs.dy) < 6) return;
          s.moved = true;
          userMoved.current = true;
          apply({ ...s.startView, tx: s.startView.tx + dx, ty: s.startView.ty + dy });
        },
        onPanResponderRelease: (e) => {
          const s = g.current;
          if (s.longTimer) clearTimeout(s.longTimer);
          if (!s.moved && !s.longFired && s.maxTouches === 1 && Date.now() - s.t0 < 550) {
            const p = screenToImage(local(e), view.current);
            const pr = propsRef.current;
            // hit-test markers first (finger-sized target)
            const tol = 22 / view.current.scale;
            if (pr.onApPress && pr.aps) {
              const hit = nearest(pr.aps, p, tol);
              if (hit) return pr.onApPress(hit.id);
            }
            if (pr.onMarkerPress && pr.markers) {
              const hit = nearest(pr.markers, p, tol);
              if (hit) return pr.onMarkerPress(hit.id);
            }
            pr.onTap?.(p);
          }
          setZoom(view.current.scale);
        },
        onPanResponderTerminate: () => {
          if (g.current.longTimer) clearTimeout(g.current.longTimer);
          setZoom(view.current.scale);
        },
      }),
    [apply],
  );

  // Mouse wheel / trackpad zoom on Windows & web
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const el = container.current as unknown as HTMLElement | null;
    if (!el || !el.addEventListener) return;
    let commitTimer: ReturnType<typeof setTimeout> | null = null;
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const rect = el.getBoundingClientRect();
      const focal = { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
      const factor = Math.exp(-ev.deltaY * (ev.ctrlKey ? 0.01 : 0.0018));
      userMoved.current = true;
      apply(zoomAt(view.current, focal, factor, fitScale.current * MIN_SCALE_FACTOR, MAX_SCALE));
      if (commitTimer) clearTimeout(commitTimer);
      commitTimer = setTimeout(() => setZoom(view.current.scale), 120);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [apply]);

  // Middle mouse button drag pans on Windows & web. react-native-web's responder
  // only reacts to the primary button, so this never conflicts with taps or the
  // left-button drag.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const el = container.current as unknown as HTMLElement | null;
    if (!el || !el.addEventListener) return;
    let drag: { x: number; y: number; v: ViewTransform } | null = null;
    const onMove = (ev: MouseEvent) => {
      if (!drag) return;
      if ((ev.buttons & 4) === 0) return end();
      ev.preventDefault();
      userMoved.current = true;
      apply({ ...drag.v, tx: drag.v.tx + ev.clientX - drag.x, ty: drag.v.ty + ev.clientY - drag.y });
    };
    const end = () => {
      if (!drag) return;
      drag = null;
      el.style.cursor = '';
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      setZoom(view.current.scale);
    };
    const onUp = (ev: MouseEvent) => {
      if (ev.button === 1) end();
    };
    const onDown = (ev: MouseEvent) => {
      if (ev.button !== 1) return;
      ev.preventDefault(); // no auto-scroll cursor
      drag = { x: ev.clientX, y: ev.clientY, v: view.current };
      el.style.cursor = 'grabbing';
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    };
    const noAux = (ev: MouseEvent) => {
      if (ev.button === 1) ev.preventDefault();
    };
    el.addEventListener('mousedown', onDown);
    el.addEventListener('auxclick', noAux);
    return () => {
      end();
      el.removeEventListener('mousedown', onDown);
      el.removeEventListener('auxclick', noAux);
    };
  }, [apply]);

  // Center on a requested point (e.g. an AP picked from a search)
  const focusKey = props.focus?.key;
  useEffect(() => {
    const f = propsRef.current.focus;
    const { w, h } = size.current;
    if (!f || !w || !h) return;
    const scale = Math.min(MAX_SCALE, Math.max(view.current.scale, fitScale.current * 2));
    userMoved.current = true;
    apply({ scale, tx: w / 2 - f.x * scale, ty: h / 2 - f.y * scale }, true);
  }, [focusKey, apply]);

  const zoomBy = (f: number) => {
    const { w, h } = size.current;
    userMoved.current = true;
    apply(zoomAt(view.current, { x: w / 2, y: h / 2 }, f, fitScale.current * MIN_SCALE_FACTOR, MAX_SCALE), true);
  };

  // marker geometry in plan px so they render at a constant on-screen size
  const k = 1 / Math.max(zoom, 1e-6);
  const r = 7 * k;
  const sw = 1.8 * k;
  const fs = 12 * k;

  return (
    <View
      ref={container}
      onLayout={onLayout}
      style={{ flex: 1, overflow: 'hidden', backgroundColor: t.mapBg }}
      accessible
      accessibilityLabel={props.accessibilityLabel ?? 'Floor plan map. Drag (or middle-click drag) to pan, pinch or scroll to zoom, tap to place.'}
      {...responder.panHandlers}
    >
      <Animated.View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: W,
          height: H,
          transformOrigin: 'top left',
          transform: [{ translateX: anim.tx }, { translateY: anim.ty }, { scale: anim.s }],
        }}
      >
        <View style={{ width: W, height: H, backgroundColor: '#fff' }}>
          {props.planUri ? <Image source={{ uri: props.planUri }} style={{ width: W, height: H }} resizeMode="stretch" accessibilityIgnoresInvertColors /> : null}
        </View>
        {props.heatmapUri ? <Image source={{ uri: props.heatmapUri }} style={[StyleSheet.absoluteFill, { opacity: props.heatmapOpacity ?? 0.65 }]} resizeMode="stretch" /> : null}
        <Svg style={StyleSheet.absoluteFill} width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
          {props.lines?.map((l, i) => (
            <G key={`l${i}`}>
              <Line x1={l.a.x} y1={l.a.y} x2={l.b.x} y2={l.b.y} stroke={l.color} strokeWidth={(l.width ?? 3) * k} strokeDasharray={l.dashed ? `${8 * k},${6 * k}` : undefined} strokeLinecap="round" />
              {l.label ? (
                <SvgText x={(l.a.x + l.b.x) / 2} y={(l.a.y + l.b.y) / 2 - 8 * k} fontSize={fs * 1.1} fontWeight="bold" fill={l.color} stroke="#fff" strokeWidth={3 * k} {...PAINT_STROKE} textAnchor="middle">
                  {l.label}
                </SvgText>
              ) : null}
            </G>
          ))}
          {props.path && props.path.length > 1 ? <Polyline points={props.path.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke="#2CC7E4" strokeWidth={3 * k} strokeDasharray={`${6 * k},${4 * k}`} /> : null}
          {props.gps ? (
            <G>
              <Circle cx={props.gps.x} cy={props.gps.y} r={props.gps.radiusPx} fill={props.gps.good ? 'rgba(10,132,255,0.15)' : 'rgba(255,149,0,0.12)'} stroke={props.gps.good ? '#0A84FF' : '#FF9500'} strokeWidth={1.5 * k} />
              <Circle cx={props.gps.x} cy={props.gps.y} r={7 * k} fill="#0A84FF" stroke="#fff" strokeWidth={2.5 * k} />
            </G>
          ) : null}
          {props.markers?.map((m) => (
            <G key={m.id}>
              {m.highlight ? <Circle cx={m.x} cy={m.y} r={r * 2.2} fill="none" stroke="#E5484D" strokeWidth={sw * 1.6} /> : null}
              {m.selected ? <Circle cx={m.x} cy={m.y} r={r * 1.9} fill="none" stroke="#2CC7E4" strokeWidth={sw * 2} /> : null}
              <Circle cx={m.x} cy={m.y} r={r} fill={m.hollow ? '#ffffff' : m.color} stroke={m.hollow ? m.color : '#0B1530'} strokeWidth={m.hollow ? sw * 1.6 : sw} />
              {m.label ? (
                <SvgText x={m.x} y={m.y - r * 1.6} fontSize={fs} fill="#0B1530" stroke="#fff" strokeWidth={2.5 * k} {...PAINT_STROKE} textAnchor="middle">
                  {m.label}
                </SvgText>
              ) : null}
            </G>
          ))}
          {props.aps?.map((a) => (
            <G key={a.id}>
              {a.selected ? <Circle cx={a.x} cy={a.y} r={20 * k} fill="none" stroke="#2CC7E4" strokeWidth={2.5 * k} /> : null}
              <Rect x={a.x - 10 * k} y={a.y - 10 * k} width={20 * k} height={20 * k} rx={5 * k} fill={a.planned ? '#ffffff' : '#0B1530'} stroke="#18C3E0" strokeWidth={2.5 * k} strokeDasharray={a.planned ? `${4 * k},${3 * k}` : undefined} />
              <Circle cx={a.x} cy={a.y} r={3.5 * k} fill={a.planned ? '#18C3E0' : '#7BE38A'} />
              <SvgText x={a.x} y={a.y - 15 * k} fontSize={fs} fontWeight="bold" fill="#0B1530" stroke="#fff" strokeWidth={3 * k} {...PAINT_STROKE} textAnchor="middle">
                {a.name}
              </SvgText>
            </G>
          ))}
          {props.pins?.map((p, i) => (
            <G key={`p${i}`}>
              <Circle cx={p.x} cy={p.y} r={9 * k} fill={p.color} stroke="#fff" strokeWidth={2.5 * k} />
              {p.label ? (
                <SvgText x={p.x} y={p.y + 4 * k} fontSize={fs} fontWeight="bold" fill="#fff" textAnchor="middle">
                  {p.label}
                </SvgText>
              ) : null}
            </G>
          ))}
        </Svg>
      </Animated.View>
      {props.children}
      <View style={{ position: 'absolute', right: 8, bottom: 8, backgroundColor: t.surface, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: t.border }}>
        <IconButton icon="plus" label="Zoom in" onPress={() => zoomBy(1.5)} />
        <IconButton icon="minus" label="Zoom out" onPress={() => zoomBy(1 / 1.5)} />
        <IconButton icon="fit-to-screen-outline" label="Fit plan to screen" onPress={fit} />
      </View>
    </View>
  );
}

function nearest<T extends { x: number; y: number }>(items: T[], p: Pt, tol: number): T | undefined {
  let best: T | undefined;
  let bd = tol;
  for (const it of items) {
    const d = Math.hypot(it.x - p.x, it.y - p.y);
    if (d <= bd) {
      bd = d;
      best = it;
    }
  }
  return best;
}
