#!/usr/bin/env node
/**
 * Builds map-data/uk.photos.bin: offline photos for tap popups, shipped with the map.
 *   - the 30 highlights (src/map/hotspots.json)
 *   - bothies and huts from the search index: the lead photo of their own Wikipedia article
 *     when there is one close by, else the nearest geotagged Commons photo within 150 m
 *   - summits that have their own English Wikipedia article and a Wikidata photo (P18),
 *     matched to the map's summits by name within 1.5 km
 * Only freely licensed files from Wikimedia Commons are used; each keeps its author, licence
 * and file page, which the app shows under the photo.
 *
 * File layout: 4-byte little-endian length N, N bytes of JSON index, then the JPEG/PNG
 * thumbnails back to back (the index holds each one's offset and length).
 *
 * Usage: node scripts/build-photos.mjs [map-data]
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = process.argv[2] ?? join(ROOT, 'map-data');
const OUT = join(DATA, 'uk.photos.bin');
const UA = 'Contour-offline-map-build/0.1 (map data build script)';
const WIDTH = 480;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\(.*?\)/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const metres = (a, b) => {
  const r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
};

/**
 * GET with a polite pace, a 30 s time limit per attempt, and back-off on errors, 429s and
 * cut-off responses. Answers are cached on disk (map-data/sources/photo-cache), so a rerun
 * after an interruption skips everything already fetched.
 */
const CACHE = join(DATA, 'sources', 'photo-cache');
mkdirSync(CACHE, { recursive: true });
async function get(url, { json = true, pace = 700 } = {}) {
  const cached = join(CACHE, createHash('sha1').update(url).digest('hex'));
  if (existsSync(cached)) {
    const buf = readFileSync(cached);
    return json ? JSON.parse(buf.toString('utf8')) : buf;
  }
  for (let wait = pace; ; wait *= 2) {
    await sleep(wait);
    let body = null;
    let status = 'network error or timeout';
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: json ? 'application/json' : '*/*' }, signal: AbortSignal.timeout(30_000) });
      status = `HTTP ${res.status}`;
      if (res.ok) body = Buffer.from(await res.arrayBuffer());
    } catch {
      /* timed out or failed: retried below */
    }
    if (body) {
      if (!json) {
        writeFileSync(cached, body);
        return body;
      }
      try {
        // (Wikidata occasionally returns raw control characters inside strings: blank them.)
        const data = JSON.parse(body.toString('utf8').replace(/[\u0000-\u001f]/g, ' '));
        writeFileSync(cached, JSON.stringify(data));
        return data;
      } catch {
        status = 'cut-off response';
      }
    }
    if (wait > 60_000) throw new Error(`${url}: ${status}`);
  }
}
const api = (host, params) =>
  get(`https://${host}/w/api.php?${new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', ...params })}`);

// ------------------------------------------------------------------ what to find photos for
const places = JSON.parse(readFileSync(join(DATA, 'uk.places.json'), 'utf8'));
const kindOf = (i) => places.kinds[i[1]];
const peaks = places.items.filter((i) => kindOf(i) === 'peak').map(([name, , lng, lat, ele]) => ({ name, lng, lat, ele, key: norm(name) }));
const bothies = places.items.filter((i) => kindOf(i) === 'bothy').map(([name, , lng, lat]) => ({ name, lng, lat }));
const hotspots = JSON.parse(readFileSync(join(ROOT, 'src', 'map', 'hotspots.json'), 'utf8'));

/** kind, name, lat, lng and the Commons file name of each photo to ship */
const wanted = [];
const fileOf = (url) => decodeURIComponent(url.slice(url.lastIndexOf('/') + 1)).replace(/^File:/, '').replace(/_/g, ' ');

for (const h of hotspots) if (h.imageCredit) wanted.push({ kind: 'hotspot', name: h.name, lat: h.lat, lng: h.lng, file: fileOf(h.imageCredit) });
console.log(`highlights: ${wanted.length} photos`);

// Summits with an English Wikipedia article and a photo on Wikidata.
// One query per kind of hill: a single combined query times out on the public endpoint.
const TYPES = ['Q8502', 'Q54050', 'Q207326', 'Q1595289', 'Q3375905', 'Q169358'];
const wd = { results: { bindings: [] } };
for (const t of TYPES) {
  const sparql = `SELECT ?item ?name ?coord ?image WHERE {
    ?item wdt:P31 wd:${t}; wdt:P17 wd:Q145; wdt:P625 ?coord; wdt:P18 ?image.
    ?article schema:about ?item; schema:isPartOf <https://en.wikipedia.org/>.
    ?item rdfs:label ?name. FILTER(LANG(?name) = "en")
  }`;
  const r = await get(`https://query.wikidata.org/sparql?${new URLSearchParams({ query: sparql, format: 'json' })}`, { pace: 2000 });
  wd.results.bindings.push(...r.results.bindings);
  console.log(`  Wikidata ${t}: ${r.results.bindings.length}`);
}
const byKey = new Map();
for (const p of peaks) (byKey.get(p.key) ?? byKey.set(p.key, []).get(p.key)).push(p);
const seen = new Set();
let summitCount = 0;
for (const b of wd.results.bindings) {
  const m = /Point\(([-\d.]+) ([-\d.]+)\)/.exec(b.coord.value);
  if (!m) continue;
  const at = { lng: Number(m[1]), lat: Number(m[2]) };
  const match = (byKey.get(norm(b.name.value)) ?? []).find((p) => metres(p, at) < 1500);
  if (!match || seen.has(`${match.name}|${match.lat}`)) continue;
  seen.add(`${match.name}|${match.lat}`);
  wanted.push({ kind: 'peak', name: match.name, lat: match.lat, lng: match.lng, file: fileOf(b.image.value) });
  summitCount++;
}
console.log(`summits: ${wd.results.bindings.length} Wikidata hills with articles and photos, ${summitCount} matched to map summits`);

