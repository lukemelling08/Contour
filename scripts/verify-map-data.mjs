#!/usr/bin/env node
// Verifies map-data/ against uk.manifest.json: every file's size + SHA-256, PMTiles
// headers, UK coverage, and that sample tiles contain what the style needs (base map
// layers, rights of way / routes / access land in the outdoor layer, real elevations in
// the terrain archive).
// Usage: node scripts/verify-map-data.mjs
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PMTiles } from 'pmtiles';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { spawnSync } from 'node:child_process';

const DATA = join(dirname(fileURLToPath(import.meta.url)), '..', 'map-data');
let bad = 0;
const check = (ok, msg) => { console.log(`${ok ? '✔' : '✘'} ${msg}`); if (!ok) bad++; };

const manifest = JSON.parse(await readFile(join(DATA, 'uk.manifest.json'), 'utf8'));
check(Array.isArray(manifest.files), `manifest ${manifest.version}: ${manifest.files?.map((f) => f.id).join(', ')}`);
for (const id of ['base', 'outdoor', 'terrain', 'places']) check(manifest.files.some((f) => f.id === id), `manifest lists ${id}`);

for (const f of manifest.files) {
  const path = join(DATA, f.file);
  const size = (await stat(path)).size;
  const sha = await new Promise((res, rej) => {
    const h = createHash('sha256');
    createReadStream(path, { highWaterMark: 8 << 20 }).on('data', (d) => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej);
  });
  check(size === f.bytes && sha === f.sha256, `${f.file}: ${(size / 1e6).toFixed(1)} MB, SHA-256 ${sha.slice(0, 16)}… matches`);
}

