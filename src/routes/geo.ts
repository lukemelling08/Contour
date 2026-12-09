/** Small geometry and formatting helpers for routes. Coordinates are [lng, lat]. */
export type LngLat = [number, number];

const R = 6_371_000;
const RAD = Math.PI / 180;

/** Great-circle distance in metres. */
export function metres(a: LngLat, b: LngLat): number {
  const dLat = (b[1] - a[1]) * RAD;
  const dLng = (b[0] - a[0]) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function lineLength(line: LngLat[]): number {
  let d = 0;
  for (let i = 1; i < line.length; i++) d += metres(line[i - 1], line[i]);
  return d;
}

/** Points every `step` metres along a line (always including both ends), with the distance of each. */
export function sampleAlong(line: LngLat[], step: number): { at: LngLat; d: number }[] {
  if (line.length === 0) return [];
  const out = [{ at: line[0], d: 0 }];
  let total = 0;
  let next = step;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const seg = metres(a, b);
    while (seg > 0 && next <= total + seg) {
      const t = (next - total) / seg;
      out.push({ at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], d: next });
      next += step;
    }
    total += seg;
  }
  const last = line[line.length - 1];
  if (out[out.length - 1].d < total - 1) out.push({ at: last, d: total });
  return out;
}

/**
 * Total climb in metres. Small ups and downs (under `noise` metres, mostly terrain-model
 * jitter or GPS noise) are ignored, so a flat walk does not add up to a mountain.
 */
export function ascent(heights: (number | null)[], noise = 3): number {
  let climb = 0;
  let base: number | null = null;
  for (const h of heights) {
    if (h == null) continue;
    if (base == null) base = h;
    else if (h - base >= noise) {
      climb += h - base;
      base = h;
    } else if (h < base) base = h;
  }
  return Math.round(climb);
}

/** Naismith's rule: 5 km/h, plus 10 minutes for every 100 m of climb. Returns minutes. */
export function walkMinutes(distance: number, climb: number): number {
  return Math.round((distance / 5000) * 60 + (climb / 100) * 10);
}

export function formatDistance(m: number): string {
  if (m < 1000) return `${Math.round(m / 10) * 10} m`;
  return `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`;
}

export function formatMinutes(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function formatClock(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}

export function bounds(line: LngLat[]): [LngLat, LngLat] {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const [x, y] of line) {
    if (x < w) w = x;
    if (x > e) e = x;
    if (y < s) s = y;
    if (y > n) n = y;
  }
  return [[w, s], [e, n]];
}
