/**
 * Where the map's data comes from, as one seamless map however it is split:
 *  - local: the files installed on this device (one per region per layer), read through
 *    the service worker or straight from OPFS;
 *  - online: the same files on the map server, read tile by tile over the network
 *    ("online mode": nothing downloaded).
 * Each layer (base map, outdoor layer, terrain) is a set of PMTiles archives; a tile is
 * read from the first archive that covers it.
 */
import { FetchSource, PMTiles, type Header } from 'pmtiles';
import { INSTALL_SOURCE } from '../config';
import { getFile, getMapDir } from '../offline/opfs';
import { layerFiles, type ArchiveManifest, type DataFileId, type InstalledRecord } from '../offline/types';
import { LocalArchiveSource } from './archiveSource';

/** Region files' headers carry the region's outline bounds; tiles reach a little past them. */
const MARGIN = 0.3;

export class LayerArchives {
  private readonly headers: Promise<(Header | null)[]>;

  constructor(readonly archives: PMTiles[]) {
    this.headers = Promise.all(archives.map((a) => a.getHeader().catch(() => null)));
  }

  /** The zoom range the layer has data for. */
  async zooms(): Promise<{ min: number; max: number }> {
    const hs = (await this.headers).filter((h): h is Header => !!h);
    if (!hs.length) throw new Error('No readable map files.');
    return { min: Math.min(...hs.map((h) => h.minZoom)), max: Math.max(...hs.map((h) => h.maxZoom)) };
  }

  /** The tile's (decompressed) bytes, or undefined where no archive has it. */
  async tile(z: number, x: number, y: number, signal?: AbortSignal): Promise<ArrayBuffer | undefined> {
    const hs = await this.headers;
    const n = 2 ** z;
    const w = (x / n) * 360 - 180;
    const e = ((x + 1) / n) * 360 - 180;
    const north = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
    const south = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 1)) / n))) * 180) / Math.PI;
    for (let i = 0; i < this.archives.length; i++) {
      const h = hs[i];
      if (!h || z < h.minZoom || z > h.maxZoom) continue;
      if (e < h.minLon - MARGIN || w > h.maxLon + MARGIN || north < h.minLat - MARGIN || south > h.maxLat + MARGIN) continue;
      const r = await this.archives[i].getZxy(z, x, y, signal);
      if (r) return r.data;
    }
    return undefined;
  }
}

export interface DataSource {
  /** changes whenever the data does (the map is rebuilt) */
  key: string;
  via: 'sw' | 'opfs' | 'online';
  installed: InstalledRecord | null;
  base: LayerArchives;
  outdoor: LayerArchives | null;
  terrain: LayerArchives | null;
  /** the search index (JSON text) */
  places: () => Promise<string>;
}

/** The map installed on this device. */
export function localData(installed: InstalledRecord): DataSource {
  const layer = (id: DataFileId) => {
    const files = layerFiles(installed, id);
    return files.length ? new LayerArchives(files.map((f) => new PMTiles(new LocalArchiveSource(f)))) : null;
  };
  const probe = layerFiles(installed, 'base')[0];
  return {
    key: `local:${installed.version}:${(installed.regions ?? []).join(',')}`,
    via: probe ? new LocalArchiveSource(probe).mode : 'opfs',
    installed,
    base: layer('base')!,
    outdoor: layer('outdoor'),
    terrain: layer('terrain'),
    places: async () => {
      const name = installed.files.places?.name;
      const dir = await getMapDir(false);
      const file = name && dir && (await getFile(dir, name));
      if (!file) throw new Error('The search index is missing from device storage.');
      return file.text();
    },
  };
}

/** The whole UK, read from the map server as needed (nothing stored). */
export function onlineData(manifest: ArchiveManifest): DataSource {
  const layer = (id: DataFileId) => {
    const files = manifest.files.filter((f) => f.id === id);
    return files.length ? new LayerArchives(files.map((f) => new PMTiles(new FetchSource(INSTALL_SOURCE.fileUrl(f.file))))) : null;
  };
  const places = manifest.files.find((f) => f.id === 'places');
  return {
    key: `online:${manifest.version}`,
    via: 'online',
    installed: null,
    base: layer('base')!,
    outdoor: layer('outdoor'),
    terrain: layer('terrain'),
    places: async () => {
      if (!places) throw new Error('This map has no search index.');
      const res = await fetch(INSTALL_SOURCE.fileUrl(places.file));
      if (!res.ok) throw new Error(`Search index unavailable (HTTP ${res.status}).`);
      return res.text();
    },
  };
}