const openArchive = async (file) => {
  const fh = await open(join(DATA, file), 'r');
  const pm = new PMTiles({
    getKey: () => file,
    async getBytes(offset, length) {
      const buf = Buffer.alloc(length);
      await fh.read(buf, 0, length, offset);
      return { data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + length) };
    },
  });
  return { pm, close: () => fh.close() };
};
const fileOf = (id) => manifest.files.find((f) => f.id === id).file;
const lon2x = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const lat2y = (lat, z) => Math.floor(((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z);
const vtAt = async (pm, lon, lat, z = 14) => {
  const t = await pm.getZxy(z, lon2x(lon, z), lat2y(lat, z));
  return t ? new VectorTile(new PbfReader(new Uint8Array(t.data))) : null; // getZxy already decompresses
};
const props = (vt, layer) => (vt?.layers[layer] ? Array.from({ length: vt.layers[layer].length }, (_, i) => vt.layers[layer].feature(i).properties) : []);

// ---------------------------------------------------------------- base map
{
  const { pm, close } = await openArchive(fileOf('base'));
  const h = await pm.getHeader();
  check(h.specVersion === 3 && h.tileType === 1, `base: PMTiles v${h.specVersion}, vector, z${h.minZoom}-${h.maxZoom}`);
  check(h.minLon < -8 && h.maxLon > 1.7 && h.minLat < 50 && h.maxLat > 60.8, `base: bounds ${[h.minLon, h.minLat, h.maxLon, h.maxLat].map((v) => v.toFixed(2)).join(', ')} cover GB + NI`);
  for (const [name, lon, lat, layers] of [
    ['London', -0.1276, 51.5072, ['place', 'water']],
    ['Snowdon', -4.0763, 53.0685, ['mountain_peak', 'landcover']],
    ['Belfast', -5.93, 54.597, ['place', 'water']],
    ['Cairngorms', -3.64, 57.08, ['mountain_peak', 'landcover']],
    ['Lerwick', -1.145, 60.155, ['place', 'water']],
  ]) {
    const vt = await vtAt(pm, lon, lat);
    const have = Object.keys(vt?.layers ?? {});
    check(layers.every((l) => have.includes(l)), `base ${name}: z14 has ${have.join(', ') || 'nothing'}`);
    const dropped = have.filter((l) => ['transportation', 'transportation_name', 'building', 'poi', 'housenumber', 'aeroway', 'aerodrome_label'].includes(l));
    check(dropped.length === 0, `base ${name}: no roads, buildings, POIs or airports${dropped.length ? ' (found ' + dropped.join(', ') + ')' : ''}`);
  }
  await close();
}

// ---------------------------------------------------------------- outdoor layer
{
  const { pm, close } = await openArchive(fileOf('outdoor'));
  const h = await pm.getHeader();
  check(h.specVersion === 3 && h.tileType === 1 && h.maxZoom === 14, `outdoor: PMTiles v${h.specVersion}, vector, z${h.minZoom}-${h.maxZoom}`);
  const count = (arr, k) => arr.reduce((m, p) => ((m[p[k] ?? '-'] = (m[p[k] ?? '-'] ?? 0) + 1), m), {});
  const samples = [
    // [name, lon, lat, expectations]
    ['Peak District, Edale', -1.8165, 53.3706, { row: ['footpath'], routes: true, access: true }],
    ['South Downs, Devil’s Dyke', -0.2306, 50.8853, { row: ['footpath', 'bridleway'], routes: true }],
    ['Eryri, Snowdon', -4.0763, 53.0685, { paths: true, routes: true, access: true }],
    ['Cairngorms, Glenmore', -3.6747, 57.1684, { paths: true }],
    ['Mourne Mountains', -5.9213, 54.1796, { paths: true }],
  ];
  for (const [name, lon, lat, want] of samples) {
    const vt = await vtAt(pm, lon, lat);
    const paths = props(vt, 'paths');
    const rows = count(paths.filter((p) => p.row), 'row');
    const routes = [...new Set(props(vt, 'routes').map((p) => p.name ?? p.ref))];
    const access = props(vt, 'access').length;
    const features = count(props(vt, 'features'), 'kind');
    const ok =
      (!want.paths || paths.length > 0) &&
      (!want.row || want.row.every((r) => rows[r] > 0)) &&
      (!want.routes || routes.length > 0) &&
      (!want.access || access > 0);
    check(ok, `outdoor ${name}: ${paths.length} paths ${JSON.stringify(rows)}, routes [${routes.slice(0, 3).join('; ')}${routes.length > 3 ? '…' : ''}], ${access} access polygons, features ${JSON.stringify(features)}`);
  }
  // National Trails must be visible from low zoom.
  const vt7 = await vtAt(pm, -2.0, 54.6, 7);
  const national = [...new Set(props(vt7, 'routes').filter((p) => p.network === 'national').map((p) => p.name))];
  check(national.length > 0, `outdoor z7 (northern England): national routes ${national.slice(0, 4).join('; ')}`);
  // Major rivers from the whole-UK view; no railways or ferries; bothies from z8 (flag badges).
  const rivers4 = props(await vtAt(pm, -3.5, 55.5, 4), 'rivers').length;
  check(rivers4 > 0, `outdoor z4 (northern Britain): ${rivers4} river lines`);
  // The app's widest view is z3.5.
  const vt3 = await vtAt(pm, -3.5, 55.5, 3);
  check(props(vt3, 'rivers').length > 0, `outdoor z3: ${props(vt3, 'rivers').length} river lines`);
  const vt8 = await vtAt(pm, -1.47, 53.38, 8);
  check(props(vt8, 'transport').length === 0, `outdoor z8 (Sheffield): no railways or ferries (${props(vt8, 'transport').length})`);
  const bothies8 = props(await vtAt(pm, -4.6, 56.9, 8), 'features').filter((p) => p.kind === 'bothy' || p.kind === 'hut').length;
  check(bothies8 > 0, `outdoor z8 (Lochaber): ${bothies8} bothies/huts for flag badges`);
  const restricted = count(props(await vtAt(pm, -1.85, 51.25, 10), 'restricted'), 'kind');
  check(restricted.military > 0, `outdoor z10 (Salisbury Plain): restricted ${JSON.stringify(restricted)}`);
  await close();
}

// ---------------------------------------------------------------- terrain
/** RGB of one pixel of a WebP tile (decoded with Pillow via uv, which the terrain build needs anyway). */
function decodePixel(webp, u, v) {
  const py = 'import sys,io;from PIL import Image;im=Image.open(io.BytesIO(sys.stdin.buffer.read())).convert("RGB");u,v=float(sys.argv[1]),float(sys.argv[2]);print(*im.getpixel((int(u*im.width),int(v*im.height))))';
  const r = spawnSync('uv', ['run', '--quiet', '--no-project', '--with', 'pillow', 'python', '-I', '-c', py, String(u), String(v)], { input: webp, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`Could not decode a terrain tile (is uv installed?): ${r.stderr || r.error}`);
  return r.stdout.trim().split(/\s+/).map(Number);
}
{
  const { pm, close } = await openArchive(fileOf('terrain'));
  const h = await pm.getHeader();
  const meta = await pm.getMetadata();
  check(h.specVersion === 3 && h.tileType === 4 && h.maxZoom === 11, `terrain: PMTiles v${h.specVersion}, WebP, z${h.minZoom}-${h.maxZoom}, encoding ${meta?.encoding}`);
  const elevationAt = async (lon, lat, z = 11) => {
    const n = 2 ** z;
    const fx = ((lon + 180) / 360) * n;
    const r = (lat * Math.PI) / 180;
    const fy = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
    const t = await pm.getZxy(z, Math.floor(fx), Math.floor(fy));
    if (!t) return null;
    const [r8, g8, b8] = decodePixel(Buffer.from(t.data), fx % 1, fy % 1);
    return Math.round(r8 * 256 + g8 + b8 / 256 - 32768);
  };
  for (const [name, lon, lat, lo, hi] of [
    ['Ben Nevis summit', -5.0037, 56.7969, 1250, 1345],
    ['Snowdon summit', -4.0763, 53.0685, 990, 1085],
    ['Scafell Pike summit', -3.2117, 54.4542, 890, 978],
    ['Slieve Donard summit', -5.9209, 54.1803, 760, 850],
    ['Cambridge', 0.1218, 52.2053, -5, 40],
  ]) {
    const e = await elevationAt(lon, lat);
    check(e != null && e >= lo && e <= hi, `terrain ${name}: ${e} m (expected ${lo}–${hi})`);
  }
  await close();
}

// ---------------------------------------------------------------- search index
{
  const idx = JSON.parse(await readFile(join(DATA, fileOf('places')), 'utf8'));
  const by = (k) => idx.items.filter((r) => idx.kinds[r[1]] === k);
  const has = (k, name) => by(k).some((r) => r[0] === name);
  check(idx.items.length > 50000, `places: ${idx.items.length.toLocaleString()} entries`);
  check(has('peak', 'Ben Nevis') && has('city', 'Belfast'), 'places: has Ben Nevis and Belfast');
  check(by('trail').length > 50 && by('trail').some((r) => /Pennine Way/.test(r[0])), `places: ${by('trail').length} walking routes incl. Pennine Way`);
  check(by('bothy').length > 20, `places: ${by('bothy').length} bothies/huts`);
}

console.log(bad ? `\n${bad} check(s) failed` : '\nMap data OK');
process.exit(bad ? 1 : 0);
