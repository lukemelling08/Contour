/**
 * What is under a tap: the walker-relevant features from the outdoor layer, described in
 * plain words. Read from the rendered tiles, so it works offline.
 */
import type { Map as MlMap, MapGeoJSONFeature, PointLike } from 'maplibre-gl';

export interface InfoItem {
  title: string;
  subtitle: string;
  details: string[];
  /** right-of-way colour swatch, for paths */
  color?: string;
  /** the feature's own name, used to look up a photo of it */
  name?: string;
  /** exact position of a point feature (summit, bothy…), else the tap is used */
  at?: [number, number];
}

const ROW_TEXT: Record<string, [string, string]> = {
  footpath: ['Public footpath', 'Right of way on foot'],
  bridleway: ['Public bridleway', 'Walkers, horse riders and cyclists'],
  restricted_byway: ['Restricted byway', 'Walkers, riders, cyclists and horse-drawn vehicles'],
  boat: ['Byway open to all traffic', 'Open to all users, including motor vehicles'],
  core_path: ['Core path', 'Part of the local authority’s core path network (Scotland)'],
  permissive: ['Permissive path', 'Open by the landowner’s permission, which can be withdrawn'],
};

const KIND_TEXT: Record<string, string> = {
  path: 'Path',
  footway: 'Footpath',
  bridleway: 'Bridleway',
  track: 'Track',
  steps: 'Steps',
  cycleway: 'Cycle path',
  via_ferrata: 'Via ferrata',
  road: 'Along a road',
};

const SAC: Record<string, string> = {
  hiking: 'Easy walking (T1)',
  mountain_hiking: 'Mountain walking (T2): uneven ground, some steep sections',
  demanding_mountain_hiking: 'Demanding mountain walking (T3): may need hands for balance',
  alpine_hiking: 'Alpine walking (T4): scrambling, exposed in places',
  demanding_alpine_hiking: 'Demanding alpine (T5): exposed scrambling',
  difficult_alpine_hiking: 'Difficult alpine (T6): climbing terrain',
};

const VIS: Record<string, string> = {
  excellent: 'Path clearly visible',
  good: 'Path visible on the ground',
  intermediate: 'Path faint in places',
  bad: 'Path hard to see: navigation needed',
  horrible: 'Little or no visible path',
  no: 'No visible path',
};

const FEATURE_TEXT: Record<string, string> = {
  bothy: 'Bothy (open shelter, free to use)',
  hut: 'Mountain hut',
  shelter: 'Shelter',
  campsite: 'Campsite',
  trig: 'Trig pillar',
  spring: 'Spring',
  water: 'Drinking water',
  viewpoint: 'Viewpoint',
  waterfall: 'Waterfall',
  cave: 'Cave entrance',
  cairn: 'Cairn',
  guidepost: 'Signpost',
  stile: 'Stile',
  gate: 'Kissing gate',
};

const ACCESS_TEXT: Record<string, string> = {
  open_country: 'Open country (mountain, moor, heath, down)',
  common_land: 'Registered common land',
  dedicated: 'Dedicated access land',
};

const RESTRICTED_TEXT: Record<string, [string, string]> = {
  military: ['Military land', 'Keep out unless a public path is open; check firing times'],
  airfield: ['Airfield', 'No public access'],
  prison: ['Prison', 'No public access'],
  quarry: ['Working quarry', 'No public access: dangerous ground'],
  no_access: ['No public access', 'Not free to walk through'],
};

const PROTECTED_TEXT: Record<string, string> = {
  national_park: 'National park',
  national_landscape: 'National Landscape (AONB)',
  national_scenic_area: 'National Scenic Area',
};

const pointOf = (f: MapGeoJSONFeature): [number, number] | undefined =>
  f.geometry.type === 'Point' ? (f.geometry.coordinates.slice(0, 2) as [number, number]) : undefined;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ');
const str = (f: MapGeoJSONFeature, k: string) => (f.properties[k] == null ? undefined : String(f.properties[k]));

