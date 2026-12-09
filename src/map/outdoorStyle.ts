/**
 * Walker layers drawn from the outdoor archive (scripts/outdoor/OutdoorProfile.java) and
 * the terrain archive. Rights-of-way colours follow the familiar UK walking-map convention:
 * footpaths red, bridleways green, byways purple, permissive paths orange.
 *
 * Rights-of-way status comes from OpenStreetMap tags (designation=*). It is not the legal
 * definitive map.
 */
import type { ExpressionSpecification, FilterSpecification, LayerSpecification, SourceSpecification } from 'maplibre-gl';

export const OUTDOOR = 'outdoor';
export const CONTOURS = 'contours';
export const DEM = 'dem';

// Inks in the old-map palette, still in the UK walking-map convention (footpaths red,
// bridleways green, byways purple, permissive orange) so the meaning carries over.
export const ROW_COLOR = {
  footpath: '#b3302a',
  bridleway: '#3b7a37',
  restricted_byway: '#7d3d8c',
  boat: '#5c2b76',
  core_path: '#9e2650',
  permissive: '#c2691c',
  path: '#7a5532',
  track: '#8c6a45',
} as const;

export const ACCESS_COLOR = { fill: '#9fb08a', line: '#7f8f68' } as const;
export const CONTOUR_COLOR = '#a47750';

const HALO = '#f7f6f2';
const RIVER = '#5d8a8f';
const italic = ['Contour Serif Italic'];
const display = ['Contour Display'];

const ramp = (stops: [number, number][], base = 1.3): ExpressionSpecification =>
  ['interpolate', ['exponential', base], ['zoom'], ...stops.flat()];
const lin = (stops: [number, number][]): ExpressionSpecification => ['interpolate', ['linear'], ['zoom'], ...stops.flat()];
const get = (k: string): ExpressionSpecification => ['get', k];
const is = (k: string, ...v: string[]): ExpressionSpecification => ['match', get(k), v, true, false];

const PATH_W: [number, number][] = [[11, 0.8], [13, 1.3], [15, 2.1], [17, 3.1], [19, 4.4]];

export function outdoorSources(outdoor: { tiles: string; maxzoom: number } | null, terrain: { demTiles: string; contourTiles: string } | null): Record<string, SourceSpecification> {
  const s: Record<string, SourceSpecification> = {};
  if (outdoor) {
    s[OUTDOOR] = {
      type: 'vector',
      tiles: [outdoor.tiles],
      maxzoom: outdoor.maxzoom,
      attribution: '© Natural England · © Natural Resources Wales (OGL) · contains OS data © Crown copyright · Rights of way from OpenStreetMap tags, not the councils’ legal definitive maps',
    };
  }
  if (terrain) {
    s[DEM] = {
      type: 'raster-dem',
      tiles: [terrain.demTiles],
      tileSize: 512,
      maxzoom: 11,
      encoding: 'terrarium',
      attribution: 'Elevation: Copernicus DEM GLO-30 © DLR, Airbus (ESA/EU)',
    };
    s[CONTOURS] = { type: 'vector', tiles: [terrain.contourTiles], minzoom: 10, maxzoom: 15 };
  }
  return s;
}

// ------------------------------------------------------------------ under the water layer
export function hillshadeLayers(): LayerSpecification[] {
  return [
    {
      id: 'hillshade',
      type: 'hillshade',
      source: DEM,
      maxzoom: 17,
      paint: {
        'hillshade-exaggeration': lin([[5, 0.55], [10, 0.42], [14, 0.3]]) as unknown as number,
        'hillshade-shadow-color': '#463e37',
        'hillshade-highlight-color': '#ffffff',
        'hillshade-accent-color': '#4f463e',
        'hillshade-illumination-anchor': 'viewport',
      },
    },
  ];
}

