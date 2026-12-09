/**
 * Origin Private File System helpers. Runs in the page, the download worker and the
 * service worker, so it must only use APIs available in all three.
 */
import { OPFS } from '../config';
import type { ArchiveManifest, InstalledRecord, PendingRecord } from './types';

export const PMTILES_MAGIC = [0x50, 0x4d, 0x54, 0x69, 0x6c, 0x65, 0x73]; // "PMTiles"

export function opfsSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.storage && typeof navigator.storage.getDirectory === 'function';
}

export async function getMapDir(create = false): Promise<FileSystemDirectoryHandle | null> {
  const root = await navigator.storage.getDirectory();
  try {
    return await root.getDirectoryHandle(OPFS.dir, { create });
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}

export function isNotFound(e: unknown): boolean {
  return e instanceof DOMException && (e.name === 'NotFoundError' || e.name === 'TypeMismatchError');
}

export async function getFile(dir: FileSystemDirectoryHandle, name: string): Promise<File | null> {
  try {
    return await (await dir.getFileHandle(name)).getFile();
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}

export async function readJson<T>(dir: FileSystemDirectoryHandle, name: string): Promise<T | null> {
  const file = await getFile(dir, name);
  if (!file) return null;
  try {
    return JSON.parse(await file.text()) as T;
  } catch {
    return null; // a torn write is treated the same as a missing record
  }
}

/** Reads the installed record, upgrading the Phase 1 single-archive format in place. */
export async function readInstalled(dir: FileSystemDirectoryHandle): Promise<InstalledRecord | null> {
  const rec = await readJson<InstalledRecord & LegacyInstalled>(dir, OPFS.installed);
  if (!rec) return null;
  if (rec.files) return rec;
  if (!rec.archiveFile) return null;
  const m = rec.manifest as unknown as LegacyManifest;
  const files: InstalledRecord['files'] = { base: { name: rec.archiveFile, bytes: m.bytes, sha256: m.sha256 } };
  const manifestFiles: ArchiveManifest['files'] = [{ id: 'base', file: m.file, bytes: m.bytes, sha256: m.sha256 }];
  if (rec.placesFile && m.places) {
    files.places = { name: rec.placesFile, bytes: m.places.bytes, sha256: m.places.sha256 };
    manifestFiles.push({ id: 'places', file: m.places.file, bytes: m.places.bytes, sha256: m.places.sha256 });
  }
  const bytes = manifestFiles.reduce((n, f) => n + f.bytes, 0);
  return {
    version: rec.version,
    files,
    bytes,
    installedAt: rec.installedAt,
    manifest: { version: rec.version, bytes, files: manifestFiles, source: m.source, sourceDate: m.sourceDate, builtAt: m.builtAt },
  };
}

interface LegacyInstalled {
  archiveFile?: string;
  placesFile?: string | null;
}
interface LegacyManifest {
  file: string;
  bytes: number;
  sha256: string;
  source: string;
  sourceDate: string;
  builtAt: string;
  places?: { file: string; bytes: number; sha256: string };
}
export const readPending = (dir: FileSystemDirectoryHandle) => readJson<PendingRecord>(dir, OPFS.pending);

export async function removeEntry(dir: FileSystemDirectoryHandle, name: string): Promise<void> {
  try {
    await dir.removeEntry(name);
  } catch (e) {
    if (!isNotFound(e)) throw e;
  }
}

export async function hasPmtilesHeader(file: Blob): Promise<boolean> {
  if (file.size < 127) return false;
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  return PMTILES_MAGIC.every((b, i) => head[i] === b) && head[7] === 3;
}

/** Deletes every map file, including partial downloads. */
export async function deleteAllMapData(): Promise<void> {
  const root = await navigator.storage.getDirectory();
  try {
    await root.removeEntry(OPFS.dir, { recursive: true });
  } catch (e) {
    if (!isNotFound(e)) throw e;
  }
}

/** Actual bytes of the map files in OPFS. (Some browsers under-report OPFS in storage.estimate().) */
export async function mapDataBytes(): Promise<number> {
  const dir = await getMapDir(false).catch(() => null);
  if (!dir) return 0;
  let total = 0;
  for await (const name of dir.keys()) total += (await getFile(dir, name))?.size ?? 0;
  return total;
}
