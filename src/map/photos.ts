/**
 * Photos for tap popups. First from the offline pack downloaded with the map
 * (uk.photos.bin: highlights, bothies and huts, summits with their own Wikipedia article);
 * otherwise, when online, looked up from Wikimedia:
 * 1. a named place (summit, bothy, waterfall…) uses the lead image of the Wikipedia article
 *    with that name close by;
 * 2. otherwise, or when there is no such article, the nearest geotagged photo on Wikimedia
 *    Commons within a short distance.
 * Each photo links to its Commons/Wikipedia file page, which carries its author and licence.
 */
import { getFile, getMapDir } from '../offline/opfs';
import type { InstalledRecord } from '../offline/types';

export interface Photo {
  src: string;
  /** file page with the author and licence */
  credit: string;
  /** author and licence, for photos shipped offline (shown as text, as links need a connection) */
  by?: string;
  licence?: string;
}

// ------------------------------------------------------------------ offline pack (uk.photos.bin)
interface PackEntry { k: string; n: string; a: number; o: number; s: number; l: number; by: string; lic: string; url: string }
interface Pack { file: File; base: number; entries: (PackEntry & { key: string })[] }

let pack: Promise<Pack | null> = Promise.resolve(null);
const urls = new Map<PackEntry, string>();

/** Opens the photo pack installed with the map (if this map version has one). */
export function openOfflinePhotos(installed: InstalledRecord | null): void {
  const name = installed?.files.photos?.name;
  if (name === loadedName) return;
  loadedName = name;
  pack = !name
    ? Promise.resolve(null)
    : (async () => {
        try {
          const dir = await getMapDir(false);
          const file = dir && (await getFile(dir, name));
          if (!file) return null;
          const n = new DataView(await file.slice(0, 4).arrayBuffer()).getUint32(0, true);
          const head = JSON.parse(await file.slice(4, 4 + n).text()) as { photos: PackEntry[] };
          return { file, base: 4 + n, entries: head.photos.map((e) => ({ ...e, key: norm(e.n) })) };
        } catch {
          return null;
        }
      })();
}
let loadedName: string | undefined;

const near = (e: PackEntry, lat: number, lng: number, m: number) =>
  Math.abs(e.a - lat) * 111_320 < m && Math.abs(e.o - lng) * 111_320 * Math.cos((lat * Math.PI) / 180) < m;

async function fromPack(lat: number, lng: number, name?: string): Promise<Photo | null> {
  const p = await pack;
  if (!p || !name) return null;
  const key = norm(name);
  const e = p.entries.find((x) => x.key === key && near(x, lat, lng, 1500));
  if (!e) return null;
  let src = urls.get(e);
  if (!src) {
    src = URL.createObjectURL(p.file.slice(p.base + e.s, p.base + e.s + e.l, 'image/jpeg'));
    urls.set(e, src);
  }
  return { src, credit: e.url, by: e.by, licence: e.lic };
}

const cache = new Map<string, Promise<Photo | null>>();
const WIDTH = 480;

const norm = (s: string) =>
  s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\(.*?\)/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

async function api(host: string, params: Record<string, string>, signal?: AbortSignal) {
  const q = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', origin: '*', ...params });
  const res = await fetch(`https://${host}/w/api.php?${q}`, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** The Wikipedia article named like this place, within a few km, and its lead image. */
async function fromWikipedia(name: string, lat: number, lng: number): Promise<Photo | null> {
  const data = await api('en.wikipedia.org', {
    generator: 'geosearch',
    ggscoord: `${lat}|${lng}`,
    ggsradius: '4000',
    ggslimit: '30',
    prop: 'pageimages',
    piprop: 'thumbnail|name',
    pithumbsize: String(WIDTH),
  });
  const want = norm(name);
  if (want.length < 3) return null;
  for (const p of (data.query?.pages ?? []) as { title: string; thumbnail?: { source: string }; pageimage?: string }[]) {
    const t = norm(p.title);
    if (!p.thumbnail || !p.pageimage) continue;
    if (t === want || t.startsWith(`${want} `) || want.startsWith(`${t} `)) {
      return { src: p.thumbnail.source, credit: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(p.pageimage)}` };
    }
  }
  return null;
}

/** The nearest geotagged photo on Wikimedia Commons within `radius` metres. */
async function fromCommons(lat: number, lng: number, radius: number): Promise<Photo | null> {
  const data = await api('commons.wikimedia.org', {
    generator: 'geosearch',
    ggsnamespace: '6',
    ggscoord: `${lat}|${lng}`,
    ggsradius: String(radius),
    ggslimit: '10',
    prop: 'imageinfo',
    iiprop: 'url|mime',
    iiurlwidth: String(WIDTH),
  });
  const pages = ((data.query?.pages ?? []) as { index?: number; imageinfo?: { thumburl?: string; mime?: string; descriptionurl?: string }[] }[])
    .filter((p) => p.imageinfo?.[0]?.mime === 'image/jpeg' && p.imageinfo[0].thumburl)
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0)); // geosearch order: nearest first
  const info = pages[0]?.imageinfo?.[0];
  return info ? { src: info.thumburl!, credit: info.descriptionurl ?? 'https://commons.wikimedia.org' } : null;
}

/**
 * A photo of this place, or null: from the offline pack first, then (when `online`) from
 * Wikimedia. Never throws; online results are remembered for the session.
 */
export async function findPhoto(lat: number, lng: number, name: string | undefined, online: boolean): Promise<Photo | null> {
  const offline = await fromPack(lat, lng, name);
  if (offline || !online) return offline;
  return findOnline(lat, lng, name);
}

function findOnline(lat: number, lng: number, name?: string): Promise<Photo | null> {
  const key = `${name ?? ''}|${lat.toFixed(4)},${lng.toFixed(4)}`;
  let p = cache.get(key);
  if (!p) {
    p = (async () => {
      try {
        return (name ? await fromWikipedia(name, lat, lng) : null) ?? (await fromCommons(lat, lng, name ? 600 : 250));
      } catch {
        return null;
      }
    })();
    cache.set(key, p);
  }
  return p;
}