// Bothies and huts.
let bothyCount = 0;
for (const [i, b] of bothies.entries()) {
  let file = null;
  const wp = await api('en.wikipedia.org', { generator: 'geosearch', ggscoord: `${b.lat}|${b.lng}`, ggsradius: '3000', ggslimit: '30', prop: 'pageimages', piprop: 'name' });
  const want = norm(b.name);
  for (const p of wp.query?.pages ?? []) {
    const t = norm(p.title);
    if (p.pageimage && want.length >= 3 && (t === want || t.startsWith(`${want} `) || want.startsWith(`${t} `))) file = p.pageimage.replace(/_/g, ' ');
  }
  if (!file) {
    const c = await api('commons.wikimedia.org', { list: 'geosearch', gsnamespace: '6', gscoord: `${b.lat}|${b.lng}`, gsradius: '150', gslimit: '5' });
    const hit = (c.query?.geosearch ?? []).find((g) => /\.jpe?g$/i.test(g.title));
    if (hit) file = hit.title.replace(/^File:/, '');
  }
  if (file) {
    wanted.push({ kind: 'bothy', name: b.name, lat: b.lat, lng: b.lng, file });
    bothyCount++;
  }
  if (i % 25 === 24) console.log(`  bothies ${i + 1}/${bothies.length}: ${bothyCount} with photos`);
}
console.log(`bothies/huts: ${bothyCount} of ${bothies.length} with photos`);

// ------------------------------------------------------------------ licences, authors, thumbnails
const strip = (html) => (html ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
const info = new Map();
const files = [...new Set(wanted.map((w) => w.file))];
for (let i = 0; i < files.length; i += 50) {
  const batch = files.slice(i, i + 50);
  const r = await api('commons.wikimedia.org', { titles: batch.map((f) => `File:${f}`).join('|'), prop: 'imageinfo', iiprop: 'url|mime|extmetadata', iiurlwidth: String(WIDTH), iiextmetadatafilter: 'Artist|LicenseShortName' });
  const norms = new Map((r.query?.normalized ?? []).map((n) => [n.to, n.from]));
  for (const p of r.query?.pages ?? []) {
    const ii = p.imageinfo?.[0];
    // Missing pages are files that only exist on Wikipedia itself (non-free): skipped.
    if (p.missing || !ii?.thumburl || !/^image\/(jpeg|png)$/.test(ii.mime)) continue;
    const name = (norms.get(p.title) ?? p.title).replace(/^File:/, '');
    info.set(name, {
      thumb: ii.thumburl,
      page: ii.descriptionurl,
      by: strip(ii.extmetadata?.Artist?.value).slice(0, 80) || 'Unknown author',
      licence: strip(ii.extmetadata?.LicenseShortName?.value) || 'see file page',
    });
  }
}
console.log(`Commons details for ${info.size} of ${files.length} files`);

const index = [];
const blobs = [];
let offset = 0;
const done = new Map();
for (const [i, w] of wanted.entries()) {
  const d = info.get(w.file);
  if (!d) continue;
  let blob = done.get(w.file);
  if (!blob) {
    blob = { buf: await get(d.thumb, { json: false, pace: 250 }), offset };
    blobs.push(blob.buf);
    offset += blob.buf.length;
    done.set(w.file, blob);
  }
  index.push({ k: w.kind, n: w.name, a: w.lat, o: w.lng, s: blob.offset, l: blob.buf.length, by: d.by, lic: d.licence, url: d.page });
  if (i % 100 === 99) console.log(`  downloaded ${done.size} photos (${(offset / 1e6).toFixed(1)} MB)`);
}

const head = Buffer.from(JSON.stringify({ v: 1, photos: index }));
const len = Buffer.alloc(4);
len.writeUInt32LE(head.length);
writeFileSync(OUT, Buffer.concat([len, head, ...blobs]));
const by = (k) => index.filter((e) => e.k === k).length;
console.log(`Wrote ${OUT}: ${index.length} photos (${by('hotspot')} highlights, ${by('peak')} summits, ${by('bothy')} bothies/huts), ${((4 + head.length + offset) / 1e6).toFixed(1)} MB`);
