import { useEffect, useState } from 'react';
import { INSTALL_SOURCE } from '../config';

/**
 * Online/offline detection. `navigator.onLine` only knows whether a network interface is
 * up (it stays true on Wi-Fi without internet), so "online" is confirmed with a tiny
 * no-store request to the app's own server whenever the browser reports a change and
 * periodically while the app is visible. The service worker never answers /data/,
 * so this probe always reflects the real network.
 */
export function useConnectivity(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;

    const probe = async () => {
      if (!navigator.onLine) {
        if (!cancelled) setOnline(false);
        return;
      }
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 5000);
      try {
        const res = await fetch(INSTALL_SOURCE.manifestUrl, { method: 'HEAD', cache: 'no-store', signal: ctl.signal });
        if (!cancelled) setOnline(res.ok || res.status < 500);
      } catch {
        if (!cancelled) setOnline(false);
      } finally {
        clearTimeout(t);
      }
    };

    const schedule = () => {
      clearInterval(timer);
      if (document.visibilityState === 'visible') timer = window.setInterval(probe, 30_000);
    };
    const onVisibility = () => {
      schedule();
      if (document.visibilityState === 'visible') void probe();
    };
    const onOffline = () => setOnline(false);

    window.addEventListener('online', probe);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibility);
    void probe();
    schedule();
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener('online', probe);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return online;
}
