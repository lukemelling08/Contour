/**
 * Light map style for the OpenMapTiles vector schema produced by Planetiler.
 * Visual language: Google Maps on iPhone (soft land, clear blue water, yellow motorways,
 * white roads) with footpaths/bridleways given more weight because this is a hiking app.
 *
 * Every URL in the style points at the app's own origin or the local pmtiles:// archive.
 */
import type {
  DataDrivenPropertyValueSpecification,
  ExpressionSpecification,
  LayerSpecification,
  LineLayerSpecification,
  StyleSpecification,
} from 'maplibre-gl';
import {
  areaLayers,
  contourLayers,
  hillshadeLayers,
  outdoorLabelLayers,
  outdoorSources,
  pathLayers as outdoorPathLayers,
  protectedOutlineLayers,
  riverLayers,
  roadRowLayers,
  featureHitLayer,
} from './outdoorStyle';

export const SOURCE_ID = 'uk';

// Old-map palette on neutral paper (no yellow cast): sea-green water, sage woods, sepia ink.
const C = {
  land: '#f3f1ec',
  water: '#b3cbbf',
  waterLine: '#6f948f',
  waterLabel: '#3d6464',
  wood: '#cdd6bd',
  grass: '#e6e8db',
  park: '#dbe1cc',
  nationalPark: '#dfe3d0',
  nationalParkLine: '#7c8650',
  wetland: '#d5ddd2',
  sand: '#ebe5d6',
  rock: '#dcd8d0',
  residential: '#e7e3db',
  commercial: '#e8e2da',
  industrial: '#e2dfd9',
  hospital: '#ebe4dc',
  education: '#ebe6dc',
  cemetery: '#dadecd',
  boundary: '#8a6a50',
  text: '#3a2c1d',
  textMuted: '#6b5841',
  halo: '#f7f6f2',
  peak: '#5e4126',
  parkText: '#4c5a2b',
};

/** Font stacks built by scripts/build-assets.mjs (serif, with a sans fallback for other scripts). */
export const FONT = {
  serif: ['Contour Serif Regular'],
  italic: ['Contour Serif Italic'],
  display: ['Contour Display'],
};

const name: ExpressionSpecification = ['coalesce', ['get', 'name'], ['get', 'name:en']];

const lin = (stops: [number, number | string][]): ExpressionSpecification =>
  ['interpolate', ['linear'], ['zoom'], ...stops.flat()] as ExpressionSpecification;

const cls = (...classes: string[]): ExpressionSpecification =>
  classes.length === 1 ? ['==', ['get', 'class'], classes[0]] : ['match', ['get', 'class'], classes, true, false];

const notTunnel: ExpressionSpecification = ['!=', ['get', 'brunnel'], 'tunnel'];

// ------------------------------------------------------------------ labels
const textBase: { 'text-font': string[]; 'text-max-width': number; 'text-padding': number } = {
  'text-font': FONT.serif,
  'text-max-width': 8,
  'text-padding': 2,
};

const placeSize: DataDrivenPropertyValueSpecification<number> = [
  'interpolate', ['linear'], ['zoom'],
  10, ['match', ['get', 'class'], 'village', 10.5, 10],
  12, ['match', ['get', 'class'], 'village', 12.5, 'hamlet', 11, 10.5],
  16, ['match', ['get', 'class'], 'village', 15, 'hamlet', 13, 12],
];

