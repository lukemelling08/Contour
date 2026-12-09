/**
 * Offline route finding along footpaths, rights of way, tracks and streets.
 *
 * There is no routing server and no separate routing file. For each leg, the path lines
 * in a corridor round the two points are read straight from the map archives (on the device,
 * or the map server in online mode)
 * (zoom-14 tiles: outdoor "paths" plus the base map's "transportation"), joined into a
 * network (line ends and shared vertices within a couple of metres are the same junction;
 * tiles cut lines at their edges), and A* finds the best way, preferring paths to roads.
 */
import type { DataSource, LayerArchives } from '../map/dataSource';
import { metres, type LngLat } from './geo';
import { readLines } from './mvt';

export interface Leg {
  line: LngLat[];
  /** false: no path joins the two points, so the leg is a straight line */
  snapped: boolean;
}

interface Graph {
  xy: number[]; // node i: x = xy[2i], y = xy[2i+1], in metres on a local flat projection
  adj: { to: number; w: number }[][];
}

/** Base-map ways a walker can use, and how much less pleasant they are than a footpath. */
const ROAD_COST: Record<string, number> = { path: 1, track: 1, pedestrian: 1, service: 1.2, minor: 1.2, tertiary: 1.4, secondary: 1.8, primary: 2.5, trunk: 3 };

const JOIN = 2.5; // metres: vertices this close are the same junction
const CELL = JOIN;
const Z = 14;
/** Legs longer than this are not routed (split them with a stop in between). */
export const MAX_LEG = 60_000;

interface WayLine {
  coords: LngLat[];
  cost: number;
}

/** Reads and caches the walkable lines of zoom-14 tiles from the installed archives. */
export class RouteTiles {
  private readonly outdoor: LayerArchives | null;
  private readonly base: LayerArchives | null;
  private readonly cache = new Map<string, Promise<WayLine[]>>();

  constructor(data: DataSource) {
    this.outdoor = data.outdoor;
    this.base = data.base;
  }

  lines(x: number, y: number): Promise<WayLine[]> {
    const key = `${x}/${y}`;
    let p = this.cache.get(key);
    if (!p) {
      p = this.read(x, y).catch(() => []);
      this.cache.set(key, p);
      if (this.cache.size > 1500) this.cache.delete(this.cache.keys().next().value!);
    }
    return p;
  }

  private async read(x: number, y: number): Promise<WayLine[]> {
    const out: WayLine[] = [];
    const [o, b] = await Promise.all([this.outdoor?.tile(Z, x, y), this.base?.tile(Z, x, y)]);
    // Paths marked private still route, but only when nothing else does.
    if (o) for (const f of readLines(o, 'paths', Z, x, y)) for (const c of f.lines) out.push({ coords: c, cost: f.props.private ? 4 : 1 });
    if (b)
      for (const f of readLines(b, 'transportation', Z, x, y)) {
        const cost = ROAD_COST[f.props.class as string];
        if (!cost || f.props.subclass === 'platform' || f.props.access === 'no') continue;
        for (const c of f.lines) out.push({ coords: c, cost });
      }
    return out;
  }
}

const tileX = (lng: number) => Math.floor(((lng + 180) / 360) * 2 ** Z);
const tileY = (lat: number) => {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** Z);
};

/**
 * The nearest point on a path or street within `within` metres of `p`, or `p` itself if
 * there is none: chosen points are moved onto the path so the route goes through them.
 */
export async function snapToPath(tiles: RouteTiles, p: LngLat, within = 100): Promise<LngLat> {
  const kx = 111_320 * Math.cos((p[1] * Math.PI) / 180);
  const ky = 110_540;
  const xs = new Set([tileX(p[0] - within / kx), tileX(p[0] + within / kx)]);
  const ys = new Set([tileY(p[1] + within / ky), tileY(p[1] - within / ky)]);
  const lines: WayLine[] = [];
  for (const x of xs) for (const y of ys) lines.push(...(await tiles.lines(x, y)));
  let best: LngLat = p;
  let bestD = within;
  for (const { coords } of lines)
    for (let i = 1; i < coords.length; i++) {
      const [x1, y1] = [(coords[i - 1][0] - p[0]) * kx, (coords[i - 1][1] - p[1]) * ky];
      const [x2, y2] = [(coords[i][0] - p[0]) * kx, (coords[i][1] - p[1]) * ky];
      const dx = x2 - x1, dy = y2 - y1;
      const len2 = dx * dx + dy * dy;
      const t = len2 ? Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / len2)) : 0;
      const d = Math.hypot(x1 + t * dx, y1 + t * dy);
      if (d < bestD) {
        bestD = d;
        best = [p[0] + (x1 + t * dx) / kx, p[1] + (y1 + t * dy) / ky];
      }
    }
  return best;
}

