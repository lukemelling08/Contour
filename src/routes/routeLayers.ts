/**
 * Draws routes on the map: the route being planned (or a saved one being looked at), its
 * tapped points, and the track of a walk being recorded. One GeoJSON source, added on
 * first use.
 */
import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl';
import type { LngLat } from './geo';

export const ROUTE_COLOR = '#d9531e';
export const TRACK_COLOR = '#2a65a0';
const SRC = 'routes';

export interface RouteDrawing {
  /** legs of a planned or saved route; unsnapped (straight) legs are drawn dashed, and legs
   * still being worked out faintly */
  legs?: { line: LngLat[]; snapped: boolean; pending?: boolean }[];
  /** the stops can be dragged (planning) */
  editable?: boolean;
  waypoints?: LngLat[];
  /** recorded track, in pieces (split where the recording was paused) */
  track?: LngLat[][];
}

function ensure(map: MlMap): GeoJSONSource | null {
  if (!map.isStyleLoaded() && !map.getSource(SRC)) {
    // Style still loading: try again once it is.
    return null;
  }
  if (!map.getSource(SRC)) {
    map.addSource(SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    const lineOpts = { 'line-join': 'round', 'line-cap': 'round' } as const;
    map.addLayer({ id: 'route-casing', type: 'line', source: SRC, filter: ['==', ['geometry-type'], 'LineString'], layout: lineOpts, paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 5, 16, 9], 'line-opacity': 0.9 } });
    map.addLayer({
      id: 'route-line',
      type: 'line',
      source: SRC,
      filter: ['all', ['==', ['geometry-type'], 'LineString'], ['!=', ['get', 'straight'], true]],
      layout: lineOpts,
      paint: { 'line-color': ['case', ['==', ['get', 'kind'], 'track'], TRACK_COLOR, ROUTE_COLOR], 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 3, 16, 5.5] },
    });
    map.addLayer({
      id: 'route-line-straight',
      type: 'line',
      source: SRC,
      filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'straight'], true]],
      layout: { 'line-join': 'round' },
      paint: {
        'line-color': ROUTE_COLOR,
        'line-width': ['interpolate', ['linear'], ['zoom'], 8, 3, 16, 5.5],
        'line-dasharray': [1.2, 1.2],
        'line-opacity': ['case', ['get', 'pending'], 0.45, 1],
      },
    });
    // Wide invisible line: what a finger grabs to drag the route.
    map.addLayer({
      id: 'route-hit',
      type: 'line',
      source: SRC,
      filter: ['all', ['==', ['geometry-type'], 'LineString'], ['has', 'leg']],
      layout: lineOpts,
      paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 30 },
    });
    map.addLayer({
      id: 'route-points',
      type: 'circle',
      source: SRC,
      filter: ['==', ['geometry-type'], 'Point'],
      paint: {
        'circle-radius': ['case', ['get', 'end'], ['case', ['get', 'editable'], 9, 7], ['case', ['get', 'editable'], 7, 5]],
        'circle-color': ['case', ['==', ['get', 'role'], 'start'], '#2f7d32', ['==', ['get', 'role'], 'finish'], '#1f1a17', '#ffffff'],
        'circle-stroke-color': ['case', ['get', 'end'], '#ffffff', ROUTE_COLOR],
        'circle-stroke-width': 2.5,
      },
    });
  }
  return map.getSource(SRC) as GeoJSONSource;
}

const pending = new WeakMap<MlMap, RouteDrawing>();

export function drawRoutes(map: MlMap, d: RouteDrawing): void {
  const src = ensure(map);
  if (!src) {
    // Draw the latest request once the style has loaded.
    if (!pending.has(map))
      map.once('idle', () => {
        const latest = pending.get(map);
        if (latest) drawRoutes(map, latest);
      });
    pending.set(map, d);
    return;
  }
  pending.delete(map);
  const features: GeoJSON.Feature[] = [];
  (d.legs ?? []).forEach((leg, i) => {
    if (leg.line.length > 1)
      features.push({
        type: 'Feature',
        properties: { kind: 'route', straight: !leg.snapped, pending: !!leg.pending, ...(d.editable ? { leg: i } : {}) },
        geometry: { type: 'LineString', coordinates: leg.line },
      });
  });
  for (const piece of d.track ?? [])
    if (piece.length > 1) features.push({ type: 'Feature', properties: { kind: 'track' }, geometry: { type: 'LineString', coordinates: piece } });
  const wp = d.waypoints ?? [];
  wp.forEach((p, i) => {
    const role = i === 0 ? 'start' : i === wp.length - 1 ? 'finish' : 'via';
    features.push({ type: 'Feature', properties: { role, end: role !== 'via', i, editable: !!d.editable }, geometry: { type: 'Point', coordinates: p } });
  });
  src.setData({ type: 'FeatureCollection', features });
}
