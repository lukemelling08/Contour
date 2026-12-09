#!/usr/bin/env node
/**
 * End-to-end offline test in a real (headless) Chromium.
 *
 *  1. Serves the production build with `vite preview`, opens the app at iPhone size,
 *     installs the UK archive through the app's own UI.
 *  2. Closes the browser AND stops the server, then relaunches the same browser profile
 *     with networking disabled — i.e. the app is reopened with no internet at all.
 *  3. Checks the app shell, style assets and map tiles all load from the service worker /
 *     on-device storage; renders London, Snowdonia, the Highlights and Belfast at 375, 390
 *     and 430 px widths; exercises PMTiles range requests; checks geolocation states.
 *
 * Usage: npm run build && npm run test:offline   (needs map-data/ built first)
 * Screenshots: test-results/
 */
import { spawn } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'test-results');
const PROFILE = join(OUT, 'profile');
const PORT = 4179;
const ORIGIN = `http://localhost:${PORT}`;
const KEEP_PROFILE = process.argv.includes('--keep-profile'); // skip the download on re-runs

let failures = 0;
const check = (ok, msg) => {
  console.log(`${ok ? '  ✔' : '  ✘'} ${msg}`);
  if (!ok) failures++;
};

function startServer() {
  // Run vite directly in its own process group so stopping it really stops the server.
  const p = spawn(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'inherit'],
    detached: true,
  });
  return new Promise((resolve, reject) => {
    p.stdout.on('data', (d) => d.toString().includes(String(PORT)) && resolve(p));
    p.on('exit', (c) => reject(new Error(`preview exited ${c}`)));
  });
}

const launch = (extra = {}) =>
  chromium.launchPersistentContext(PROFILE, {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    ...extra,
  });

async function waitForMapIdle(page, timeout = 120_000) {
  await page.waitForFunction(() => window.__contourMap?.loaded() && window.__contourMap.areTilesLoaded(), null, { timeout, polling: 250 });
  await page.waitForTimeout(400);
}

async function renderedCounts(page) {
  return page.evaluate(() => {
    const m = window.__contourMap;
    const feats = m.queryRenderedFeatures();
    const by = {};
    for (const f of feats) by[f.layer.id] = (by[f.layer.id] ?? 0) + 1;
    return { total: feats.length, by };
  });
}

