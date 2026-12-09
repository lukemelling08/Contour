#!/usr/bin/env node
/**
 * Builds src/map/hotspots.json: ~30 of the UK's best-known walking highlights (summits,
 * waterfalls, coast and gorges) with the position, summary and lead image of their
 * Wikipedia article. The text is CC BY-SA (credited and linked in the app); images come
 * from Wikimedia Commons and are credited with a link to their file page, which carries
 * each image's licence. Run: node scripts/build-hotspots.mjs
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'map', 'hotspots.json');

/** [Wikipedia article, kind] */
const SPOTS = [
  ['Ben Nevis', 'mountain'],
  ['Snowdon', 'mountain'],
  ['Scafell Pike', 'mountain'],
  ['Helvellyn', 'mountain'],
  ['Pen y Fan', 'mountain'],
  ['Cadair Idris', 'mountain'],
  ['Tryfan', 'mountain'],
  ['Buachaille Etive Mòr', 'mountain'],
  ['Sgùrr Alasdair', 'mountain'],
  ['Ben Macdui', 'mountain'],
  ['Suilven', 'mountain'],
  ['Ben Lomond', 'mountain'],
  ['Pen-y-ghent', 'mountain'],
  ['Slieve Donard', 'mountain'],
  ['Kinder Scout', 'mountain'],
  ['Old Man of Storr', 'landmark'],
  ['Glen Coe', 'landmark'],
  ['Aira Force', 'waterfall'],
  ['High Force', 'waterfall'],
  ['Steall Falls', 'waterfall'],
  ['Falls of Glomach', 'waterfall'],
  ['Henrhyd Falls', 'waterfall'],
  ['Swallow Falls', 'waterfall'],
  ['Pistyll Rhaeadr', 'waterfall'],
  ['Hardraw Force', 'waterfall'],
  ['Giant\'s Causeway', 'coast'],
  ['Durdle Door', 'coast'],
  ['Fingal\'s Cave', 'coast'],
  ['Malham Cove', 'landmark'],
  ['Cheddar Gorge', 'landmark'],
];

const UA = 'Contour-offline-map-build/0.1 (map data build script)';
const out = [];
for (const [title, kind] of SPOTS) {
  const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`;
  let res;
  // Be gentle with the API: one request a second, backing off when asked to slow down.
  for (let wait = 1000; ; wait *= 2) {
    await new Promise((r) => setTimeout(r, wait));
    res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (res.status !== 429 || wait > 30_000) break;
  }
  if (!res.ok) throw new Error(`${title}: HTTP ${res.status}`);
  const s = await res.json();
  if (!s.coordinates) throw new Error(`${title}: article has no coordinates`);
  const original = s.originalimage?.source?.split('?')[0];
  const file = original ? decodeURIComponent(original.slice(original.lastIndexOf('/') + 1)) : null;
  out.push({
    name: s.title,
    kind,
    lat: Math.round(s.coordinates.lat * 1e5) / 1e5,
    lng: Math.round(s.coordinates.lon * 1e5) / 1e5,
    summary: s.description ?? '',
    text: s.extract,
    image: s.thumbnail?.source?.split('?')[0] ?? null,
    imageCredit: file ? `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file)}` : null,
    page: s.content_urls.desktop.page,
  });
  console.log(`${s.title.padEnd(24)} ${kind.padEnd(9)} ${s.coordinates.lat.toFixed(4)}, ${s.coordinates.lon.toFixed(4)}  ${s.description ?? ''}`);
}
writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
console.log(`Wrote ${out.length} hotspots to ${OUT}`);