function labelLayers(): LayerSpecification[] {
  return [
    {
      id: 'waterway-label',
      type: 'symbol',
      source: SOURCE_ID,
      'source-layer': 'waterway',
      minzoom: 12,
      filter: ['all', cls('river', 'canal', 'stream'), ['has', 'name']],
      layout: { ...textBase, 'text-font': FONT.italic, 'symbol-placement': 'line', 'text-field': name, 'text-size': lin([[12, 10.5], [16, 13]]) as unknown as number, 'text-letter-spacing': 0.05, 'symbol-spacing': 350 },
      paint: { 'text-color': C.waterLabel, 'text-halo-color': 'rgba(247,246,242,0.85)', 'text-halo-width': 1.2 },
    },
    {
      id: 'water-name-lake',
      type: 'symbol',
      source: SOURCE_ID,
      'source-layer': 'water_name',
      minzoom: 7,
      filter: ['all', ['!', cls('ocean', 'sea', 'bay', 'strait')], ['==', ['geometry-type'], 'Point']],
      layout: { ...textBase, 'text-font': FONT.italic, 'text-field': name, 'text-size': lin([[8, 11], [14, 14]]) as unknown as number },
      paint: { 'text-color': C.waterLabel, 'text-halo-color': 'rgba(247,246,242,0.8)', 'text-halo-width': 1.2 },
    },
    {
      id: 'water-name-lake-line',
      type: 'symbol',
      source: SOURCE_ID,
      'source-layer': 'water_name',
      minzoom: 7,
      filter: ['all', ['!', cls('ocean', 'sea', 'bay', 'strait')], ['==', ['geometry-type'], 'LineString']],
      layout: { ...textBase, 'text-font': FONT.italic, 'symbol-placement': 'line', 'text-field': name, 'text-size': lin([[8, 11], [14, 14]]) as unknown as number },
      paint: { 'text-color': C.waterLabel, 'text-halo-color': 'rgba(247,246,242,0.8)', 'text-halo-width': 1.2 },
    },
    {
      id: 'water-name-sea',
      type: 'symbol',
      source: SOURCE_ID,
      'source-layer': 'water_name',
      maxzoom: 12,
      filter: cls('ocean', 'sea', 'bay', 'strait'),
      layout: { ...textBase, 'text-font': FONT.italic, 'text-field': name, 'text-size': lin([[3, 10.5], [8, 13.5]]) as unknown as number, 'text-transform': 'uppercase', 'text-letter-spacing': 0.3, 'text-max-width': 6 },
      paint: { 'text-color': C.waterLabel, 'text-halo-color': 'rgba(179,203,191,0.6)', 'text-halo-width': 1 },
    },
    {
      id: 'national-park-label',
      type: 'symbol',
      source: SOURCE_ID,
      'source-layer': 'park',
      minzoom: 7,
      maxzoom: 13,
      filter: ['all', ['==', ['geometry-type'], 'Point'], cls('national_park')],
      layout: { ...textBase, 'text-font': FONT.display, 'text-field': name, 'text-size': lin([[7, 11], [11, 14]]) as unknown as number, 'text-max-width': 7 },
      paint: { 'text-color': C.parkText, 'text-halo-color': C.halo, 'text-halo-width': 1.5 },
    },
    {
      id: 'park-label',
      type: 'symbol',
      source: SOURCE_ID,
      'source-layer': 'park',
      minzoom: 13,
      filter: ['all', ['==', ['geometry-type'], 'Point'], ['has', 'name']],
      layout: { ...textBase, 'text-field': name, 'text-size': 11.5, 'symbol-sort-key': ['get', 'rank'] },
      paint: { 'text-color': C.parkText, 'text-halo-color': C.halo, 'text-halo-width': 1.4 },
    },
    {
      id: 'peak',
      type: 'symbol',
      source: SOURCE_ID,
      'source-layer': 'mountain_peak',
      minzoom: 8,
      filter: ['all', cls('peak', 'volcano'), ['has', 'name'], ['<=', ['get', 'rank'], ['step', ['zoom'], 1, 10, 3, 12, 8, 13, 999]]],
      layout: {
        ...textBase,
        'icon-image': 'peak',
        'text-font': FONT.italic,
        // Height on a second line from z11, only when the summit has one recorded.
        'text-field': ['step', ['zoom'], name, 11, ['case', ['has', 'ele'], ['format', name, {}, '\n', {}, ['concat', ['to-string', ['get', 'ele']], ' m'], { 'font-scale': 0.85 }], name]],
        'text-size': lin([[8, 10], [14, 11.5]]) as unknown as number,
        'text-anchor': 'top',
        'text-offset': [0, 0.6],
        'text-optional': true,
        'symbol-sort-key': ['get', 'rank'],
      },
      paint: { 'text-color': C.peak, 'text-halo-color': C.halo, 'text-halo-width': 1.4 },
    },
    {
      id: 'place-minor',
      type: 'symbol',
      source: SOURCE_ID,
      'source-layer': 'place',
      minzoom: 12,
      filter: cls('suburb', 'quarter', 'neighbourhood', 'isolated_dwelling', 'locality'),
      layout: { ...textBase, 'text-field': name, 'text-font': FONT.display, 'text-size': lin([[12, 11], [16, 13]]) as unknown as number, 'text-letter-spacing': 0.1, 'symbol-sort-key': ['get', 'rank'] },
      paint: { 'text-color': C.textMuted, 'text-halo-color': C.halo, 'text-halo-width': 1.5 },
    },
    {
      id: 'place-island',
      type: 'symbol',
      source: SOURCE_ID,
      'source-layer': 'place',
      minzoom: 8,
      filter: cls('island'),
      layout: { ...textBase, 'text-font': FONT.italic, 'text-field': name, 'text-size': lin([[8, 10.5], [12, 13]]) as unknown as number, 'symbol-sort-key': ['get', 'rank'] },
      paint: { 'text-color': C.textMuted, 'text-halo-color': C.halo, 'text-halo-width': 1.5 },
    },
    {
      id: 'place-settlement',
      type: 'symbol',
      source: SOURCE_ID,
      'source-layer': 'place',
      minzoom: 10,
      filter: [
        'all',
        // cities and towns are deliberately not labelled: plain map
        ['step', ['zoom'], cls('village'), 13, cls('village', 'hamlet')],
      ],
      layout: {
        ...textBase,
        'text-field': name,
        'text-font': ['match', ['get', 'class'], 'city', ['literal', FONT.serif], ['literal', FONT.serif]],
        'text-size': placeSize,
        'text-max-width': 7,
        'symbol-sort-key': ['+', ['match', ['get', 'class'], 'city', 0, 'town', 100, 'village', 200, 300], ['coalesce', ['get', 'rank'], 50]],
      },
      paint: { 'text-color': ['match', ['get', 'class'], 'hamlet', C.textMuted, C.text], 'text-halo-color': C.halo, 'text-halo-width': 1.6 },
    },
    {
      id: 'place-state',
      type: 'symbol',
      source: SOURCE_ID,
      'source-layer': 'place',
      minzoom: 4.5,
      maxzoom: 7.5,
      filter: cls('state', 'province'),
      layout: { ...textBase, 'text-font': FONT.display, 'text-field': name, 'text-size': lin([[4.5, 13], [7, 17]]) as unknown as number, 'text-letter-spacing': 0.35, 'text-max-width': 10 },
      paint: { 'text-color': '#7a5f45', 'text-halo-color': C.halo, 'text-halo-width': 1.5 },
    },
  ];
}

