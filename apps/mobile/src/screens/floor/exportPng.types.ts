export type ExportPngFn = (planUri: string, heatUri: string, w: number, h: number, opacity: number, name: string, points: { x: number; y: number }[]) => Promise<void>;