export function areaLayers(): LayerSpecification[] {
  return [
    {
      id: 'protected-np-fill',
      type: 'fill',
      source: OUTDOOR,
      'source-layer': 'protected',
      maxzoom: 13,
      filter: is('kind', 'national_park'),
      paint: { 'fill-color': '#bfc58a', 'fill-opacity': lin([[4, 0.5], [9, 0.32], [12, 0]]) as unknown as number },
    },
    {
      id: 'access-fill',
      type: 'fill',
      source: OUTDOOR,
      'source-layer': 'access',
      paint: {
        'fill-color': ['match', get('type'), 'common_land', '#93a58f', ACCESS_COLOR.fill],
        'fill-opacity': lin([[8, 0.1], [12, 0.15], [16, 0.12]]) as unknown as number,
        'fill-antialias': false,
      },
    },
    {
      id: 'access-line',
      type: 'line',
      source: OUTDOOR,
      'source-layer': 'access',
      minzoom: 11,
      paint: { 'line-color': ACCESS_COLOR.line, 'line-width': lin([[11, 0.6], [16, 1.6]]) as unknown as number, 'line-opacity': 0.55 },
    },
    {
      // Land not free to walk through: black hatching with an ink edge.
      id: 'restricted-hatch',
      type: 'fill',
      source: OUTDOOR,
      'source-layer': 'restricted',
      paint: { 'fill-pattern': 'hatch', 'fill-opacity': lin([[8, 0.45], [12, 0.6], [15, 0.5]]) as unknown as number },
    },
    {
      id: 'restricted-line',
      type: 'line',
      source: OUTDOOR,
      'source-layer': 'restricted',
      paint: { 'line-color': '#141010', 'line-width': lin([[8, 0.6], [14, 1.4]]) as unknown as number, 'line-opacity': 0.75 },
    },
  ];
}

// ------------------------------------------------------------------ rivers (every zoom)
export function riverLayers(): LayerSpecification[] {
  return [
    {
      id: 'river',
      type: 'line',
      source: OUTDOOR,
      'source-layer': 'rivers',
      filter: ['!', ['has', 'tunnel']],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        // darker ink when zoomed out so thin rivers still read on the parchment
        'line-color': ['interpolate', ['linear'], ['zoom'], 5, '#4b7b82', 11, RIVER],
        'line-width': ['interpolate', ['exponential', 1.4], ['zoom'], 3, 0.8, 6, 1, 8, 1.2, 12, 2.2, 16, 6, 20, 14],
      },
    },
  ];
}

// ------------------------------------------------------------------ railways and ferries
// ------------------------------------------------------------------ over water, under roads
export function contourLayers(): LayerSpecification[] {
  const above = ['>', get('ele'), 0] as ExpressionSpecification;
  return [
    {
      id: 'contour-minor',
      type: 'line',
      source: CONTOURS,
      'source-layer': 'contours',
      filter: ['all', above, ['==', get('level'), 0]],
      paint: { 'line-color': CONTOUR_COLOR, 'line-width': lin([[10, 0.5], [16, 1]]) as unknown as number, 'line-opacity': lin([[10, 0.45], [13, 0.65]]) as unknown as number },
    },
    {
      id: 'contour-major',
      type: 'line',
      source: CONTOURS,
      'source-layer': 'contours',
      filter: ['all', above, ['>', get('level'), 0]],
      paint: { 'line-color': CONTOUR_COLOR, 'line-width': lin([[10, 0.9], [16, 1.8]]) as unknown as number, 'line-opacity': lin([[10, 0.65], [13, 0.85]]) as unknown as number },
    },
  ];
}

/** Kinds that get a flag badge when badges are switched on. */
export const FLAG_KINDS = ['bothy', 'hut', 'shelter', 'campsite', 'trig', 'spring', 'water', 'viewpoint', 'waterfall', 'cave', 'cairn', 'guidepost', 'stile', 'gate'];

/** Walker spots that get the "nearby" popup when the map is panned past them. */
export const NEARBY_KINDS = ['bothy', 'hut', 'shelter', 'campsite', 'viewpoint', 'waterfall', 'cave', 'trig', 'spring', 'water'];