// ------------------------------------------------------------------ full style
export interface StyleOptions {
  /** tile URL templates (custom protocols) and top zoom of the base map and outdoor layer */
  tiles: { base: string; baseMaxZoom: number; outdoor: string | null; outdoorMaxZoom: number };
  /** terrain protocol URLs, when elevation data is installed */
  terrain: { demTiles: string; contourTiles: string } | null;
}

/** Base-map layers the outdoor archive replaces with richer versions. */
const REPLACED_BY_OUTDOOR = new Set(['national-park', 'national-park-outline', 'national-park-label']);

export function buildStyle(origin: string, opts: StyleOptions): StyleSpecification {
  const { tiles, terrain } = opts;
  const outdoor = !!tiles.outdoor;
  const insertAfter = (id: string, extra: LayerSpecification[]) => {
    const i = layers.findIndex((l) => l.id === id);
    layers.splice(i + 1, 0, ...extra);
  };
  let layers: LayerSpecification[] = [
    { id: 'background', type: 'background', paint: { 'background-color': C.land } },
    {
      id: 'landcover',
      type: 'fill',
      source: SOURCE_ID,
      'source-layer': 'landcover',
      filter: cls('wood', 'grass', 'wetland', 'sand', 'rock', 'ice'),
      paint: {
        'fill-color': ['match', ['get', 'class'], 'wood', C.wood, 'grass', C.grass, 'wetland', C.wetland, 'sand', C.sand, 'rock', C.rock, '#eee3c8'],
        'fill-opacity': lin([[5, 0.6], [10, 1]]) as unknown as number,
        'fill-antialias': false,
      },
    },
    {
      id: 'landuse',
      type: 'fill',
      source: SOURCE_ID,
      'source-layer': 'landuse',
      minzoom: 9,
      filter: cls('residential', 'suburb', 'neighbourhood', 'commercial', 'retail', 'industrial', 'hospital', 'school', 'university', 'college', 'cemetery', 'stadium', 'pitch', 'playground', 'military', 'quarry'),
      paint: {
        'fill-color': [
          'match', ['get', 'class'],
          ['residential', 'suburb', 'neighbourhood'], C.residential,
          ['commercial', 'retail'], C.commercial,
          ['industrial', 'quarry'], C.industrial,
          'hospital', C.hospital,
          ['school', 'university', 'college'], C.education,
          'cemetery', C.cemetery,
          ['stadium', 'pitch', 'playground'], C.grass,
          '#e6d6b4',
        ],
        'fill-opacity': lin([[9, 0.5], [12, 1]]) as unknown as number,
      },
    },
    {
      id: 'national-park',
      type: 'fill',
      source: SOURCE_ID,
      'source-layer': 'park',
      filter: ['all', ['==', ['geometry-type'], 'Polygon'], cls('national_park')],
      paint: { 'fill-color': C.nationalPark, 'fill-opacity': lin([[5, 0.55], [12, 0.35]]) as unknown as number },
    },
    {
      id: 'park',
      type: 'fill',
      source: SOURCE_ID,
      'source-layer': 'park',
      minzoom: 9,
      // OMT's park layer also holds protected areas (SSSIs, heritage sites…) which blanket
      // much of the UK; only real parks are filled.
      filter: ['all', ['==', ['geometry-type'], 'Polygon'], cls('park')],
      paint: { 'fill-color': C.park, 'fill-opacity': 0.8 },
    },
    {
      id: 'national-park-outline',
      type: 'line',
      source: SOURCE_ID,
      'source-layer': 'park',
      minzoom: 7,
      filter: ['all', ['==', ['geometry-type'], 'Polygon'], cls('national_park')],
      paint: { 'line-color': C.nationalParkLine, 'line-width': lin([[7, 0.6], [12, 1.6]]) as unknown as number, 'line-dasharray': [3, 2], 'line-opacity': 0.7 },
    },
    {
      id: 'water',
      type: 'fill',
      source: SOURCE_ID,
      'source-layer': 'water',
      filter: notTunnel,
      paint: { 'fill-color': C.water },
    },
    {
      // inked coastline and lake shores, with a soft engraved halo
      id: 'water-shore-halo',
      type: 'line',
      source: SOURCE_ID,
      'source-layer': 'water',
      minzoom: 5,
      filter: notTunnel,
      paint: { 'line-color': C.waterLine, 'line-width': lin([[5, 2], [12, 5]]) as unknown as number, 'line-blur': lin([[5, 2], [12, 4]]) as unknown as number, 'line-opacity': 0.25 },
    },
    {
      id: 'water-shore',
      type: 'line',
      source: SOURCE_ID,
      'source-layer': 'water',
      minzoom: 5,
      filter: notTunnel,
      paint: { 'line-color': C.waterLine, 'line-width': lin([[5, 0.4], [12, 0.9], [16, 1.3]]) as unknown as number, 'line-opacity': 0.8 },
    },
    {
      id: 'waterway',
      type: 'line',
      source: SOURCE_ID,
      'source-layer': 'waterway',
      filter: notTunnel,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': C.waterLine,
        'line-width': [
          'interpolate', ['exponential', 1.4], ['zoom'],
          8, ['match', ['get', 'class'], 'river', 1, 0.3],
          12, ['match', ['get', 'class'], 'river', 2.2, 'canal', 1.6, 0.8],
          16, ['match', ['get', 'class'], 'river', 6, 'canal', 4, 2],
          20, ['match', ['get', 'class'], 'river', 14, 'canal', 10, 4],
        ],
      },
    },
    {
      id: 'boundary-nation',
      type: 'line',
      source: SOURCE_ID,
      'source-layer': 'boundary',
      minzoom: 4,
      filter: ['all', ['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]],
      paint: { 'line-color': C.boundary, 'line-width': lin([[4, 0.7], [10, 1.5]]) as unknown as number, 'line-dasharray': [4, 1.5, 1, 1.5], 'line-opacity': 0.75 },
    },
    {
      id: 'boundary-country',
      type: 'line',
      source: SOURCE_ID,
      'source-layer': 'boundary',
      filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]],
      paint: { 'line-color': '#7a5a40', 'line-width': lin([[3, 0.8], [10, 2]]) as unknown as number, 'line-dasharray': [5, 1.5, 1, 1.5] },
    },
    ...labelLayers(),
  ];

  if (terrain) insertAfter('landuse', hillshadeLayers());
  if (outdoor) {
    layers = layers.filter((l) => !REPLACED_BY_OUTDOOR.has(l.id));
    insertAfter('park', areaLayers());
  }
  if (terrain) insertAfter('waterway', contourLayers());
  if (outdoor) {
    // Rivers come from the outdoor archive at every zoom (the base map only has them from
    // z9), drawn over the contours.
    const ww = layers.find((l) => l.id === 'waterway') as LineLayerSpecification;
    ww.filter = ['all', notTunnel, ['!=', ['get', 'class'], 'river']];
    insertAfter(terrain ? 'contour-major' : 'waterway', riverLayers());
    // No roads: the base archive has no transportation layers. Railways and ferries come
    // from the outdoor archive, then walking routes and paths on top.
    insertAfter('river', [...outdoorPathLayers(), featureHitLayer()]);
    insertAfter('boundary-country', [...roadRowLayers(), ...protectedOutlineLayers()]);
  }
  if (outdoor || terrain) {
    // Walker labels sit under peak and place names.
    const extra = outdoorLabelLayers(!!terrain).filter((l) => outdoor || l.id.startsWith('contour-'));
    insertAfter('park-label', extra);
  }

  return {
    version: 8,
    name: 'Contour Light',
    glyphs: `${origin}/map/fonts/{fontstack}/{range}.pbf`,
    sprite: `${origin}/map/sprites/sprite`,
    sources: {
      [SOURCE_ID]: {
        type: 'vector',
        tiles: [tiles.base],
        maxzoom: tiles.baseMaxZoom,
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · <a href="https://openmaptiles.org/">OpenMapTiles</a>',
      },
      ...outdoorSources(tiles.outdoor ? { tiles: tiles.outdoor, maxzoom: tiles.outdoorMaxZoom } : null, terrain),
    },
    layers,
  };
}
