/**
 * Runtime overlays drawn on top of the base map: the user's location (pulsing
 * "you are here" dot with a dashed accuracy ring) and the highlighted search result. Kept separate from the base style so
 * future route layers can follow the same pattern.
 */
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, Map as MlMap, Marker } from 'maplibre-gl';
import type { Feature, FeatureCollection, Point, Polygon } from 'geojson';
import HOTSPOTS from './hotspots.json';
import { FONT } from './style';

export interface Hotspot {
  name: string;
  kind: string;
  lat: number;
  lng: number;
  summary: string;
  text: string;
  image: string | null;
  imageCredit: string | null;
  page: string;
}

/** The hand-picked highlights (built by scripts/build-hotspots.mjs from Wikipedia). */
export const hotspots = HOTSPOTS as Hotspot[];

const LOCATION_SRC = 'user-location';
const HIGHLIGHT_SRC = 'search-highlight';
const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };

export function addOverlays(map: MlMap): void {
  map.addSource('hotspots', {
    type: 'geojson',
    data: {
      type: 'FeatureCollection',
      features: hotspots.map((h, i) => ({ type: 'Feature', id: i, properties: { i, name: h.name, kind: h.kind }, geometry: { type: 'Point', coordinates: [h.lng, h.lat] } })),
    },
  });
  // Highlights, at every zoom. Only shown with the eye on and a Wi-Fi connection (App).
  map.addLayer({
    id: 'hotspots',
    type: 'symbol',
    source: 'hotspots',
    layout: {
      visibility: 'none',
      'icon-image': ['concat', 'hotspot-', ['get', 'kind']],
      'icon-size': ['interpolate', ['linear'], ['zoom'], 4, 0.7, 8, 0.85, 12, 1],
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
      'text-field': ['step', ['zoom'], '', 7, ['get', 'name']],
      'text-font': FONT.display,
      'text-size': 12,
      'text-offset': [0, 1.5],
      'text-anchor': 'top',
      'text-optional': true,
    },
    paint: { 'text-color': '#3a2c1d', 'text-halo-color': '#f7f6f2', 'text-halo-width': 1.6 },
  });
  map.addSource(LOCATION_SRC, { type: 'geojson', data: empty });
  map.addSource(HIGHLIGHT_SRC, { type: 'geojson', data: empty });

  map.addLayer({
    id: 'highlight-ring',
    type: 'circle',
    source: HIGHLIGHT_SRC,
    paint: { 'circle-radius': 14, 'circle-color': '#b3302a', 'circle-opacity': 0.2 },
  });
  map.addLayer({
    id: 'highlight-dot',
    type: 'circle',
    source: HIGHLIGHT_SRC,
    paint: { 'circle-radius': 6, 'circle-color': '#b3302a', 'circle-stroke-color': '#f7f6f2', 'circle-stroke-width': 2 },
  });
  map.addLayer({
    id: 'location-accuracy',
    type: 'fill',
    source: LOCATION_SRC,
    filter: ['==', ['geometry-type'], 'Polygon'],
    paint: { 'fill-color': '#9b3b1f', 'fill-opacity': 0.08 },
  });
  map.addLayer({
    id: 'location-accuracy-edge',
    type: 'line',
    source: LOCATION_SRC,
    filter: ['==', ['geometry-type'], 'Polygon'],
    paint: { 'line-color': '#7a3b1e', 'line-width': 1.2, 'line-opacity': 0.6, 'line-dasharray': [3, 2] },
  });
}

/**
 * "You are here": a solid rust dot in a parchment ring with a slow pulse around it, the
 * familiar live-position look in the map's inks. It is a DOM marker so the pulse runs as a
 * CSS animation and never makes MapLibre repaint the map.
 */
const markers = new WeakMap<MlMap, Marker>();

function locationMarker(map: MlMap): Marker {
  const existing = markers.get(map);
  if (existing) return existing;
  {
    const el = document.createElement('div');
    el.className = 'you-are-here';
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', 'Your location');
    el.innerHTML = '<span class="you-are-here__pulse"></span><span class="you-are-here__dot"></span>';
    const m = new maplibregl.Marker({ element: el, anchor: 'center', pitchAlignment: 'map' });
    markers.set(map, m);
    return m;
  }
}

/** Approximates the accuracy radius as a 48-sided polygon (metres → degrees). */
function circlePolygon(lng: number, lat: number, radiusM: number): Feature<Polygon> {
  const pts: [number, number][] = [];
  const dLat = radiusM / 111_320;
  const dLng = radiusM / (111_320 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i <= 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    pts.push([lng + dLng * Math.cos(a), lat + dLat * Math.sin(a)]);
  }
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [pts] } };
}

export function setUserLocation(map: MlMap, pos: { lng: number; lat: number; accuracy: number; stale: boolean } | null): void {
  const src = map.getSource<GeoJSONSource>(LOCATION_SRC);
  if (!src) return;
  const marker = locationMarker(map);
  if (!pos) {
    src.setData(empty);
    marker.remove();
    return;
  }
  marker.setLngLat([pos.lng, pos.lat]).addTo(map);
  marker.getElement().classList.toggle('is-stale', pos.stale);
  const dot: Feature<Point> = { type: 'Feature', properties: { stale: pos.stale }, geometry: { type: 'Point', coordinates: [pos.lng, pos.lat] } };
  src.setData({ type: 'FeatureCollection', features: [circlePolygon(pos.lng, pos.lat, pos.accuracy), dot] });
}

export function setHighlight(map: MlMap, point: [number, number] | null): void {
  map.getSource<GeoJSONSource>(HIGHLIGHT_SRC)?.setData(
    point ? { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: point } } : empty,
  );
}
