import type { Pt } from './model';

export interface Waypoint extends Pt {
  t: number;
}

export interface TimedSample<T> {
  t: number;
  data: T;
}

/**
 * Continuous ("walk a path") survey: the surveyor clicks a waypoint each time
 * they reach a landmark while walking at a steady pace; scans taken between two
 * waypoints are placed proportionally by time along the segment. Samples before
 * the first or after the last waypoint are returned in `unplaced`.
 */
export function placeAlongPath<T>(waypoints: Waypoint[], samples: TimedSample<T>[]): { placed: (TimedSample<T> & Pt)[]; unplaced: TimedSample<T>[] } {
  const wps = [...waypoints].sort((a, b) => a.t - b.t);
  const placed: (TimedSample<T> & Pt)[] = [];
  const unplaced: TimedSample<T>[] = [];
  for (const s of samples) {
    if (wps.length < 2 || s.t < wps[0]!.t || s.t > wps[wps.length - 1]!.t) {
      unplaced.push(s);
      continue;
    }
    let i = 1;
    while (i < wps.length - 1 && wps[i]!.t < s.t) i++;
    const a = wps[i - 1]!;
    const b = wps[i]!;
    const span = b.t - a.t;
    const f = span <= 0 ? 0 : (s.t - a.t) / span;
    placed.push({ ...s, x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
  }
  return { placed, unplaced };
}

/** Recommended spacing between survey points for a given AP-density goal (meters). */
export function recommendedSpacingM(goal: 'coverage' | 'voice' | 'capacity'): number {
  return goal === 'coverage' ? 6 : goal === 'voice' ? 4 : 3;
}