async function main() {
  await mkdir(OUT, { recursive: true });
  if (!KEEP_PROFILE) await rm(PROFILE, { recursive: true, force: true });

  // ------------------------------------------------------------ phase 1: online install
  console.log('Phase 1: online — install the UK map through the UI');
  let server = await startServer();
  let ctx = await launch({ permissions: ['geolocation'], geolocation: { latitude: 56.7969, longitude: -5.0036 } });
  let page = ctx.pages()[0] ?? (await ctx.newPage());
  page.on('pageerror', (e) => console.log('    [pageerror]', e.message));
  await page.goto(`${ORIGIN}/?debug`);
  await page.evaluate(() => navigator.serviceWorker.ready);
  check(true, 'service worker registered and active');

  const state = () => page.locator('.app').getAttribute('data-map');
  await page.waitForFunction(() => document.querySelector('.app')?.getAttribute('data-map') !== 'checking', null, { timeout: 30_000 });
  if (!KEEP_PROFILE || (await state()) !== 'ready') {
    await page.getByRole('button', { name: /Whole UK/ }).click({ timeout: 30_000 });
    await page.locator('.pick__bar').click();
    const t0 = Date.now();
    let last = '';
    while ((await state()) !== 'ready') {
      const p = await page.locator('.pick__label').textContent().catch(() => '');
      if (p && p !== last && Date.now() % 5 === 0) console.log(`    ${p}`);
      last = p ?? '';
      const err = await page.locator('.pick__error').textContent({ timeout: 100 }).catch(() => null);
      if (err) throw new Error(`Install failed: ${err}`);
      if (Date.now() - t0 > 20 * 60_000) throw new Error('Install timed out');
      await page.waitForTimeout(1000);
    }
    check(true, `archive downloaded, SHA-256 verified and installed in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
  await page.reload();
  await waitForMapIdle(page);
  await ctx.close();

  // ------------------------------------------------------------ phase 2: offline relaunch
  console.log('Phase 2: server stopped, network disabled, browser relaunched');
  process.kill(-server.pid, 'SIGTERM');
  await new Promise((r) => server.on('exit', r));
  const stillUp = await fetch(`${ORIGIN}/`).then(() => true, () => false);
  check(!stillUp, `preview server stopped (nothing listening on port ${PORT})`);
  ctx = await launch({ offline: true, permissions: ['geolocation'], geolocation: { latitude: 53.0685, longitude: -4.0763 } });
  page = ctx.pages()[0] ?? (await ctx.newPage());
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const requests = [];
  page.on('requestfinished', async (req) => {
    const res = await req.response();
    requests.push({ url: req.url(), status: res?.status(), sw: res?.fromServiceWorker(), local: (await res?.allHeaders())?.['x-contour-local'] });
  });
  page.on('requestfailed', (req) => requests.push({ url: req.url(), failed: req.failure()?.errorText }));

  await page.goto(`${ORIGIN}/?debug`);
  check(await page.evaluate(() => !!navigator.serviceWorker.controller), 'app shell loaded from the service worker with no server/network');
  const ready = await page.waitForFunction(() => document.querySelector('.app')?.dataset.map === 'ready', null, { timeout: 15_000 }).then(() => true, () => false);
  check(ready, 'map reported on the device (after the start-up check)');

  // Location starts by itself: the map should open on the (fake) GPS position at Snowdon.
  await page.locator('.you-are-here').waitFor({ timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await waitForMapIdle(page);
  const initial = await page.evaluate(() => ({ c: window.__contourMap.getCenter(), z: window.__contourMap.getZoom() }));
  check(Math.abs(initial.c.lat - 53.0685) < 0.02 && Math.abs(initial.c.lng + 4.0763) < 0.03 && initial.z >= 14,
    `opens on your location without pressing the button (${initial.c.lat.toFixed(3)}, ${initial.c.lng.toFixed(3)}, z${initial.z.toFixed(1)})`);
  // Panning by hand stops following, so the views below are not pulled back to the GPS position.
  const box = await page.locator('.map').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 10, { steps: 5 });
  await page.mouse.up();
  await page.evaluate(() => window.__contourMap.fitBounds([[-8.2, 49.86], [1.77, 60.86]], { animate: false }));
  await waitForMapIdle(page);
  const uk = await renderedCounts(page);
  check(uk.total > 15 && uk.by['water'] && uk.by['river'] && !Object.keys(uk.by).some((id) => id.startsWith('road')), `UK overview (rivers, no roads) renders offline (${uk.total} features: ${Object.keys(uk.by).join(', ')})`);

  // Range request handling by the service worker
  const range = await page.evaluate(async () => {
    // Installed files are named per layer and region, e.g. base-wales-<hash>.pmtiles.
    const names = [];
    for await (const n of (await (await navigator.storage.getDirectory()).getDirectoryHandle('map')).keys()) names.push(n);
    const baseUrl = `/local-map/${names.find((n) => n.startsWith('base-'))}`;
    const outdoorUrl = `/local-map/${names.find((n) => n.startsWith('outdoor-'))}`;
    const r1 = await fetch(baseUrl, { headers: { Range: 'bytes=0-126' } });
    const b1 = new Uint8Array(await r1.arrayBuffer());
    const r2 = await fetch(baseUrl, { headers: { Range: 'bytes=-10' } });
    const total = Number(r2.headers.get('Content-Range').split('/')[1]);
    const r3 = await fetch(baseUrl, { headers: { Range: `bytes=${total + 5}-` } });
    const r4 = await fetch(outdoorUrl, { headers: { Range: 'bytes=0-6' } });
    const r5 = await fetch('/local-map/nothing.pmtiles', { headers: { Range: 'bytes=0-6' } }).then((r) => r.status, () => 'network error');
    return {
      s4: r4.status, magic4: String.fromCharCode(...new Uint8Array(await r4.arrayBuffer())), src4: r4.headers.get('X-Contour-Local'), s5: r5,
      s1: r1.status, len1: b1.length, magic: String.fromCharCode(...b1.slice(0, 7)), cr1: r1.headers.get('Content-Range'), src: r1.headers.get('X-Contour-Local'),
      s2: r2.status, len2: (await r2.arrayBuffer()).byteLength, cr2: r2.headers.get('Content-Range'),
      s3: r3.status,
    };
  });
  check(range.s1 === 206 && range.len1 === 127 && range.magic === 'PMTiles' && range.src === 'opfs', `byte range 0-126 → 206 "${range.magic}" (${range.cr1}) from ${range.src}`);
  check(range.s2 === 206 && range.len2 === 10, `suffix range -10 → 206 (${range.cr2})`);
  check(range.s3 === 416, 'unsatisfiable range → 416');
  check(range.s4 === 206 && range.magic4 === 'PMTiles' && range.src4 === 'opfs', `outdoor archive served from OPFS (${range.s4} "${range.magic4}")`);
  check(range.s5 !== 200, `unknown /local-map/ path never reaches the network (${range.s5})`);

  const places = [
    { name: 'london-z14', center: [-0.1276, 51.5072], zoom: 14, expect: ['row-path'] },
    { name: 'snowdon-z14', center: [-4.0763, 53.0685], zoom: 14, expect: ['row-', 'peak', 'contour-major', 'contour-minor', 'feature-hit'] },
    { name: 'edale-z14', center: [-1.8165, 53.3706], zoom: 14, expect: ['row-footpath', 'row-', 'access-fill', 'contour-minor'] },
    { name: 'lakedistrict-z12', center: [-3.07, 54.46], zoom: 11.5, expect: ['peak', 'water', 'place-settlement', 'contour-major', 'access-fill'] },
    { name: 'eryri-z11', center: [-3.95, 53.0], zoom: 10.5, expect: ['protected-np-fill', 'peak', 'contour-major'] },
    { name: 'pennines-z8', center: [-2.1, 54.5], zoom: 8, expect: ['protected-np-fill', 'river'] },
    { name: 'highlands-z9', center: [-5.0, 56.8], zoom: 9, expect: ['peak', 'water'] },
    { name: 'cairngorms-z13', center: [-3.6747, 57.1684], zoom: 13, expect: ['row-', 'contour-major'] },
    { name: 'belfast-z12', center: [-5.93, 54.597], zoom: 12, expect: ['water', 'river'] }, // city and town names are hidden by design
  ];
  for (const width of [375, 390, 430]) {
    await page.setViewportSize({ width, height: width === 375 ? 667 : width === 390 ? 844 : 932 });
    await page.evaluate(() => window.__contourMap.fitBounds([[-8.2, 49.86], [1.77, 60.86]], { duration: 0, padding: 20 }));
    await waitForMapIdle(page);
    await page.screenshot({ path: join(OUT, `uk-${width}.png`) });
    for (const p of width === 390 ? places : places.slice(0, 2)) {
      await page.evaluate(([c, z]) => window.__contourMap.jumpTo({ center: c, zoom: z }), [p.center, p.zoom]);
      await waitForMapIdle(page);
      const r = await renderedCounts(page);
      const missing = p.expect.filter((l) => !Object.keys(r.by).some((k) => k === l || k.endsWith(`-${l}`) || k.startsWith(l)));
      check(missing.length === 0, `${p.name} @${width}px: ${r.total} features${missing.length ? `, missing ${missing}` : ''}`);
      await page.screenshot({ path: join(OUT, `${p.name}-${width}.png`) });
    }
  }

  // Search (offline index)
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.search input').fill('Ben Nev');
  await page.locator('.search__item').first().waitFor({ timeout: 10_000 });
  const first = await page.locator('.search__item').first().textContent();
  check(/Ben Nevis/.test(first), `offline search "Ben Nev" → ${first}`);
  await page.locator('.search__item').first().click();
  await page.waitForTimeout(1800);
  await waitForMapIdle(page);
  await page.screenshot({ path: join(OUT, 'search-ben-nevis-390.png') });

  // Search finds walking routes (from the outdoor layer)
  await page.locator('.search input').fill('Pennine Way');
  await page.locator('.search__item').first().waitFor({ timeout: 10_000 });
  const trail = await page.locator('.search__item').first().textContent();
  check(/Pennine Way/.test(trail) && /Walking route/.test(trail), `offline search "Pennine Way" → ${trail}`);
  await page.locator('.search input').fill('');

  // Terrain: hill shading drawn, elevations read from the on-device archive
  await page.evaluate(() => window.__contourMap.jumpTo({ center: [-4.0763, 53.0685], zoom: 13 }));
  await waitForMapIdle(page);
  const terrain = await page.evaluate(async () => {
    const m = window.__contourMap;
    const contours = m.queryRenderedFeatures({ layers: ['contour-major', 'contour-minor'] }).map((f) => f.properties.ele);
    return { hillshade: !!m.getLayer('hillshade') && m.getLayoutProperty('hillshade', 'visibility') !== 'none', max: Math.max(...contours), n: contours.length };
  });
  check(terrain.hillshade && terrain.n > 20 && terrain.max >= 900 && terrain.max <= 1090, `Snowdon: ${terrain.n} contour lines rendered, highest ${terrain.max} m (summit 1085 m), hill shading on`);

  // Tap a public footpath → details card with its rights-of-way status
  await page.evaluate(() => window.__contourMap.jumpTo({ center: [-1.8165, 53.3706], zoom: 15 }));
  await waitForMapIdle(page);
  const tapAt = await page.evaluate(() => {
    const m = window.__contourMap;
    const f = m.queryRenderedFeatures({ layers: ['row-footpath'] }).find((f) => f.geometry.type === 'LineString' && f.geometry.coordinates.length > 2);
    if (!f) return null;
    const c = f.geometry.coordinates[Math.floor(f.geometry.coordinates.length / 2)];
    const p = m.project(c);
    const r = m.getContainer().getBoundingClientRect();
    return { x: p.x + r.left, y: p.y + r.top };
  });
  if (tapAt) {
    // Hold popup timers still: a slow test browser can take longer than the countdown.
    await page.addStyleTag({ content: '.popup__timer { animation-play-state: paused !important; }' });
    // A popup already up (e.g. "nearby") makes the first tap only close it.
    if (await page.locator('.popup').count()) await page.mouse.click(tapAt.x, tapAt.y);
    await page.mouse.click(tapAt.x, tapAt.y);
    const card = await page.locator('.popup--tap').textContent({ timeout: 5000 }).catch(() => '');
    check(/Public footpath/.test(card), `tap on a footpath → popup "${card.replace(/\s+/g, ' ').slice(0, 110)}…"`);
    await page.screenshot({ path: join(OUT, 'feature-card-390.png') });
    await page.mouse.click(tapAt.x, tapAt.y);
    check((await page.locator('.popup--tap').count()) === 0, 'a second tap closes the popup without opening another');
  } else {
    check(false, 'tap on a footpath: no footpath rendered at Edale z15');
  }

  // No layer switches: every walker layer is always on.
  // (except the feature flags, which the eye button turns on and off).
  const hidden = await page.evaluate(() => window.__contourMap.getStyle().layers.filter((l) => l.layout?.visibility === 'none').map((l) => l.id));
  check(hidden.length === 2 && hidden.includes('feature-flags') && hidden.includes('hotspots'), `all layers visible, badges and highlights off by default${hidden.length ? ' (hidden: ' + hidden.join(', ') + ')' : ''}`);
  await page.locator('.badges-toggle').click();
  await page.evaluate(() => window.__contourMap.jumpTo({ center: [-3.1, 54.45], zoom: 15 }));
  await waitForMapIdle(page);
  const flags = await page.evaluate(() => window.__contourMap.queryRenderedFeatures({ layers: ['feature-flags'] }).length);
  check(flags > 0, `eye button shows the feature flags (${flags} in the Lake District view)`);
  await page.screenshot({ path: join(OUT, 'flags-390.png') });
  await page.locator('.badges-toggle').click();

  // Geolocation (GPS works offline): granted → you-are-here marker
  await page.locator('.locate').click();
  await page.waitForTimeout(2000);
  await waitForMapIdle(page);
  const dot = await page.locator('.you-are-here').count();
  check(dot > 0, 'location button shows the you-are-here marker (permission granted)');
  await page.screenshot({ path: join(OUT, 'location-390.png') });

  // Every request in the offline session must be local and served by the service worker.
  const external = requests.filter((r) => !r.url.startsWith(ORIGIN) && !r.url.startsWith('blob:') && !r.url.startsWith('data:'));
  check(external.length === 0, `no external requests (${external.length})`);
  // Archive range reads are synthesised by the service worker from OPFS (Playwright does not flag
  // those as fromServiceWorker); they are identified by the header only the service worker sets.
  const aborted = requests.filter((r) => r.failed === 'net::ERR_ABORTED'); // MapLibre cancelling tiles when the view jumps
  const archive = requests.filter((r) => r.url.includes('/local-map/') && !r.failed);
  const notLocal = archive.filter((r) => r.local !== 'opfs' || (r.status !== 206 && r.status !== 416));
  check(archive.length > 0 && notLocal.length === 0, `${archive.length} archive range reads, all served from OPFS by the service worker (${aborted.length} cancelled by MapLibre on view jumps)`);
  const network = requests.filter((r) => r.url.startsWith(ORIGIN) && !r.sw && !r.url.includes('/local-map/'));
  check(network.length === 0, `all ${requests.length - archive.length} app/style requests answered by the service worker cache${network.length ? ': ' + network.slice(0, 5).map((r) => r.url).join(', ') : ''}`);
  const failed = requests.filter((r) => r.failed && r.failed !== 'net::ERR_ABORTED' && !r.url.endsWith('/local-map/nothing.pmtiles')); // that one is meant to fail
  check(failed.length === 0, `no failed requests (other than cancellations)${failed.length ? ': ' + failed.slice(0, 5).map((r) => `${r.url} ${r.failed}`).join(', ') : ''}`);
  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
  await ctx.close();

  // Geolocation denied → clear error message
  ctx = await launch({ offline: true, permissions: [] });
  page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.goto(`${ORIGIN}/?debug`);
  await waitForMapIdle(page);
  await page.locator('.locate').click();
  const toast = await page.locator('.toast').textContent({ timeout: 10_000 }).catch(() => '');
  check(/Location access is turned off/.test(toast), `denied permission → "${toast.slice(0, 60)}…"`);
  await page.screenshot({ path: join(OUT, 'location-denied-390.png') });
  // Landscape
  await page.setViewportSize({ width: 844, height: 390 });
  await waitForMapIdle(page);
  await page.screenshot({ path: join(OUT, 'landscape-844x390.png') });
  await ctx.close();

  // Desktop
  ctx = await chromium.launchPersistentContext(PROFILE, { offline: true, viewport: { width: 1440, height: 900 }, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.goto(`${ORIGIN}/?debug`);
  await waitForMapIdle(page);
  await page.screenshot({ path: join(OUT, 'desktop-1440.png') });
  await ctx.close();

  console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll offline checks passed');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
