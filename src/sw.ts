/// <reference lib="webworker" />
/**
 * Contour service worker.
 *
 * 1. Precaches the app shell and every map style asset (fonts, sprites, icons) so the
 *    app starts with no network.
 * 2. Serves the on-device map files (one per layer per region) from the Origin Private
 *    File System at the virtual URLs /local-map/<file name>, honouring the HTTP Range
 *    requests PMTiles relies on. They never reach the network (404 when not installed).
 */
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { getFile, getMapDir, readInstalled } from './offline/opfs';
import type { InstalledRecord } from './offline/types';

declare const self: ServiceWorkerGlobalScope;

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

self.addEventListener('install', () => void self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

// ---------------------------------------------------------------- local map files
interface Opened {
  record: InstalledRecord;
  /** installed files by their OPFS name, with their record entry */
  files: Map<string, { file: File; sha256: string }>;
}
let openedPromise: Promise<Opened | null> | null = null;

async function openInstalled(): Promise<Opened | null> {
  const dir = await getMapDir(false);
  if (!dir) return null;
  const record = await readInstalled(dir);
  if (!record) return null;
  const files: Opened['files'] = new Map();
  for (const f of Object.values(record.files)) {
    if (!f.name.endsWith('.pmtiles')) continue;
    const file = await getFile(dir, f.name);
    if (file && file.size === f.bytes) files.set(f.name, { file, sha256: f.sha256 });
  }
  return { record, files };
}

function getInstalled(): Promise<Opened | null> {
  openedPromise ??= openInstalled().catch(() => null);
  return openedPromise;
}

self.addEventListener('message', (e) => {
  if (e.data?.type === 'archive-changed') openedPromise = null;
});

const notInstalled = (what: string) =>
  new Response(`${what} is not installed on this device.`, {
    status: 404,
    headers: { 'Content-Type': 'text/plain', 'X-Contour-Local': 'missing', 'Cache-Control': 'no-store' },
  });

function parseRange(header: string, size: number): { start: number; end: number } | 'invalid' {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return 'invalid';
  let start: number;
  let end: number;
  if (m[1] === '') {
    // suffix range: last N bytes
    const n = Number(m[2]);
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || start > end) return 'invalid';
  return { start, end };
}

async function serveArchive(request: Request, name: string): Promise<Response> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const opened = await getInstalled();
    const entry = opened?.files.get(name);
    if (!opened || !entry) return notInstalled(`Map file ${name}`);
    const { file } = entry;
    const size = file.size;
    const common = {
      'Accept-Ranges': 'bytes',
      'Content-Type': 'application/octet-stream',
      'Cache-Control': 'no-store',
      ETag: `"${entry.sha256.slice(0, 16)}"`,
      'X-Contour-Local': 'opfs',
    };
    try {
      const rangeHeader = request.headers.get('Range');
      if (!rangeHeader) {
        if (request.method === 'HEAD') return new Response(null, { status: 200, headers: { ...common, 'Content-Length': String(size) } });
        return new Response(file, { status: 200, headers: { ...common, 'Content-Length': String(size) } });
      }
      const range = parseRange(rangeHeader, size);
      if (range === 'invalid') {
        return new Response(null, { status: 416, headers: { ...common, 'Content-Range': `bytes */${size}` } });
      }
      const body = request.method === 'HEAD' ? null : await file.slice(range.start, range.end + 1).arrayBuffer();
      return new Response(body, {
        status: 206,
        headers: {
          ...common,
          'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
          'Content-Length': String(range.end - range.start + 1),
        },
      });
    } catch {
      // The File snapshot went stale (map replaced or removed): reopen once.
      openedPromise = null;
    }
  }
  return new Response('UK map data could not be read from device storage.', {
    status: 503,
    headers: { 'Content-Type': 'text/plain', 'X-Contour-Local': 'unreadable', 'Cache-Control': 'no-store' },
  });
}

/** The path the app is served under, e.g. /Contour/ (the service worker sits at its root). */
const BASE_PATH = new URL(self.registration.scope).pathname;
const ARCHIVE_PATH = new RegExp(`^${BASE_PATH}local-map/([\\w.@-]+\\.pmtiles)$`);
const archiveId = (url: URL) => (url.origin === self.location.origin ? ARCHIVE_PATH.exec(url.pathname)?.[1] : undefined);
registerRoute(({ url }) => !!archiveId(url), ({ request, url }) => serveArchive(request, archiveId(url)!), 'GET');
registerRoute(({ url }) => !!archiveId(url), ({ request, url }) => serveArchive(request, archiveId(url)!), 'HEAD');


// Glyph ranges that were deliberately not shipped (scripts MapLibre draws with system
// fonts, or code points above U+FFFF such as emoji in POI names) get an empty glyph set
// instead of a network request. Precached ranges are matched first by precacheAndRoute.
registerRoute(
  ({ url }) => url.origin === self.location.origin && url.pathname.startsWith(`${BASE_PATH}map/fonts/`) && url.pathname.endsWith('.pbf'),
  async () => new Response(new Uint8Array(0), { status: 200, headers: { 'Content-Type': 'application/x-protobuf' } }),
);

// ---------------------------------------------------------------- app shell navigation
registerRoute(
  new NavigationRoute(createHandlerBoundToURL('index.html'), {
    denylist: [new RegExp(`^${BASE_PATH}data/`), new RegExp(`^${BASE_PATH}local-map/`)],
  }),
);
