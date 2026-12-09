/**
 * "Nearby" popups: as the map is panned, the walker spot (bothy, hut, spring, viewpoint…)
 * closest to the middle of the screen gets a small label saying what it is and how far
 * away it is. They come from the map tiles (bothies from z8, most spots from z11); named
 * bothies in the search index fill in where the tiles have none.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Map as MlMap, Point as MlPoint } from 'maplibre-gl';
import type { Point } from 'geojson';
import type { DataSource } from './dataSource';
import type { Place } from '../search/placeIndex';

export interface NearbyItem {
  key: string;
  lng: number;
  lat: number;
  /** e.g. "Corrour Bothy", "Aira Force waterfall", "Spring" */
  what: string;
  /** e.g. "1.2 km away"; null when the user's position is unknown */
  distance: string | null;
}

const KIND: Record<string, string> = {
  bothy: 'Bothy',
  hut: 'Mountain hut',
  shelter: 'Shelter',
  campsite: 'Campsite',
  viewpoint: 'Viewpoint',
  waterfall: 'Waterfall',
  cave: 'Cave',
  trig: 'Trig pillar',
  spring: 'Spring',
  water: 'Drinking water',
};

/** Screen distance (px) from the centre within which a spot is picked up… */
const PICK = 70;
/** …and beyond which its popup goes again. */
const DROP = 140;

function what(name: string | undefined, kind: string): string {
  const k = KIND[kind] ?? 'Point of interest';
  if (!name) return k;
  const short = k.split(' ').pop()!.toLowerCase();
  return name.toLowerCase().includes(short) ? name : `${name} ${k.toLowerCase()}`;
}

function metres(a: { lng: number; lat: number }, b: { lng: number; lat: number }): number {
  const r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r;
  const dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

function away(m: number): string {
  if (m < 50) return 'here';
  if (m < 1000) return `${Math.round(m / 10) * 10} m away`;
  return `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km away`;
}

export function useNearby(map: MlMap | null, data: DataSource | null, position: { lng: number; lat: number } | null, suspended: boolean) {
  const [item, setItem] = useState<NearbyItem | null>(null);
  const itemRef = useRef(item);
  itemRef.current = item;
  const posRef = useRef(position);
  posRef.current = position;
  const suspendedRef = useRef(suspended);
  suspendedRef.current = suspended;
  /** A spot whose popup was closed (timed out or tapped) stays quiet until it leaves the middle. */
  const quiet = useRef<NearbyItem | null>(null);
  const bothies = useRef<Place[]>([]);

  useEffect(() => {
    if (!data) return;
    let live = true;
    void import('../search/placeIndex')
      .then((m) => m.PlaceIndex.load(data))
      .then((idx) => void (live && (bothies.current = idx.ofKind('bothy'))))
      .catch(() => {});
    return () => void (live = false);
  }, [data]);

  useEffect(() => {
    if (!map) return;
    let raf = 0;
    const check = () => {
      raf = 0;
      if (suspendedRef.current) return;
      const c = map.getContainer();
      const cx = c.clientWidth / 2;
      const cy = c.clientHeight / 2;
      const dist = (p: MlPoint) => Math.hypot(p.x - cx, p.y - cy);
      const zoom = map.getZoom();

      let best: { d: number; key: string; lng: number; lat: number; name?: string; kind: string } | null = null;
      if (map.getLayer('feature-hit')) {
        for (const f of map.queryRenderedFeatures([[cx - PICK, cy - PICK], [cx + PICK, cy + PICK]], { layers: ['feature-hit'] })) {
          const [lng, lat] = (f.geometry as Point).coordinates;
          const d = dist(map.project([lng, lat]));
          const kind = String(f.properties.kind);
          const name = f.properties.name == null ? undefined : String(f.properties.name);
          if (d <= PICK && (!best || d < best.d)) best = { d, key: `${kind}|${lng.toFixed(5)},${lat.toFixed(5)}`, lng, lat, name, kind };
        }
      }
      // Older map data only had features from z14: fall back to the search index's bothies.
      if (!best && zoom >= 10) {
        const b = map.getBounds();
        for (const p of bothies.current) {
          if (!b.contains([p.lng, p.lat])) continue;
          const d = dist(map.project([p.lng, p.lat]));
          if (d <= PICK && (!best || d < best.d)) best = { d, key: `bothy|${p.lng.toFixed(5)},${p.lat.toFixed(5)}`, lng: p.lng, lat: p.lat, name: p.name, kind: 'bothy' };
        }
      }

      const cur = itemRef.current;
      // Forget the "closed" spot once it has left the middle of the screen.
      const q = quiet.current;
      if (q && dist(map.project([q.lng, q.lat])) > DROP) quiet.current = null;
      if (best && best.key !== quiet.current?.key) {
        if (cur?.key !== best.key) {
          const pos = posRef.current;
          setItem({ key: best.key, lng: best.lng, lat: best.lat, what: what(best.name, best.kind), distance: pos ? away(metres(pos, best)) : null });
        }
        return;
      }
      if (cur && dist(map.project([cur.lng, cur.lat])) > DROP) setItem(null);
    };
    const onMove = () => void (raf ||= requestAnimationFrame(check));
    map.on('move', onMove);
    return () => {
      cancelAnimationFrame(raf);
      map.off('move', onMove);
    };
  }, [map]);

  const dismiss = useCallback(() => {
    quiet.current = itemRef.current;
    setItem(null);
  }, []);

  return { item, dismiss };
}