/**
 * Invisible hit targets for walker features (bothies, huts, springs…). Nothing is drawn,
 * but tapping or panning past one can still say what it is.
 */
export function featureHitLayer(): LayerSpecification {
  return {
    id: 'feature-hit',
    type: 'circle',
    source: OUTDOOR,
    'source-layer': 'features',
    filter: ['in', get('kind'), ['literal', NEARBY_KINDS]],
    paint: { 'circle-radius': 16, 'circle-opacity': 0, 'circle-stroke-opacity': 0 },
  };
}

const rowPath = (id: string, filter: FilterSpecification, color: string, dash: number[], minzoom = 11): LayerSpecification => ({
  id,
  type: 'line',
  source: OUTDOOR,
  'source-layer': 'paths',
  minzoom,
  filter,
  layout: { 'line-join': 'round', 'line-cap': 'butt' },
  paint: {
    'line-color': color,
    'line-width': ramp(PATH_W, 1.25),
    'line-dasharray': dash,
    'line-opacity': ['interpolate', ['linear'], ['zoom'], minzoom, ['case', ['has', 'private'], 0.25, 0.6], minzoom + 2, ['case', ['has', 'private'], 0.35, 1]],
  },
});

const row = (...v: string[]): ExpressionSpecification => is('row', ...v);
const notRoad: ExpressionSpecification = ['!=', get('kind'), 'road'];
const onRoad: ExpressionSpecification = ['==', get('kind'), 'road'];

/** Footpaths, tracks and rights of way off the road network. */
export function pathLayers(): LayerSpecification[] {
  const plain = ['!', ['has', 'row']] as ExpressionSpecification;
  return [
    {
      id: 'row-halo',
      type: 'line',
      source: OUTDOOR,
      'source-layer': 'paths',
      minzoom: 13,
      filter: notRoad,
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': HALO, 'line-opacity': 0.7, 'line-width': ramp([[13, 2.6], [15, 4], [17, 6], [19, 8]], 1.25) },
    },
    // Paths with no recorded right of way: quieter, finer dashes.
    rowPath('row-track', ['all', notRoad, plain, is('kind', 'track')], ROW_COLOR.track, [3, 1.6], 12),
    rowPath('row-path', ['all', notRoad, plain, ['!', is('kind', 'track', 'steps')]], ROW_COLOR.path, [1.4, 1.4], 12),
    rowPath('row-steps', ['all', notRoad, is('kind', 'steps')], ROW_COLOR.path, [0.5, 0.5], 15),
    // Rights of way.
    rowPath('row-permissive', ['all', notRoad, row('permissive')], ROW_COLOR.permissive, [2, 1.4]),
    rowPath('row-core', ['all', notRoad, row('core_path')], ROW_COLOR.core_path, [3, 1.4]),
    rowPath('row-footpath', ['all', notRoad, row('footpath'), ['!', is('kind', 'steps')]], ROW_COLOR.footpath, [2, 1.2]),
    rowPath('row-bridleway', ['all', notRoad, row('bridleway')], ROW_COLOR.bridleway, [4, 1.4]),
    rowPath('row-restricted', ['all', notRoad, row('restricted_byway')], ROW_COLOR.restricted_byway, [1.2, 1.2]),
    rowPath('row-boat', ['all', notRoad, row('boat')], ROW_COLOR.boat, [4, 1.2, 1, 1.2]),
  ];
}

/** Rights of way that run along roads (byways, unsurfaced roads): drawn over the road. */
export function roadRowLayers(): LayerSpecification[] {
  return [
    rowPath('row-road-footpath', ['all', onRoad, row('footpath')], ROW_COLOR.footpath, [2, 1.6], 13),
    rowPath('row-road-bridleway', ['all', onRoad, row('bridleway')], ROW_COLOR.bridleway, [4, 1.6], 13),
    rowPath('row-road-byway', ['all', onRoad, row('restricted_byway', 'boat')], ROW_COLOR.boat, [4, 1.6], 12),
    rowPath('row-road-core', ['all', onRoad, row('core_path')], ROW_COLOR.core_path, [3, 1.6], 13),
  ];
}

