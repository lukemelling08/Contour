/**
 * Saved routes (planned and recorded), kept on the device in localStorage. Nothing is sent
 * anywhere. Lines are stored rounded to ~1 m (5 decimal places) to keep them small.
 */
import { useSyncExternalStore } from 'react';
import type { LngLat } from './geo';

export interface SavedRoute {
  id: string;
  name: string;
  kind: 'planned' | 'recorded';
  created: number;
  line: LngLat[];
  /** recorded walks: indexes in `line` where the walk resumed after a pause (not joined up) */
  gaps?: number[];
  /** the points tapped when planning (so a planned route can be shown with its stops) */
  waypoints?: LngLat[];
  distance: number;
  ascent: number;
  /** recorded walks: moving time in ms */
  duration?: number;
  /** heights along the route, evenly spaced over its length (for the height profile) */
  profile?: number[];
}

const KEY = 'contour:routes';
const listeners = new Set<() => void>();
let cache: SavedRoute[] | null = null;

function read(): SavedRoute[] {
  if (cache) return cache;
  try {
    cache = JSON.parse(localStorage.getItem(KEY) ?? '[]') as SavedRoute[];
  } catch {
    cache = [];
  }
  return cache;
}

function write(routes: SavedRoute[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(routes));
  } catch {
    return false; // storage full
  }
  cache = routes;
  listeners.forEach((l) => l());
  return true;
}

/** A saved route's line split at its pauses. */
export const pieces = (r: Pick<SavedRoute, 'line' | 'gaps'>): LngLat[][] => {
  const cuts = [0, ...(r.gaps ?? []), r.line.length];
  return cuts.slice(1).map((end, i) => r.line.slice(cuts[i], end)).filter((p) => p.length > 1);
};

const round = (line: LngLat[]): LngLat[] => line.map(([x, y]) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5]);

export const routes = {
  list: read,
  get: (id: string) => read().find((r) => r.id === id) ?? null,
  /** Returns the saved route, or null when the device storage is full. */
  add(r: Omit<SavedRoute, 'id' | 'created'>): SavedRoute | null {
    const saved: SavedRoute = { ...r, line: round(r.line), waypoints: r.waypoints && round(r.waypoints), id: crypto.randomUUID(), created: Date.now() };
    return write([saved, ...read()]) ? saved : null;
  },
  rename: (id: string, name: string) => write(read().map((r) => (r.id === id ? { ...r, name } : r))),
  /** Replaces a route's content (after editing it), keeping its id, name and date. */
  update(id: string, r: Partial<Omit<SavedRoute, 'id' | 'created'>>): boolean {
    return write(read().map((x) => (x.id === id ? { ...x, ...r, line: r.line ? round(r.line) : x.line, waypoints: r.waypoints ? round(r.waypoints) : x.waypoints } : x)));
  },
  remove: (id: string) => write(read().filter((r) => r.id !== id)),
  subscribe(l: () => void) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
};

window.addEventListener('storage', (e) => {
  if (e.key === KEY) {
    cache = null;
    listeners.forEach((l) => l());
  }
});

export function useSavedRoutes(): SavedRoute[] {
  return useSyncExternalStore(routes.subscribe, routes.list);
}

/** "Route 1", "Route 2"… / "Walk 1", "Walk 2"…: one more than the highest number used so far. */
export function defaultName(kind: SavedRoute['kind']): string {
  const word = kind === 'recorded' ? 'Walk' : 'Route';
  const re = new RegExp(`^${word} (\\d+)$`);
  const used = read()
    .filter((r) => r.kind === kind)
    .map((r) => Number(re.exec(r.name)?.[1] ?? 0));
  return `${word} ${Math.max(0, ...used) + 1}`;
}
