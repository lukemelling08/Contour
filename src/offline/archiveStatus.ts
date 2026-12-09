import { INSTALL_SOURCE } from '../config';
import { getFile, getMapDir, hasPmtilesHeader, opfsSupported, readInstalled, readPending } from './opfs';
import { fileKey, filesFor, keyLayer, opfsName, type ArchiveManifest, type ArchiveStatus, type InstalledRecord } from './types';

const LABEL: Record<string, string> = { base: 'base map', outdoor: 'outdoor layer', terrain: 'terrain', places: 'search index', photos: 'offline photos' };

/**
 * Fast start-up check of the on-device map (no hashing: that is the explicit "Verify"
 * action). Detects missing, partially downloaded, truncated and foreign files.
 */
export async function inspectArchive(): Promise<ArchiveStatus> {
  if (!opfsSupported()) {
    return { kind: 'unsupported', reason: 'This browser has no Origin Private File System, so the map cannot be stored on this device. Use Safari 17+, Chrome or Edge.' };
  }
  if (!window.isSecureContext) {
    return { kind: 'unsupported', reason: 'Offline storage needs a secure (HTTPS) connection. Open the app over HTTPS or on localhost.' };
  }
  let dir: FileSystemDirectoryHandle | null;
  try {
    dir = await getMapDir(false);
  } catch (e) {
    return { kind: 'unsupported', reason: `On-device storage is unavailable (${(e as Error).message}). Private browsing modes often block it.` };
  }
  if (!dir) return { kind: 'missing' };

  const installed = await readInstalled(dir);
  const pending = await readPending(dir);
  if (pending && pending.manifest?.files) {
    // A download (fresh install or update) was interrupted.
    let done = 0;
    let total = 0;
    for (const f of filesFor(pending.manifest, pending.regions)) {
      const have = installed?.files[fileKey(f)];
      total += f.bytes;
      if (have && have.sha256 === f.sha256) done += f.bytes;
      else done += Math.min((await getFile(dir, opfsName(f)))?.size ?? 0, f.bytes);
    }
    if (!installed) return { kind: 'partial', pending, bytesDone: done, bytesTotal: total };
  }
  if (installed) {
    const reason = await checkInstalled(dir, installed);
    if (!reason) return { kind: 'ready', installed };
    return { kind: 'corrupt', reason, installed };
  }
  return { kind: 'missing' };
}

async function checkInstalled(dir: FileSystemDirectoryHandle, rec: InstalledRecord): Promise<string | null> {
  if (!Object.keys(rec.files).some((k) => keyLayer(k) === 'base')) return 'The base map is missing from the installation record.';
  for (const [key, f] of Object.entries(rec.files)) {
    const file = await getFile(dir, f.name);
    const label = LABEL[keyLayer(key)] ?? key;
    if (!file) return `The ${label} file is missing from device storage (the browser may have evicted it).`;
    if (file.size !== f.bytes) return `The ${label} is incomplete (${file.size.toLocaleString()} of ${f.bytes.toLocaleString()} bytes).`;
    if (f.name.endsWith('.pmtiles') && !(await hasPmtilesHeader(file))) return `The ${label} is damaged (invalid PMTiles header).`;
  }
  return null;
}

/** Returns the server's manifest if it differs from what is installed. Never throws. */
export async function fetchNewerManifest(installed: InstalledRecord | null): Promise<ArchiveManifest | null> {
  try {
    const res = await fetch(INSTALL_SOURCE.manifestUrl, { cache: 'no-store' });
    if (!res.ok) return null;
    const m = (await res.json()) as ArchiveManifest;
    if (!m.files) return null;
    return !installed || m.version !== installed.version ? m : null;
  } catch {
    return null;
  }
}

/**
 * Bytes still to download to move from `installed` to `manifest` for these regions
 * (default: the regions installed, else all). Unchanged files are kept.
 */
export function bytesToDownload(manifest: ArchiveManifest, installed: InstalledRecord | null, regions = installed?.regions): number {
  return filesFor(manifest, manifest.regions ? regions : undefined).reduce((n, f) => n + (installed?.files[fileKey(f)]?.sha256 === f.sha256 ? 0 : f.bytes), 0);
}
