import type { LngLatBoundsLike } from 'maplibre-gl';

/** Where the app downloads the map data from during installation (same origin as the app). */
export const INSTALL_SOURCE = {
  manifestUrl: '/data/uk.manifest.json',
  fileUrl: (file: string) => `/data/${file}`,
} as const;

/**
 * Virtual URLs that only the service worker answers, from on-device storage. Nothing
 * exists at these paths on the server, so they can never silently reach the network.
 */
export const localArchiveUrl = (name: string) => `/local-map/${name}`;
export const TERRAIN_MAXZOOM = 11;

/** File names inside the Origin Private File System (OPFS). */
export const OPFS = {
  dir: 'map',
  /** Written last, only after a download has been fully verified. */
  installed: 'installed.json',
  /** Tracks an in-progress (resumable) download. */
  pending: 'pending.json',
} as const;

/** Great Britain + Northern Ireland, including Scilly, Shetland and the Channel approaches. */
export const UK_BOUNDS: LngLatBoundsLike = [
  [-8.2, 49.86],
  [1.77, 60.86],
];

/** Panning limit: a margin around the archive's coverage. */
export const MAX_BOUNDS: LngLatBoundsLike = [
  [-16, 47.5],
  [8, 63],
];

export const MIN_ZOOM = 3.5;
export const MAX_ZOOM = 19;
