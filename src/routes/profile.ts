import type { Terrain } from '../map/terrain';
import { lineLength, sampleAlong, type LngLat } from './geo';

/**
 * Ground heights along a line from the on-device terrain model, at up to `n` evenly spaced
 * points (at least every 10 m apart). Gaps (sea, missing tiles) are filled from their
 * neighbours; returns [] when there is no terrain at all.
 */
export async function heightsAlong(terrain: Terrain | null, line: LngLat[], n = 160): Promise<number[]> {
  if (!terrain || line.length < 2) return [];
  const step = Math.max(10, lineLength(line) / (n - 1));
  const pts = sampleAlong(line, step);
  const raw = await Promise.all(pts.map((p) => terrain.elevation(p.at[0], p.at[1])));
  const known = raw.findIndex((h) => h != null);
  if (known < 0) return [];
  let last = raw[known]!;
  return raw.map((h) => (h == null ? last : (last = h)));
}