/** The best walking way from `from` to `to`, or a straight line when there is none. */
export async function findLeg(tiles: RouteTiles, from: LngLat, to: LngLat): Promise<Leg> {
  const straight: Leg = { line: [from, to], snapped: false };
  const gap = metres(from, to);
  if (gap > MAX_LEG || gap < 1) return straight;
  // A corridor round the two points; widened once if nothing joins them.
  for (const padM of [Math.max(1500, gap * 0.35), Math.max(4000, gap * 0.9)]) {
    const leg = await routeIn(tiles, from, to, padM);
    if (leg) return leg;
  }
  return straight;
}

async function routeIn(tiles: RouteTiles, from: LngLat, to: LngLat, padM: number): Promise<Leg | null> {
  // Local flat projection around the two points: plenty accurate over tens of km.
  const lat0 = ((from[1] + to[1]) / 2) * (Math.PI / 180);
  const kx = 111_320 * Math.cos(lat0);
  const ky = 110_540;
  const lng0 = from[0];
  const latRef = from[1];
  const px = (p: LngLat) => [(p[0] - lng0) * kx, (p[1] - latRef) * ky] as const;
  const unpx = (x: number, y: number): LngLat => [x / kx + lng0, y / ky + latRef];

  const [ax, ay] = px(from);
  const [bx, by] = px(to);
  const gap = Math.hypot(bx - ax, by - ay);
  const minX = Math.min(ax, bx) - padM, maxX = Math.max(ax, bx) + padM;
  const minY = Math.min(ay, by) - padM, maxY = Math.max(ay, by) + padM;

  const [w, s0] = unpx(minX, minY);
  const [e, n0] = unpx(maxX, maxY);
  const x0 = tileX(w), x1 = tileX(e), y0 = tileY(n0), y1 = tileY(s0);
  const want: [number, number][] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) want.push([x, y]);
  if (want.length > 1600) return null;
  const lines = (await Promise.all(want.map(([x, y]) => tiles.lines(x, y)))).flat();

  // ---------------------------------------------------------------- build the graph
  const g: Graph = { xy: [], adj: [] };
  const grid = new Map<string, number[]>();
  const node = (x: number, y: number): number => {
    const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const n of grid.get(`${cx + i},${cy + j}`) ?? [])
          if (Math.hypot(g.xy[2 * n] - x, g.xy[2 * n + 1] - y) <= JOIN) return n;
    const id = g.adj.length;
    g.xy.push(x, y);
    g.adj.push([]);
    const k = `${cx},${cy}`;
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(id);
    return id;
  };
  const segs: [number, number][] = [];

  for (const { coords: line, cost } of lines) {
    let prev = -1;
    for (const c of line) {
      const [x, y] = px(c as LngLat);
      if (x < minX || x > maxX || y < minY || y > maxY) {
        prev = -1;
        continue;
      }
      const n = node(x, y);
      if (prev >= 0 && prev !== n) {
        const w = Math.hypot(g.xy[2 * n] - g.xy[2 * prev], g.xy[2 * n + 1] - g.xy[2 * prev + 1]) * cost;
        g.adj[prev].push({ to: n, w });
        g.adj[n].push({ to: prev, w });
        segs.push([prev, n]);
      }
      prev = n;
    }
  }
  if (!segs.length) return null;
  healJunctions(g, segs);

  // ---------------------------------------------------------------- join the ends to the paths
  // How far a chosen point may be from a path and still join it directly.
  const snapM = 150;
  const attach = (x: number, y: number, within = snapM): number | null => {
    let best: { s: [number, number]; t: number; d: number } | null = null;
    for (const s of segs) {
      const x1 = g.xy[2 * s[0]], y1 = g.xy[2 * s[0] + 1], x2 = g.xy[2 * s[1]], y2 = g.xy[2 * s[1] + 1];
      const dx = x2 - x1, dy = y2 - y1;
      const len2 = dx * dx + dy * dy;
      const t = len2 ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / len2)) : 0;
      const d = Math.hypot(x1 + t * dx - x, y1 + t * dy - y);
      if (d < within && (!best || d < best.d)) best = { s, t, d };
    }
    if (!best) return null;
    const [u, v] = best.s;
    const x1 = g.xy[2 * u], y1 = g.xy[2 * u + 1];
    const sx = x1 + best.t * (g.xy[2 * v] - x1), sy = y1 + best.t * (g.xy[2 * v + 1] - y1);
    const id = g.adj.length;
    g.xy.push(sx, sy);
    g.adj.push([]);
    for (const n of [u, v]) {
      const w = Math.hypot(g.xy[2 * n] - sx, g.xy[2 * n + 1] - sy);
      g.adj[id].push({ to: n, w });
      g.adj[n].push({ to: id, w });
    }
    return id;
  };
  // A point away from any path still uses the paths: a straight bit to the nearest one
  // (within 1 km), then along it.
  const reach = 1000;
  const sNear = attach(ax, ay);
  const s = sNear ?? attach(ax, ay, reach);
  const tNear = attach(bx, by);
  const t = tNear ?? attach(bx, by, reach);
  if (s == null || t == null) return null;

  // ---------------------------------------------------------------- A*
  const path = astar(g, s, t);
  if (!path) return null;
  const line = path.map((n) => unpx(g.xy[2 * n], g.xy[2 * n + 1]));
  // Start exactly at the previous stop (it is already on a path, or the leg walks to one).
  if (metres(line[0], from) > 1) line.unshift(from);
  if (metres(line[line.length - 1], to) > 1) line.push(to);
  // Not worth it if the paths make a huge detour compared with going straight.
  const via = path.reduce((d, n, i) => (i ? d + Math.hypot(g.xy[2 * n] - g.xy[2 * path[i - 1]], g.xy[2 * n + 1] - g.xy[2 * path[i - 1] + 1]) : 0), 0);
  if (gap > 50 && via > gap * 6) return { line: [from, to], snapped: false };
  return { line, snapped: true };
}

