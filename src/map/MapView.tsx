import { useEffect, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { Map as MlMap, ErrorEvent as MlErrorEvent } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MAX_BOUNDS, MAX_ZOOM, MIN_ZOOM, UK_BOUNDS } from '../config';
import type { DataSource, LayerArchives } from './dataSource';
import { addOverlays } from './overlays';
import { provideFlags } from './flags';
import { buildStyle } from './style';
import { BASE } from '../config';
import { mapPadding } from './padding';
import { setupTerrain, type Terrain } from './terrain';
import { lastKnownPosition } from '../geo/useGeolocation';

// Bundled locally (no CDN). MapLibre 6 ships a self-contained module worker.
maplibregl.setWorkerUrl(workerUrl);

let seq = 0;

/** A MapLibre protocol serving one layer's tiles from its archives; returns its URL template. */
function serveLayer(name: string, layer: LayerArchives): { url: string; dispose: () => void } {
  const scheme = `contour-${name}-${++seq}`;
  maplibregl.addProtocol(scheme, async (params, ac) => {
    const [z, x, y] = params.url.slice(scheme.length + 3).split('/').map(Number);
    // No tile (sea far offshore, or a region not downloaded): an empty tile, not an error.
    return { data: (await layer.tile(z, x, y, ac.signal)) ?? new ArrayBuffer(0) };
  });
  return { url: `${scheme}://{z}/{x}/{y}`, dispose: () => maplibregl.removeProtocol(scheme) };
}

interface Props {
  data: DataSource;
  onReady: (map: MlMap, info: { sourceMode: DataSource['via']; terrain: Terrain | null }) => void;
  onDataError: (message: string) => void;
}

/** Renders the map from its data source (on the device, or online). Owns the MapLibre instance. */
export function MapView({ data, onReady, onDataError }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const callbacks = useRef({ onReady, onDataError });
  callbacks.current = { onReady, onDataError };

  useEffect(() => {
    let disposed = false;
    let map: MlMap | null = null;
    let terrain: Terrain | null = null;
    let ro: ResizeObserver | null = null;

    const served: { url: string; dispose: () => void }[] = [];
    const base = serveLayer('base', data.base);
    served.push(base);
    const outdoor = data.outdoor ? serveLayer('outdoor', data.outdoor) : null;
    if (outdoor) served.push(outdoor);

    void (async () => {
      const [baseZ, outdoorZ] = await Promise.all([
        data.base.zooms().catch(() => ({ min: 0, max: 14 })),
        data.outdoor?.zooms().catch(() => ({ min: 0, max: 14 })) ?? { min: 0, max: 14 },
      ]);
      terrain = await setupTerrain(data.terrain).catch((e) => {
        console.error('Terrain data unavailable', e);
        return null;
      });
      if (disposed) {
        terrain?.dispose();
        return;
      }
      map = create(terrain, { base: base.url, baseMaxZoom: baseZ.max, outdoor: outdoor?.url ?? null, outdoorMaxZoom: outdoorZ.max });
    })();

    function create(terrain: Terrain | null, tiles: Parameters<typeof buildStyle>[1]['tiles']): MlMap {
      const last = lastKnownPosition();
      const map = new maplibregl.Map({
        container: containerRef.current!,
        style: buildStyle(window.location.origin + BASE.replace(/\/$/, ''), { tiles, terrain }),
        // Open where the walker was last seen; GPS then moves the view to them.
        ...(last ? { center: [last.lng, last.lat] as [number, number], zoom: 13 } : { bounds: UK_BOUNDS, fitBoundsOptions: { padding: mapPadding() } }),
        maxBounds: MAX_BOUNDS,
        minZoom: MIN_ZOOM,
        maxZoom: MAX_ZOOM,
        // Mobile GPU budget: a DPR of 2 is visually indistinguishable on a 3x iPhone for
        // vector maps and saves over half the fragment work.
        pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
        maxPitch: 0,
        pitchWithRotate: false,
        touchPitch: false,
        // North always up: no rotating by right-drag, two-finger twist or keyboard.
        dragRotate: false,
        bearing: 0,
        fadeDuration: 150,
        refreshExpiredTiles: false,
        cancelPendingTileRequestsWhileZooming: true,
        localIdeographFontFamily: 'sans-serif',
        attributionControl: false, // a plain credits line is drawn instead (see .credits)
        // Fonts, sprite and tiles are all local, so there is nothing to "cooperate" over.
        cooperativeGestures: false,
      });
      map.touchZoomRotate.disableRotation();
      map.keyboard.disableRotation();
      // Hard lock: whatever turns the map (a gesture the handlers miss), put north back up.
      map.on('rotate', () => {
        if (map.getBearing() !== 0) map.setBearing(0);
      });
      provideFlags(map);

      let reportedError = false;
      map.on('error', (e: MlErrorEvent) => {
        const msg = e.error?.message ?? String(e.error);
        console.error('Map error', e.error);
        // Archive read failures mean the on-device data is no longer usable.
        if (!reportedError && /not installed|could not be read|Bad response code|wrong magic|PMTiles/i.test(msg)) {
          reportedError = true;
          callbacks.current.onDataError(msg);
        }
      });

      // Exposed for automated tests / debugging only (?debug in the URL).
      if (import.meta.env.DEV || new URLSearchParams(window.location.search).has('debug')) {
        (window as unknown as { __contourMap: MlMap }).__contourMap = map;
      }

      map.once('load', () => {
        addOverlays(map);
        mapRef.current = map;
        callbacks.current.onReady(map, { sourceMode: data.via, terrain });
      });

      // Keep the canvas sized correctly through orientation changes and iOS toolbar resizes.
      ro = new ResizeObserver(() => map.resize());
      ro.observe(containerRef.current!);
      return map;
    }

    return () => {
      disposed = true;
      mapRef.current = null;
      ro?.disconnect();
      map?.remove();
      terrain?.dispose();
      served.forEach((s) => s.dispose());
    };
  }, [data]);

  return (
    <>
      <div ref={containerRef} className="map" role="application" aria-label="Map of the United Kingdom" />
      {/* The data licences (ODbL, OGL, Copernicus) require visible credit; no button, just text. */}
      <p className="credits">© OpenStreetMap · OS · Natural England · NRW · Copernicus · Rights of way are not legal maps</p>
    </>
  );
}
