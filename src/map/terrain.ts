/**
 * Elevation for hill shading and contour lines, read from the terrain archives
 * (on the device, or the map server in online mode) (Copernicus GLO-30, Terrarium-encoded WebP tiles inside a PMTiles file).
 *
 * Nothing here can reach the network: tiles come from OPFS through a pmtiles FileSource,
 * and are handed to MapLibre (raster-dem) and maplibre-contour (isolines) via custom
 * protocols. maplibre-contour runs in this thread with its tile fetcher replaced, so it
 * never issues an HTTP request.
 */
import * as maplibregl from 'maplibre-gl';
import mlcontour from 'maplibre-contour';
import { TERRAIN_MAXZOOM } from '../config';
import type { LayerArchives } from './dataSource';

export interface Terrain {
  /** raster-dem tile URL template for hill shading */
  demTiles: string;
  /** vector tile URL template for contour lines (layer "contours": ele, level) */
  contourTiles: string;
  /** Ground height in metres at a point, or null outside the terrain coverage. */
  elevation: (lng: number, lat: number) => Promise<number | null>;
  dispose: () => void;
}

/**
 * Minor/major contour interval (metres) by zoom. Contours are traced on the main thread,
 * so they start only once zoomed in (z10) and stay coarse until zoomed in a lot: the
 * full 10 m detail arrives at z14.
 */
const THRESHOLDS = { 10: [100, 500], 11: [50, 250], 12: [50, 250], 13: [20, 100], 14: [10, 50] };

let seq = 0;

/** maplibre-contour's tile fetcher hook (LocalDemManager.getTile; not exported by the package). */
type GetTile = (url: string, ac: AbortController) => Promise<{ data: Blob }>;

class MissingTile extends Error {
  readonly status = 404;
}

/** A sea-level Terrarium tile (R=128, G=0, B=0), for hill shading outside the coverage. */
let flatTile: Promise<ArrayBuffer> | null = null;
function getFlatTile(): Promise<ArrayBuffer> {
  flatTile ??= (async () => {
    const c = new OffscreenCanvas(512, 512);
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = 'rgb(128,0,0)';
    ctx.fillRect(0, 0, 512, 512);
    return (await c.convertToBlob({ type: 'image/png' })).arrayBuffer();
  })();
  return flatTile;
}

export async function setupTerrain(archive: LayerArchives | null): Promise<Terrain | null> {
  if (!archive) return null;
  await archive.zooms(); // fail early on damaged files

  const id = `terrain${++seq}`;
  const readTile = async (z: number, x: number, y: number, signal?: AbortSignal) => {
    if (z > TERRAIN_MAXZOOM) return undefined;
    return archive.tile(z, x, y, signal);
  };

  // Hill shading: raster-dem tiles, sea level where there is no data.
  const demProtocol = `${id}-dem`;
  maplibregl.addProtocol(demProtocol, async (params, ac) => {
    const [z, x, y] = params.url.slice(demProtocol.length + 3).split('/').map(Number);
    const data = (await readTile(z, x, y, ac.signal)) ?? (await getFlatTile());
    return { data };
  });

  // Contours: maplibre-contour in this thread, its fetcher replaced by an OPFS read.
  const dem = new mlcontour.DemSource({
    url: `${id}://{z}/{x}/{y}`,
    id,
    encoding: 'terrarium',
    minzoom: 5,
    maxzoom: TERRAIN_MAXZOOM,
    sparse: true,
    worker: false,
    cacheSize: 64,
  });
  (dem.manager as unknown as { getTile: GetTile }).getTile = async (url, ac) => {
    const [z, x, y] = url.slice(id.length + 3).split('/').map(Number);
    const data = await readTile(z, x, y, ac.signal);
    if (!data) throw new MissingTile(`No terrain at ${z}/${x}/${y}`);
    return { data: new Blob([data], { type: 'image/webp' }) };
  };
  maplibregl.addProtocol(dem.contourProtocolId, async (params, ac) => {
    try {
      return await dem.contourProtocolV4(params, ac);
    } catch (e) {
      // Sea and areas outside the UK: an empty tile, not an error.
      if ((e as { status?: number })?.status === 404 || e instanceof MissingTile) return { data: new ArrayBuffer(0) };
      throw e;
    }
  });

  return {
    demTiles: `${demProtocol}://{z}/{x}/{y}`,
    contourTiles: dem.contourProtocolUrl({
      thresholds: THRESHOLDS,
      elevationKey: 'ele',
      levelKey: 'level',
      contourLayer: 'contours',
      overzoom: 1,
    }),
    elevation: async (lng, lat) => {
      const z = TERRAIN_MAXZOOM;
      const n = 2 ** z;
      const fx = ((lng + 180) / 360) * n;
      const latR = (lat * Math.PI) / 180;
      const fy = ((1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2) * n;
      const x = Math.floor(fx);
      const y = Math.floor(fy);
      try {
        const tile = await dem.getDemTile(z, x, y);
        const px = Math.min(tile.width - 1, Math.floor((fx - x) * tile.width));
        const py = Math.min(tile.height - 1, Math.floor((fy - y) * tile.height));
        return Math.round(tile.data[py * tile.width + px]);
      } catch {
        return null;
      }
    },
    dispose: () => {
      maplibregl.removeProtocol(demProtocol);
      maplibregl.removeProtocol(dem.contourProtocolId);
    },
  };
}
