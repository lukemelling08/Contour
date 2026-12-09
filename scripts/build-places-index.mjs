#!/usr/bin/env node
// Builds map-data/uk.places.json, the offline search index, from the generated archives:
// every named settlement, island, summit, lake and national park in the base map's z14
// tiles, plus walking routes, bothies and huts from the outdoor archive (if present).
// scripts/write-manifest.mjs then records its size and hash.
//
// Usage: node scripts/build-places-index.mjs [map-data/uk.pmtiles] [map-data/uk-outdoor.pmtiles]
import { existsSync } from 'node:fs';
import { open, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bytesToHeader, tileIdToZxy } from 'pmtiles';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ARCHIVE = process.argv[2] ?? join(ROOT, 'map-data', 'uk.pmtiles');
const OUTDOOR = process.argv[3] ?? join(dirname(ARCHIVE), 'uk-outdoor.pmtiles');
const OUT = join(dirname(ARCHIVE), 'uk.places.json');

const decompress = (b, c) => (c === 2 ? gunzipSync(b) : c === 1 ? b : (() => { throw new Error(`Unsupported compression ${c}`); })());

function varint(buf, pos) {
  let v = 0, shift = 1, b;
  do {
    b = buf[pos.i++];
    v += (b & 0x7f) * shift;
    shift *= 128;
  } while (b & 0x80);
  return v;
}

function parseDirectory(buf) {
  const pos = { i: 0 };
  const n = varint(buf, pos);
  const entries = Array.from({ length: n }, () => ({}));
  let last = 0;
  for (const e of entries) { last += varint(buf, pos); e.tileId = last; }
  for (const e of entries) e.runLength = varint(buf, pos);
  for (const e of entries) e.length = varint(buf, pos);
  entries.forEach((e, i) => {
    const v = varint(buf, pos);
    e.offset = v === 0 && i > 0 ? entries[i - 1].offset + entries[i - 1].length : v - 1;
  });
  return entries;
}

/** Calls `visit(vectorTile, x, y, z)` for every tile at the archive's max zoom. */
async function scanArchive(path, visit) {
  const fh = await open(path, 'r');
  const read = async (offset, length) => {
    const buf = Buffer.alloc(length);
    await fh.read(buf, 0, length, offset);
    return buf;
  };
  const header = bytesToHeader((await read(0, 127)).buffer.slice(0, 127));
  const z = header.maxZoom;
  async function* tiles(dirOffset, dirLength) {
    const dir = parseDirectory(decompress(await read(dirOffset, dirLength), header.internalCompression));
    for (const e of dir) {
      if (e.runLength === 0) yield* tiles(header.leafDirectoryOffset + e.offset, e.length);
      else yield e;
    }
  }
  let scanned = 0;
  const started = Date.now();
  for await (const e of tiles(header.rootDirectoryOffset, header.rootDirectoryLength)) {
    const [tz] = tileIdToZxy(e.tileId);
    if (tz !== z) continue;
    const data = decompress(await read(header.tileDataOffset + e.offset, e.length), header.tileCompression);
    const vt = new VectorTile(new PbfReader(data));
    for (let r = 0; r < e.runLength; r++) {
      const [, x, y] = tileIdToZxy(e.tileId + r);
      visit(vt, x, y, tz);
    }
    if (++scanned % 50000 === 0) console.log(`  ${path.split('/').pop()}: ${scanned.toLocaleString()} tiles, ${items.size.toLocaleString()} entries (${((Date.now() - started) / 1000).toFixed(0)} s)`);
  }
  await fh.close();
}

/** Iterates a layer's features of one geometry type (1 point, 2 line) as GeoJSON coordinates. */
function each(vt, x, y, z, layerName, type, fn) {
  const layer = vt.layers[layerName];
  if (!layer) return;
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    if (f.type !== type) continue;
    fn(f.properties, f.toGeoJSON(x, y, z).geometry);
  }
}

