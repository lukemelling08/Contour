/**
 * Offline place-name search over the index installed alongside the archive
 * (built by scripts/build-places-index.mjs from the same tiles). Loaded lazily on first use.
 */
import type { DataSource } from '../map/dataSource';

export type PlaceKind = 'city' | 'town' | 'village' | 'hamlet' | 'suburb' | 'island' | 'peak' | 'water' | 'park' | 'trail' | 'bothy';

export interface Place {
  name: string;
  kind: PlaceKind;
  lng: number;
  lat: number;
  /** elevation in metres, for peaks */
  ele?: number;
}

interface IndexFile {
  v: 1;
  kinds: PlaceKind[];
  /** [name, kindIndex, lng, lat, ele?] */
  items: [string, number, number, number, number?][];
}

const KIND_WEIGHT: Record<PlaceKind, number> = { city: 0, town: 1, park: 1, trail: 1, peak: 2, water: 3, village: 3, island: 3, bothy: 3, suburb: 4, hamlet: 5 };

export const KIND_LABEL: Record<PlaceKind, string> = {
  city: 'City', town: 'Town', village: 'Village', hamlet: 'Hamlet', suburb: 'Area',
  island: 'Island', peak: 'Summit', water: 'Water', park: 'National park', trail: 'Walking route', bothy: 'Bothy / hut',
};

export const KIND_ZOOM: Record<PlaceKind, number> = {
  city: 11, town: 12.5, village: 14, hamlet: 15, suburb: 14, island: 11, peak: 13.5, water: 12, park: 9, trail: 11, bothy: 14,
};

export const normalise = (s: string) =>
  s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const cache = new Map<string, Promise<PlaceIndex>>();

export class PlaceIndex {
  private constructor(private readonly places: Place[], private readonly keys: string[]) {}

  /** One parse per data source, shared by search and the "nearby" popup. */
  static load(data: DataSource): Promise<PlaceIndex> {
    let p = cache.get(data.key);
    if (!p) {
      p = PlaceIndex.read(data);
      p.catch(() => cache.delete(data.key));
      cache.set(data.key, p);
    }
    return p;
  }

  private static async read(data: DataSource): Promise<PlaceIndex> {
    const parsed = JSON.parse(await data.places()) as IndexFile;
    const places = parsed.items.map(([name, k, lng, lat, ele]) => ({ name, kind: parsed.kinds[k], lng, lat, ele }));
    return new PlaceIndex(places, places.map((p) => normalise(p.name)));
  }

  ofKind(kind: PlaceKind): Place[] {
    return this.places.filter((p) => p.kind === kind);
  }

  get size(): number {
    return this.places.length;
  }

  search(query: string, limit = 8): Place[] {
    const q = normalise(query);
    if (!q) return [];
    const hits: { p: Place; score: number }[] = [];
    for (let i = 0; i < this.keys.length; i++) {
      const key = this.keys[i];
      let score: number;
      if (key === q) score = 0;
      else if (key.startsWith(q)) score = 1;
      else if (key.includes(` ${q}`)) score = 2;
      else if (q.length >= 3 && key.includes(q)) score = 3;
      else continue;
      hits.push({ p: this.places[i], score });
    }
    hits.sort((a, b) =>
      a.score - b.score ||
      KIND_WEIGHT[a.p.kind] - KIND_WEIGHT[b.p.kind] ||
      (b.p.ele ?? 0) - (a.p.ele ?? 0) ||
      a.p.name.length - b.p.name.length,
    );
    // Drop near-duplicates (same name and kind within ~2 km), common for split OSM features.
    const out: Place[] = [];
    for (const { p } of hits) {
      if (out.some((o) => o.name === p.name && o.kind === p.kind && Math.abs(o.lat - p.lat) < 0.02 && Math.abs(o.lng - p.lng) < 0.03)) continue;
      out.push(p);
      if (out.length >= limit) break;
    }
    return out;
  }
}
