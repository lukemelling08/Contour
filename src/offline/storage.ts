export interface StorageInfo {
  /** true if the browser promised not to evict this origin's data under storage pressure. */
  persisted: boolean | null;
  quota: number | null;
  usage: number | null;
}

export async function getStorageInfo(): Promise<StorageInfo> {
  const s = navigator.storage;
  const persisted = s?.persisted ? await s.persisted().catch(() => null) : null;
  const est = s?.estimate ? await s.estimate().catch(() => null) : null;
  return { persisted, quota: est?.quota ?? null, usage: est?.usage ?? null };
}

/** Asks for persistent storage. Chrome decides silently; Safari grants it to home-screen apps. */
export async function requestPersistentStorage(): Promise<boolean | null> {
  if (!navigator.storage?.persist) return null;
  try {
    return await navigator.storage.persist();
  } catch {
    return null;
  }
}

/** Whether there is (probably) room for `bytes` more data. null = the browser won't say. */
export function hasRoomFor(info: StorageInfo, bytes: number): boolean | null {
  if (info.quota == null || info.usage == null) return null;
  return info.quota - info.usage > bytes * 1.02;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
}

export const isStandalone = (): boolean =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

export const isIOS = (): boolean =>
  /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
