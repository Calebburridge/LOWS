import { useSyncExternalStore } from 'react';
import type { Id, MetricId } from '@lows/core';

export type ProjectView = 'overview' | 'floor' | 'network' | 'issues' | 'export' | 'settings' | 'locations';
export type FloorMode = 'survey' | 'heatmap' | 'aps' | 'scale' | 'georef' | 'walls' | 'plan';

export interface NavState {
  screen: 'projects' | 'project' | 'pair';
  view: ProjectView;
  siteId: Id | null;
  floorId: Id | null;
  surveyId: Id | null;
  mode: FloorMode;
  metric: MetricId;
  selectedPointId: Id | null;
  selectedApId: Id | null;
  /** point ids to highlight (from an issue) */
  highlight: Id[];
}

let state: NavState = {
  screen: 'projects',
  view: 'overview',
  siteId: null,
  floorId: null,
  surveyId: null,
  mode: 'survey',
  metric: 'rssi',
  selectedPointId: null,
  selectedApId: null,
  highlight: [],
};
const listeners = new Set<() => void>();

export function nav(patch: Partial<NavState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function getNav() {
  return state;
}

export function useNav<T>(sel: (s: NavState) => T): T {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => sel(state),
    () => sel(state),
  );
}