/**
 * Joins paths that meet without sharing a point. Map tiles are simplified, which can drop a
 * junction's vertex from one of the two lines, leaving the other line's end (or vertex)
 * sitting on a segment it no longer touches. Any node within 2 m of a segment it is not
 * part of is linked to that segment's ends.
 */
function healJunctions(g: Graph, segs: [number, number][]) {
  const NEAR = 2;
  const SIZE = 25;
  const grid = new Map<string, number[]>();
  segs.forEach(([u, v], i) => {
    const x1 = g.xy[2 * u], y1 = g.xy[2 * u + 1], x2 = g.xy[2 * v], y2 = g.xy[2 * v + 1];
    for (let cx = Math.floor((Math.min(x1, x2) - NEAR) / SIZE); cx <= Math.floor((Math.max(x1, x2) + NEAR) / SIZE); cx++)
      for (let cy = Math.floor((Math.min(y1, y2) - NEAR) / SIZE); cy <= Math.floor((Math.max(y1, y2) + NEAR) / SIZE); cy++) {
        const k = `${cx},${cy}`;
        (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
      }
  });
  const nodes = g.adj.length;
  for (let n = 0; n < nodes; n++) {
    const x = g.xy[2 * n], y = g.xy[2 * n + 1];
    for (const i of grid.get(`${Math.floor(x / SIZE)},${Math.floor(y / SIZE)}`) ?? []) {
      const [u, v] = segs[i];
      if (u === n || v === n) continue;
      const x1 = g.xy[2 * u], y1 = g.xy[2 * u + 1];
      const dx = g.xy[2 * v] - x1, dy = g.xy[2 * v + 1] - y1;
      const len2 = dx * dx + dy * dy;
      if (!len2) continue;
      const t = ((x - x1) * dx + (y - y1) * dy) / len2;
      if (t <= 0 || t >= 1 || Math.hypot(x1 + t * dx - x, y1 + t * dy - y) > NEAR) continue;
      for (const m of [u, v]) {
        if (g.adj[n].some((e) => e.to === m)) continue;
        const w = Math.hypot(g.xy[2 * m] - x, g.xy[2 * m + 1] - y);
        g.adj[n].push({ to: m, w });
        g.adj[m].push({ to: n, w });
      }
    }
  }
}

function astar(g: Graph, s: number, t: number): number[] | null {
  const tx = g.xy[2 * t], ty = g.xy[2 * t + 1];
  const h = (n: number) => Math.hypot(g.xy[2 * n] - tx, g.xy[2 * n + 1] - ty);
  const dist = new Float64Array(g.adj.length).fill(Infinity);
  const prev = new Int32Array(g.adj.length).fill(-1);
  dist[s] = 0;
  const heap = new Heap();
  heap.push(s, h(s));
  while (heap.size) {
    const u = heap.pop();
    if (u === t) break;
    for (const { to, w } of g.adj[u]) {
      const d = dist[u] + w;
      if (d < dist[to]) {
        dist[to] = d;
        prev[to] = u;
        heap.push(to, d + h(to));
      }
    }
  }
  if (!Number.isFinite(dist[t])) return null;
  const out: number[] = [];
  for (let n = t; n !== -1; n = prev[n]) out.push(n);
  return out.reverse();
}

/** Binary min-heap of node ids by priority (stale entries are allowed and harmless). */
class Heap {
  private ids: number[] = [];
  private ps: number[] = [];
  get size() {
    return this.ids.length;
  }
  push(id: number, p: number) {
    const { ids, ps } = this;
    let i = ids.length;
    ids.push(id);
    ps.push(p);
    while (i > 0) {
      const j = (i - 1) >> 1;
      if (ps[j] <= ps[i]) break;
      [ids[i], ids[j]] = [ids[j], ids[i]];
      [ps[i], ps[j]] = [ps[j], ps[i]];
      i = j;
    }
  }
  pop(): number {
    const { ids, ps } = this;
    const top = ids[0];
    const lastId = ids.pop()!;
    const lastP = ps.pop()!;
    if (ids.length) {
      ids[0] = lastId;
      ps[0] = lastP;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < ids.length && ps[l] < ps[m]) m = l;
        if (r < ids.length && ps[r] < ps[m]) m = r;
        if (m === i) break;
        [ids[i], ids[m]] = [ids[m], ids[i]];
        [ps[i], ps[m]] = [ps[m], ps[i]];
        i = m;
      }
    }
    return top;
  }
}