const KINDS = ['city', 'town', 'village', 'hamlet', 'suburb', 'island', 'peak', 'water', 'park', 'trail', 'bothy'];
const PLACE_KIND = { city: 'city', town: 'town', village: 'village', hamlet: 'hamlet', suburb: 'suburb', quarter: 'suburb', neighbourhood: 'suburb', island: 'island' };
const items = new Map();
const add = (name, kind, [lng, lat], ele) => {
  if (!name) return;
  const key = `${kind}|${name}|${lng.toFixed(3)}|${lat.toFixed(3)}`;
  if (items.has(key)) return;
  const row = [name, KINDS.indexOf(kind), +lng.toFixed(5), +lat.toFixed(5)];
  if (ele != null && Number.isFinite(+ele)) row.push(Math.round(+ele));
  items.set(key, row);
};

await scanArchive(ARCHIVE, (vt, x, y, z) => {
  const pt = (layer, fn) => each(vt, x, y, z, layer, 1, (p, g) => fn(p, g.coordinates));
  pt('place', (p, c) => PLACE_KIND[p.class] && add(p.name, PLACE_KIND[p.class], c));
  pt('mountain_peak', (p, c) => (p.class === 'peak' || p.class === 'volcano') && add(p.name, 'peak', c, p.ele));
  pt('water_name', (p, c) => ['lake', 'reservoir', 'bay'].includes(p.class) && add(p.name, 'water', c));
  pt('park', (p, c) => p.class === 'national_park' && add(p.name, 'park', c));
});

if (existsSync(OUTDOOR)) {
  await scanArchive(OUTDOOR, (vt, x, y, z) => {
    each(vt, x, y, z, 'features', 1, (p, g) => (p.kind === 'bothy' || p.kind === 'hut') && add(p.name, 'bothy', g.coordinates, p.ele));
    // Routes: one sample point per tile; reduced to one entry per route below.
    each(vt, x, y, z, 'routes', 2, (p, g) => {
      const line = g.type === 'MultiLineString' ? g.coordinates[0] : g.coordinates;
      if (p.network !== 'local' || p.name) add(p.name, 'trail', line[Math.floor(line.length / 2)]);
    });
  });
} else {
  console.warn(`No outdoor archive at ${OUTDOOR}: index has no walking routes or bothies.`);
}

// National parks and routes appear once per tile they span at z14: keep the most central point.
const rows = [...items.values()];
const spread = new Set([KINDS.indexOf('park'), KINDS.indexOf('trail')]);
const groups = new Map();
for (const r of rows.filter((r) => spread.has(r[1]))) {
  const k = `${r[1]}|${r[0]}`;
  (groups.get(k) ?? groups.set(k, []).get(k)).push(r);
}
const final = rows.filter((r) => !spread.has(r[1]));
for (const group of groups.values()) {
  const lng = group.reduce((s, r) => s + r[2], 0) / group.length;
  const lat = group.reduce((s, r) => s + r[3], 0) / group.length;
  final.push(group.reduce((best, r) => (Math.hypot(r[2] - lng, r[3] - lat) < Math.hypot(best[2] - lng, best[3] - lat) ? r : best)));
}

const json = JSON.stringify({ v: 1, kinds: KINDS, items: final });
await writeFile(OUT, json);
const count = (k) => final.filter((r) => KINDS[r[1]] === k).length;
console.log(`Wrote ${OUT}: ${final.length.toLocaleString()} entries (${count('trail')} routes, ${count('bothy')} bothies/huts), ${(json.length / 1e6).toFixed(1)} MB`);
const byKind = Object.fromEntries(KINDS.map((k, i) => [k, final.filter((r) => r[1] === i).length]));
console.log(`Places index: ${final.length.toLocaleString()} entries, ${(Buffer.byteLength(json) / 1e6).toFixed(1)} MB`, byKind);
