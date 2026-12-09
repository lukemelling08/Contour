import { useEffect, useState } from 'react';

interface NetInfo extends EventTarget {
  type?: string;
  effectiveType?: string;
  saveData?: boolean;
}

/**
 * True when online over Wi-Fi (or a wired link). Browsers that do not say what kind of
 * connection they have (Safari, Firefox) count as Wi-Fi when online and not in data-saver mode,
 * since there is no way to tell; Chrome on Android reports the real type.
 */
export function useWifi(online: boolean): boolean {
  const conn = (navigator as Navigator & { connection?: NetInfo }).connection;
  const read = () => {
    if (!online) return false;
    if (!conn) return true;
    if (conn.saveData) return false;
    if (conn.type) return conn.type === 'wifi' || conn.type === 'ethernet';
    return conn.effectiveType ? conn.effectiveType === '4g' : true;
  };
  const [wifi, setWifi] = useState(read);
  useEffect(() => {
    setWifi(read());
    if (!conn) return;
    const on = () => setWifi(read());
    conn.addEventListener('change', on);
    return () => conn.removeEventListener('change', on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online, conn]);
  return wifi;
}
