#!/usr/bin/env node
// Writes map-data/uk.manifest.json: the list of files the app downloads as one "UK map",
// with each file's size and SHA-256 (the app verifies every byte against these), and a
// version derived from the files' hashes.
//
// Usage: node scripts/write-manifest.mjs [map-data]
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = process.argv[2] ?? join(ROOT, 'map-data');

// Per-region map files (scripts/split-regions.py) when present, else the whole-UK files.
const regionsPath = join(DATA, 'regions', 'regions.json');
const REGIONS = existsSync(regionsPath) ? JSON.parse(await readFile(regionsPath, 'utf8')) : null;
const LAYERS = ['base', 'outdoor', 'terrain'];
const FILES = [
  ...(REGIONS
    ? REGIONS.flatMap((r) => LAYERS.map((id) => ({ id, file: `regions/${id}-${r.id}.pmtiles`, region: r.id, required: true })))
    : [
        { id: 'base', file: 'uk.pmtiles', required: true },
        { id: 'outdoor', file: 'uk-outdoor.pmtiles', required: true },
        { id: 'terrain', file: 'uk-terrain.pmtiles', required: true },
      ]),
  { id: 'places', file: 'uk.places.json', required: true },
  // Offline photos for popups (scripts/build-photos.mjs); the map works without them.
  { id: 'photos', file: 'uk.photos.bin', required: false },
];

const sha256 = (path) =>
  new Promise((resolve, reject) => {
    const h = createHash('sha256');
    createReadStream(path, { highWaterMark: 8 << 20 })
      .on('data', (d) => h.update(d))
      .on('end', () => resolve(h.digest('hex')))
      .on('error', reject);
  });

const files = [];
for (const f of FILES) {
  const path = join(DATA, f.file);
  if (!existsSync(path)) {
    if (f.required && !process.env.ALLOW_MISSING) {
      console.error(`Missing ${path}. Build it first (see scripts/build-map-data.sh), or set ALLOW_MISSING=1.`);
      process.exit(1);
    }
    console.warn(`Skipping missing ${f.file}`);
    continue;
  }
  const { size } = await stat(path);
  process.stdout.write(`  hashing ${f.file} (${(size / 1e6).toFixed(0)} MB)… `);
  const hash = await sha256(path);
  console.log(hash.slice(0, 16));
  files.push({ id: f.id, file: f.file, bytes: size, sha256: hash, ...(f.region ? { region: f.region } : {}) });
}

// Provenance carried over from the base-map build (written by build-map-data.sh).
const provPath = join(DATA, 'uk.provenance.json');
const prov = existsSync(provPath) ? JSON.parse(await readFile(provPath, 'utf8')) : {};

const version = createHash('sha256')
  .update(files.map((f) => `${f.id}${f.region ? `@${f.region}` : ''}:${f.sha256}`).join('\n'))
  .digest('hex')
  .slice(0, 16);

const manifest = {
  version,
  bytes: files.reduce((n, f) => n + f.bytes, 0),
  files,
  ...(REGIONS
    ? { regions: REGIONS.map((r) => ({ ...r, bytes: files.filter((f) => f.region === r.id).reduce((n, f) => n + f.bytes, 0) })) }
    : {}),
  source: prov.source ?? 'https://download.geofabrik.de/europe/united-kingdom-latest.osm.pbf',
  sourceDate: prov.sourceDate ?? '',
  builtAt: new Date().toISOString(),
  generator: prov.generator,
  sources: {
    osm: 'OpenStreetMap contributors, ODbL (Geofabrik UK extract)',
    access: 'Natural England CRoW Act 2000 Access Layer; Natural Resources Wales CRoW open country & common land — Open Government Licence',
    terrain: 'Copernicus DEM GLO-30 (ESA / EU, © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018)',
  },
};
await writeFile(join(DATA, 'uk.manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`Manifest: version ${version}, ${files.length} files, ${(manifest.bytes / 1e9).toFixed(2)} GB`);
