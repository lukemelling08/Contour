#!/usr/bin/env node
/**
 * Tests incomplete / missing / damaged map-data detection in a real (headless) Chromium:
 *  1. Start an install, close the browser part-way through, reopen: the app must report an
 *     incomplete download, resume from the saved bytes, and finish with a verified archive.
 *  2. Truncate the installed archive in OPFS: the app must report the map as damaged.
 *  3. Delete all OPFS data: the app must report the map as not installed.
 * Usage: npm run build && node scripts/test-integrity.mjs
 */
import { spawn } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PROFILE = join(ROOT, 'test-results', 'profile-integrity');
const PORT = 4178;
const ORIGIN = `http://localhost:${PORT}`;
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? '  ✔' : '  ✘'} ${msg}`); if (!ok) failures++; };

const server = spawn(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'], detached: true });
await new Promise((r) => server.stdout.on('data', (d) => d.toString().includes(String(PORT)) && r()));
const stop = () => { try { process.kill(-server.pid, 'SIGTERM'); } catch {} };

try {
  await rm(PROFILE, { recursive: true, force: true });
  const launch = () => chromium.launchPersistentContext(PROFILE, { viewport: { width: 390, height: 844 }, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const mapState = (page) => page.locator('.app').getAttribute('data-map');
  const waitReady = (page) => page.waitForFunction(() => document.querySelector('.app')?.dataset.map === 'ready', null, { timeout: 15 * 60_000, polling: 1000 });

  // 1. interrupted download → resume
  let ctx = await launch();
  let page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.goto(ORIGIN);
  await page.evaluate(() => navigator.serviceWorker.ready);
  // One region keeps the test quick.
  await page.getByRole('button', { name: /North East/ }).click();
  await page.locator('.pick__bar').click();
  // Close the app once roughly 15% has arrived.
  await page.waitForFunction(() => Number(document.querySelector('.pick__bar[role="progressbar"]')?.getAttribute('aria-valuenow') ?? 0) >= 15, null, { timeout: 120_000, polling: 200 });
  await ctx.close(); // app closed mid-download

  ctx = await launch();
  page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.goto(ORIGIN);
  await page.locator('text=Paused').waitFor({ timeout: 15_000 });
  const note = await page.locator('.pick__label').textContent();
  check(/Paused · [\d.]+ (MB|GB) left/.test(note), `reopened mid-download → "${note.trim()}"`);
  check((await mapState(page)) === 'partial', 'map state is "partial"');
  await page.getByRole('button', { name: /Resume download/ }).click();
  await page.locator('.pick__label').getByText(/Checking saved|Downloading/).first().waitFor({ timeout: 30_000 });
  await waitReady(page);
  check(true, 'resumed download completed and passed SHA-256 verification');

  // 2. damaged archive (truncated, e.g. by storage pressure or a torn write)
  await page.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('map');
    for await (const [name, h] of dir.entries()) {
      if (name.startsWith('base-') && name.endsWith('.pmtiles')) {
        const w = await h.createWritable({ keepExistingData: true });
        await w.truncate(1_000_000);
        await w.close();
      }
    }
  });
  await page.reload();
  await page.locator('text=Map damaged').waitFor({ timeout: 15_000 });
  check((await mapState(page)) === 'corrupt', 'truncated base map → "corrupt" with a repair option');
  check(await page.getByRole('button', { name: /Repair the map/ }).isVisible(), '"Repair" offered');

  // 2b. repair downloads only the damaged file (the outdoor layer, terrain and index are kept)
  const before = await page.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('map');
    const out = {};
    for await (const [name, h] of dir.entries()) if (h.kind === 'file') out[name] = (await h.getFile()).lastModified;
    return out;
  });
  await page.getByRole('button', { name: /Repair the map/ }).click();
  await waitReady(page);
  const after = await page.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('map');
    const out = {};
    for await (const [name, h] of dir.entries()) if (h.kind === 'file') out[name] = (await h.getFile()).lastModified;
    return out;
  });
  const kept = Object.keys(before).filter((n) => !n.startsWith('base-') && n.includes('-') && after[n] === before[n]);
  check(kept.length === 3, `repair re-downloaded only the damaged base map; kept ${kept.join(', ')}`);

  // 2c. a missing file (e.g. evicted) is detected too
  await page.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('map');
    for await (const [name] of dir.entries()) if (name.startsWith('terrain-')) await dir.removeEntry(name);
  });
  await page.reload();
  await page.locator('text=The terrain file is missing').waitFor({ timeout: 15_000 });
  check((await mapState(page)) === 'corrupt', 'deleted terrain file → "corrupt"');

  // 3. data cleared entirely
  await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry('map', { recursive: true }));
  await page.reload();
  // The opening screen offers the download.
  await page.locator('.splash >> text=Choose regions').waitFor({ timeout: 15_000 });
  check((await mapState(page)) === 'missing', 'cleared storage → "missing"');
  await ctx.close();
} finally {
  stop();
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll integrity checks passed');
process.exit(failures ? 1 : 0);