export function protectedOutlineLayers(): LayerSpecification[] {
  return [
    {
      id: 'protected-line',
      type: 'line',
      source: OUTDOOR,
      'source-layer': 'protected',
      minzoom: 6,
      paint: {
        'line-color': ['match', get('kind'), 'national_park', '#5f6e3a', '#7d6a98'],
        'line-width': lin([[6, 0.7], [12, 1.8]]) as unknown as number,
        'line-dasharray': [3, 2],
        'line-opacity': 0.7,
      },
    },
  ];
}

// ------------------------------------------------------------------ labels and symbols

export function outdoorLabelLayers(hasTerrain: boolean): LayerSpecification[] {
  const layers: LayerSpecification[] = [];
  if (hasTerrain) {
    layers.push({
      id: 'contour-label',
      type: 'symbol',
      source: CONTOURS,
      'source-layer': 'contours',
      minzoom: 12,
      filter: ['all', ['>', get('ele'), 0], ['>', get('level'), 0]],
      layout: {
        'symbol-placement': 'line',
        'text-field': ['to-string', get('ele')],
        'text-font': italic,
        'text-size': 9.5,
        'symbol-spacing': 400,
        'text-padding': 4,
        'text-max-angle': 25,
      },
      paint: { 'text-color': '#8a5f36', 'text-halo-color': HALO, 'text-halo-width': 1.4 },
    });
  }
  layers.push(
    {
      id: 'row-label',
      type: 'symbol',
      source: OUTDOOR,
      'source-layer': 'paths',
      minzoom: 15,
      filter: ['has', 'name'],
      layout: { 'symbol-placement': 'line', 'text-field': get('name'), 'text-font': italic, 'text-size': 10.5, 'symbol-spacing': 260 },
      paint: { 'text-color': '#6b4423', 'text-halo-color': HALO, 'text-halo-width': 1.4 },
    },
    {
      id: 'protected-label',
      type: 'symbol',
      source: OUTDOOR,
      'source-layer': 'protected_label',
      minzoom: 6,
      maxzoom: 11,
      layout: {
        'text-field': get('name'),
        'text-font': display,
        'text-size': lin([[6, 12], [10, 15]]) as unknown as number,
        'text-letter-spacing': 0.12,
        'text-max-width': 7,
        'text-padding': 8,
        'symbol-sort-key': ['match', get('kind'), 'national_park', 0, 1],
      },
      paint: {
        'text-color': ['match', get('kind'), 'national_park', '#4c5a2b', '#5f4f7d'],
        'text-halo-color': HALO,
        'text-halo-width': 1.5,
      },
    },
  );
  layers.push({
    // Walker spots as small coloured squares. Hidden until the eye button turns them on.
    id: 'feature-flags',
    type: 'symbol',
    source: OUTDOOR,
    'source-layer': 'features',
    // Every feature in the tiles gets a flag (bothies from z8, landmarks z11, stiles… z13).
    filter: ['in', get('kind'), ['literal', FLAG_KINDS]],
    layout: {
      visibility: 'none',
      // Flags always show; place names and contour heights move out of their way.
      'icon-allow-overlap': true,
      'icon-image': ['concat', 'badge-', get('kind')],
      'icon-size': lin([[8, 0.8], [13, 0.95], [17, 1.2]]) as unknown as number,
      'icon-padding': 1,
      'symbol-sort-key': ['match', get('kind'), 'bothy', 0, 'hut', 1, 'shelter', 2, 'campsite', 3, 'water', 4, 'spring', 5, 'trig', 6, 'viewpoint', 7, 'waterfall', 8, 'cave', 9, 10],
    },
  });
  return layers;
}
