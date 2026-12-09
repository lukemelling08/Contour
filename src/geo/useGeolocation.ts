import { useCallback, useEffect, useRef, useState } from 'react';

export interface Position {
  lng: number;
  lat: number;
  /** metres (95% confidence radius as reported by the device) */
  accuracy: number;
  timestamp: number;
}

export type GeoErrorKind = 'unsupported' | 'insecure' | 'denied' | 'unavailable' | 'timeout';

export interface GeoError {
  kind: GeoErrorKind;
  message: string;
}

export type GeoStatus = 'idle' | 'locating' | 'tracking' | 'error';

const MESSAGES: Record<GeoErrorKind, string> = {
  unsupported: 'This browser cannot provide your location.',
  insecure: 'Location needs a secure (HTTPS) connection.',
  denied: 'Location access is turned off for this app. Allow it in your browser or device settings (iPhone: Settings › Privacy & Security › Location Services).',
  unavailable: 'Your location is unavailable right now. GPS may have no signal — try moving to open sky.',
  timeout: 'Finding your location took too long. Check that Location Services are on and try again.',
};

const geoError = (kind: GeoErrorKind): GeoError => ({ kind, message: MESSAGES[kind] });

const LAST_KEY = 'contour:last-position';

/** Where the user was last seen, so the map can open there before GPS answers. */
export function lastKnownPosition(): { lng: number; lat: number } | null {
  try {
    const v = JSON.parse(localStorage.getItem(LAST_KEY) ?? 'null') as { lng?: unknown; lat?: unknown } | null;
    return v && typeof v.lng === 'number' && typeof v.lat === 'number' ? { lng: v.lng, lat: v.lat } : null;
  } catch {
    return null;
  }
}

/**
 * Wraps the Geolocation API. GPS works without internet; only the device's location
 * services and the user's permission are required. Watching continues until `stop`.
 */
export function useGeolocation() {
  const [status, setStatus] = useState<GeoStatus>('idle');
  const [position, setPosition] = useState<Position | null>(null);
  const [error, setError] = useState<GeoError | null>(null);
  const watchId = useRef<number | null>(null);

  const stop = useCallback(() => {
    if (watchId.current != null) navigator.geolocation.clearWatch(watchId.current);
    watchId.current = null;
    setStatus('idle');
  }, []);

  const start = useCallback(() => {
    setError(null);
    if (!('geolocation' in navigator)) {
      setStatus('error');
      setError(geoError('unsupported'));
      return;
    }
    if (!window.isSecureContext) {
      setStatus('error');
      setError(geoError('insecure'));
      return;
    }
    if (watchId.current != null) return; // already watching
    setStatus('locating');
    let lastSaved = 0;
    const accept = (p: GeolocationPosition) => {
      setPosition((prev) =>
        // A coarse quick fix must not replace a better GPS one that already arrived.
        prev && p.timestamp <= prev.timestamp ? prev : { lng: p.coords.longitude, lat: p.coords.latitude, accuracy: p.coords.accuracy, timestamp: p.timestamp },
      );
      setStatus('tracking');
      setError(null);
      if (Date.now() - lastSaved > 15_000) {
        lastSaved = Date.now();
        try {
          localStorage.setItem(LAST_KEY, JSON.stringify({ lng: p.coords.longitude, lat: p.coords.latitude }));
        } catch {
          /* storage full or blocked: not important */
        }
      }
    };
    // Quick first answer (recent or network-based fix) while GPS warms up.
    navigator.geolocation.getCurrentPosition(accept, () => {}, { enableHighAccuracy: false, maximumAge: 120_000, timeout: 4_000 });
    watchId.current = navigator.geolocation.watchPosition(
      accept,
      (err) => {
        const kind: GeoErrorKind = err.code === err.PERMISSION_DENIED ? 'denied' : err.code === err.TIMEOUT ? 'timeout' : 'unavailable';
        setError(geoError(kind));
        if (kind === 'denied') {
          if (watchId.current != null) navigator.geolocation.clearWatch(watchId.current);
          watchId.current = null;
          setStatus('error');
        } else {
          // Transient (no fix / timeout): keep watching, but surface the problem.
          setStatus((s) => (s === 'tracking' ? 'tracking' : 'error'));
        }
      },
      // maximumAge 0: every update is a fresh fix, so the dot keeps up with walking.
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 },
    );
  }, []);

  useEffect(() => () => {
    if (watchId.current != null) navigator.geolocation.clearWatch(watchId.current);
  }, []);

  return { status, position, error, start, stop, clearError: () => setError(null) };
}