function describe(f: MapGeoJSONFeature, rowColor: (row: string | undefined) => string | undefined): InfoItem | null {
  const layer = f.sourceLayer;
  if (layer === 'mountain_peak') {
    const ele = str(f, 'ele');
    return { title: str(f, 'name') ?? 'Summit', subtitle: ele ? `Summit · ${ele} m` : 'Summit', details: [], name: str(f, 'name'), at: pointOf(f) };
  }
  if (layer === 'features') {
    const kind = str(f, 'kind') ?? '';
    const ele = str(f, 'ele');
    const what = FEATURE_TEXT[kind] ?? cap(kind);
    return { title: str(f, 'name') ?? what, subtitle: ele ? `${what} · ${ele} m` : what, details: [], name: str(f, 'name'), at: pointOf(f) };
  }
  if (layer === 'paths') {
    const row = str(f, 'row');
    const kind = str(f, 'kind') ?? 'path';
    // No designation in the data does not mean no access: it is simply not on record here.
    const [rowTitle, rowWho] = row
      ? ROW_TEXT[row]
      : ['Public access unknown', 'Not marked as a public right of way in the map data: it may be private, so check signs on the ground'];
    const details: string[] = [rowWho];
    if (str(f, 'ref')) details.push(`Council reference ${str(f, 'ref')}`);
    if (f.properties.private) details.push('Marked private / no access');
    const sac = str(f, 'sac');
    if (sac) details.push(SAC[sac] ?? cap(sac));
    const vis = str(f, 'vis');
    if (vis) details.push(VIS[vis] ?? cap(vis));
    const surface = str(f, 'surface');
    if (surface) details.push(`Surface: ${surface.replace(/_/g, ' ')}`);
    const kindText = KIND_TEXT[kind] ?? cap(kind);
    const subtitle = row ? kindText : `${kindText} · not a recorded right of way, may be private`;
    return { title: str(f, 'name') ?? rowTitle, subtitle: str(f, 'name') ? `${rowTitle} · ${subtitle}` : subtitle, details, color: rowColor(row) };
  }
  if (layer === 'routes') {
    const net = str(f, 'network');
    return {
      title: str(f, 'name') ?? str(f, 'ref') ?? 'Walking route',
      subtitle: net === 'national' ? 'National walking route' : net === 'regional' ? 'Regional walking route' : 'Local walking route',
      details: str(f, 'ref') && str(f, 'name') ? [`Ref ${str(f, 'ref')}`] : [],
    };
  }
  if (layer === 'access') {
    const nation = str(f, 'nation');
    return {
      title: 'Open access land',
      subtitle: ACCESS_TEXT[str(f, 'type') ?? ''] ?? 'CRoW access land',
      details: [`You can walk freely here, away from paths (CRoW Act 2000). Local restrictions may apply.`, nation === 'wales' ? 'Source: Natural Resources Wales' : 'Source: Natural England'],
    };
  }
  if (layer === 'restricted') {
    const kind = str(f, 'kind') ?? '';
    const [title, sub] = RESTRICTED_TEXT[kind] ?? ['No public access', 'Not free to walk through'];
    return { title: str(f, 'name') ?? title, subtitle: str(f, 'name') ? `${title} · ${sub}` : sub, details: [] };
  }
  if (layer === 'protected') {
    const kind = str(f, 'kind') ?? '';
    return { title: str(f, 'name') ?? PROTECTED_TEXT[kind] ?? 'Protected landscape', subtitle: PROTECTED_TEXT[kind] ?? cap(kind), details: [] };
  }
  return null;
}

const ORDER: Record<string, number> = { mountain_peak: -1, features: 0, paths: 1, routes: 2, restricted: 3, access: 4, protected: 5 };

/** Up to a few things at a tapped point, most specific first, without duplicates. */
export function featuresAt(map: MlMap, point: { x: number; y: number }, rowColor: (row: string | undefined) => string | undefined): InfoItem[] {
  if (!map.getSource('outdoor')) return [];
  // Generous finger-sized target: anything within ~22 px of the tap counts.
  const r = 22;
  const box: [PointLike, PointLike] = [[point.x - r, point.y - r], [point.x + r, point.y + r]];
  const layers = (map.getStyle().layers ?? [])
    .filter((l) => (('source' in l && l.source === 'outdoor' && !l.id.endsWith('-halo') && !l.id.endsWith('-label')) || l.id === 'peak') && map.getLayoutProperty(l.id, 'visibility') !== 'none')
    .map((l) => l.id);
  const hits = map.queryRenderedFeatures(box, { layers });
  // Areas only count when tapped inside them (the box test would catch nearby edges too).
  const inside = new Set(map.queryRenderedFeatures([point.x, point.y], { layers }).map((f) => f.sourceLayer));
  const seen = new Set<string>();
  const items: { order: number; item: InfoItem }[] = [];
  for (const f of hits) {
    const layer = f.sourceLayer ?? '';
    if ((layer === 'access' || layer === 'protected' || layer === 'restricted') && !inside.has(layer)) continue;
    const item = describe(f, rowColor);
    if (!item) continue;
    const key = `${layer}|${item.title}|${item.subtitle}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ order: ORDER[layer] ?? 9, item });
  }
  return items.sort((a, b) => a.order - b.order).slice(0, 4).map((x) => x.item);
}
