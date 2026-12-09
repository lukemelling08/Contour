/// <reference lib="webworker" />
/**
 * Dedicated worker that installs the UK map files (base map, outdoor layer, terrain,
 * search index) into the Origin Private File System as one download.
 *
 * - Streams the archive with HTTP Range requests and writes it with a synchronous OPFS
 *   access handle (supported in Safari, Chrome and Firefox workers).
 * - Resumable: progress is the file's own length, flushed regularly. After a restart the
 *   existing prefix is re-hashed and the download continues from where it stopped.
 * - Verifies size, SHA-256 and the PMTiles header of every file before the map is marked
 *   installed. Files are named by content hash: an update downloads only changed files,
 *   and the existing map keeps working until the replacement is complete.
 */
import { createSHA256, type IHasher } from 'hash-wasm';
import { INSTALL_SOURCE, OPFS } from '../config';
import { getFile, getMapDir, hasPmtilesHeader, readInstalled, readPending, removeEntry } from './opfs';
import {
  fileKey,
  filesFor,
  keyLayer,
  opfsName,
  type ArchiveManifest,
  type DataFileId,
  type InstalledFile,
  type InstalledRecord,
  type InstallPhase,
  type ManifestFile,
  type PendingRecord,
  type WorkerRequest,
  type WorkerResponse,
} from './types';

const LABEL: Record<DataFileId, string> = { base: 'base map', outdoor: 'outdoor layer', terrain: 'terrain data', places: 'search index', photos: 'offline photos' };

declare const self: DedicatedWorkerGlobalScope;

const FLUSH_EVERY = 16 * 1024 * 1024;
const READ_CHUNK = 8 * 1024 * 1024;
const MAX_RETRIES = 6;

let abort: AbortController | null = null;

const post = (m: WorkerResponse) => self.postMessage(m);
const progress = (phase: InstallPhase, done: number, total: number) => post({ type: 'progress', phase, done, total });

class InstallError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
  }
}

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  if (msg.type === 'cancel') {
    abort?.abort();
    return;
  }
  if (abort) return; // one job at a time
  abort = new AbortController();
  try {
    if (msg.type === 'install') {
      const installed = await install(abort.signal, msg.regions);
      post({ type: 'installed', installed });
    } else if (msg.type === 'verify') {
      post(await verifyInstalled(abort.signal));
    }
  } catch (e) {
    if (abort.signal.aborted) post({ type: 'cancelled' });
    else if (e instanceof InstallError) post({ type: 'error', message: e.message, retryable: e.retryable });
    else post({ type: 'error', message: describe(e), retryable: true });
  } finally {
    abort = null;
  }
};

function describe(e: unknown): string {
  if (e instanceof DOMException && e.name === 'QuotaExceededError') {
    return 'The device ran out of storage space for the map. Free up space and resume.';
  }
  return e instanceof Error ? e.message : String(e);
}

async function fetchManifest(signal: AbortSignal): Promise<ArchiveManifest> {
  let res: Response;
  try {
    res = await fetch(INSTALL_SOURCE.manifestUrl, { cache: 'no-store', signal });
  } catch {
    throw new InstallError('Could not reach the map server. Connect to the internet and try again.', true);
  }
  if (!res.ok) throw new InstallError(`The map server has no UK map available (HTTP ${res.status}).`, false);
  const m = (await res.json()) as ArchiveManifest;
  if (!m.version || !Array.isArray(m.files) || !m.files.some((f) => f.id === 'base') || m.files.some((f) => !f.sha256 || !f.bytes)) {
    throw new InstallError('The map manifest is invalid.', false);
  }
  return m;
}

/** Aggregated progress across every file of one install. */
class Progress {
  constructor(readonly total: number, public base = 0) {}
  report(phase: InstallPhase, offset: number, file: DataFileId) {
    post({ type: 'progress', phase, done: this.base + offset, total: this.total, file });
  }
}

/**
 * Installs the chosen regions (with the UK-wide files: search index, photos). With no
 * choice given: a resumed download's regions, else the regions already installed (an
 * update), else every region.
 */
async function install(signal: AbortSignal, chosen?: string[]): Promise<InstalledRecord> {
  progress('preparing', 0, 0);
  const manifest = await fetchManifest(signal);
  const dir = (await getMapDir(true))!;
  const current = await readInstalled(dir);

  const pending = await readPending(dir);
  const all = manifest.regions?.map((r) => r.id);
  const regions = manifest.regions ? (chosen ?? pending?.regions ?? current?.regions ?? all) : undefined;
  if (!pending || pending.version !== manifest.version || !pending.manifest?.files || (chosen && String(chosen) !== String(pending.regions))) {
    // Start (or restart for a different version). Half-downloaded files of another version
    // are removed in the clean-up below once this install completes.
    const rec: PendingRecord = { version: manifest.version, startedAt: new Date().toISOString(), manifest, regions };
    await writeSmallFile(dir, OPFS.pending, JSON.stringify(rec));
  }
  const wanted = filesFor(manifest, regions);
  if (!wanted.some((f) => f.id === 'base')) throw new InstallError('Choose at least one region to download.', false);

  // Files whose content is unchanged since the current install, and still intact on disk,
  // are kept as they are; only the rest is downloaded.
  const kept = new Map<string, InstalledFile>();
  for (const f of wanted) {
    const have = current?.files[fileKey(f)];
    if (!have || have.sha256 !== f.sha256 || have.bytes !== f.bytes) continue;
    const file = await getFile(dir, have.name);
    if (file && file.size === have.bytes) kept.set(fileKey(f), have);
  }
  const toFetch = wanted.filter((f) => !kept.has(fileKey(f)));
  const prog = new Progress(toFetch.reduce((n, f) => n + f.bytes, 0));

  const files: InstalledRecord['files'] = Object.fromEntries(kept);
  for (const f of toFetch) {
    const name = opfsName(f);
    await downloadFile(dir, name, f, prog, signal);
    prog.base += f.bytes;
    files[fileKey(f)] = { name, bytes: f.bytes, sha256: f.sha256, id: f.id, region: f.region };
  }

  progress('finalising', 0, 0);
  const installed: InstalledRecord = {
    version: manifest.version,
    files,
    regions,
    bytes: wanted.reduce((n, f) => n + f.bytes, 0),
    installedAt: new Date().toISOString(),
    manifest,
  };
  // The installed record is the commit point: written only after every file verified.
  await writeSmallFile(dir, OPFS.installed, JSON.stringify(installed));
  await removeEntry(dir, OPFS.pending);
  // Remove the previous version's files and any strays.
  const keep = new Set([OPFS.installed, ...Object.values(files).map((f) => f.name)]);
  const names: string[] = [];
  for await (const name of dir.keys()) names.push(name);
  for (const name of names) if (!keep.has(name)) await removeEntry(dir, name);
  return installed;
}

async function downloadFile(dir: FileSystemDirectoryHandle, name: string, f: ManifestFile, prog: Progress, signal: AbortSignal) {
  const fh = await dir.getFileHandle(name, { create: true });
  const handle = await fh.createSyncAccessHandle();
  const hasher = await createSHA256();
  try {
    let offset = handle.getSize();
    if (offset > f.bytes) {
      handle.truncate(0);
      offset = 0;
    }
    hasher.init();
    // Re-hash what is already on disk so the final checksum covers the whole file.
    if (offset > 0) await rehashPrefix(handle, hasher, offset, (at) => prog.report('rechecking', at, f.id), signal);

    let retries = 0;
    while (offset < f.bytes) {
      try {
        offset = await streamFrom(handle, hasher, offset, f, prog, signal);
        retries = 0;
      } catch (e) {
        if (signal.aborted) throw e;
        if (e instanceof InstallError && !e.retryable) throw e;
        if (e instanceof DOMException && e.name === 'QuotaExceededError') throw e;
        handle.flush();
        if (++retries > MAX_RETRIES) {
          throw new InstallError(
            `Download interrupted (${pct(prog.base + offset, prog.total)} saved on this device). It will continue from there when you resume.`,
            true,
          );
        }
        await sleep(Math.min(30_000, 1000 * 2 ** retries), signal);
      }
    }
    handle.flush();

    prog.report('verifying', offset, f.id);
    if (handle.getSize() !== f.bytes) throw new InstallError(`Downloaded ${LABEL[f.id]} has the wrong size.`, true);
    if (hasher.digest('hex') !== f.sha256) {
      handle.truncate(0);
      handle.flush();
      throw new InstallError(`The downloaded ${LABEL[f.id]} failed its integrity check and was discarded. Please download it again.`, true);
    }
  } finally {
    handle.close();
  }
  if (f.file.endsWith('.pmtiles')) {
    const file = await getFile(dir, name);
    if (!file || !(await hasPmtilesHeader(file))) throw new InstallError(`The downloaded ${LABEL[f.id]} is not a valid PMTiles archive.`, false);
  }
}

async function rehashPrefix(handle: FileSystemSyncAccessHandle, hasher: IHasher, length: number, onProgress: (at: number) => void, signal: AbortSignal) {
  const buf = new Uint8Array(READ_CHUNK);
  let at = 0;
  while (at < length) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const n = handle.read(buf.subarray(0, Math.min(READ_CHUNK, length - at)), { at });
    if (n <= 0) break;
    hasher.update(buf.subarray(0, n));
    at += n;
    onProgress(at);
  }
}

/** Streams the remainder of one file from `offset`. Returns the new offset. */
async function streamFrom(handle: FileSystemSyncAccessHandle, hasher: IHasher, offset: number, f: ManifestFile, prog: Progress, signal: AbortSignal): Promise<number> {
  let res: Response;
  try {
    res = await fetch(INSTALL_SOURCE.fileUrl(f.file), {
      headers: offset > 0 ? { Range: `bytes=${offset}-` } : {},
      cache: 'no-store',
      signal,
    });
  } catch (e) {
    if (signal.aborted) throw e;
    throw new Error('Network error');
  }
  if (res.status === 404) throw new InstallError(`The ${LABEL[f.id]} is not available on the server.`, false);
  if (offset > 0 && res.status === 200) {
    // Server ignored the range: start this file over.
    handle.truncate(0);
    hasher.init();
    offset = 0;
  } else if (res.status !== 200 && res.status !== 206) {
    throw new InstallError(`Map server error (HTTP ${res.status}).`, true);
  }
  const total = res.status === 206 ? Number(res.headers.get('Content-Range')?.split('/')[1]) : Number(res.headers.get('Content-Length'));
  if (total && total !== f.bytes) {
    throw new InstallError('The map on the server changed during the download. Restart the installation.', false);
  }
  const reader = res.body!.getReader();
  let sinceFlush = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    let written = 0;
    while (written < value.byteLength) written += handle.write(value.subarray(written), { at: offset + written });
    hasher.update(value);
    offset += value.byteLength;
    sinceFlush += value.byteLength;
    if (sinceFlush >= FLUSH_EVERY) {
      handle.flush();
      sinceFlush = 0;
      prog.report('downloading', offset, f.id);
    }
  }
  handle.flush();
  prog.report('downloading', offset, f.id);
  if (offset < f.bytes) throw new Error('Connection closed early');
  return offset;
}

/** Full SHA-256 check of every installed file (user-triggered). */
async function verifyInstalled(signal: AbortSignal): Promise<WorkerResponse> {
  const dir = await getMapDir(false);
  const rec = dir && (await readInstalled(dir));
  if (!dir || !rec) return { type: 'verified', ok: false, reason: 'No map is installed.' };
  const entries = Object.entries(rec.files);
  const prog = new Progress(entries.reduce((n, [, f]) => n + f.bytes, 0));
  for (const [key, f] of entries) {
    const id = keyLayer(key);
    const file = await getFile(dir, f.name);
    if (!file) return { type: 'verified', ok: false, reason: `The ${LABEL[id]} file is missing.` };
    if (file.size !== f.bytes) return { type: 'verified', ok: false, reason: `The ${LABEL[id]} is incomplete.` };
    const hasher = await createSHA256();
    hasher.init();
    const reader = file.stream().getReader();
    let done = 0;
    for (;;) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const r = await reader.read();
      if (r.done) break;
      hasher.update(r.value);
      done += r.value.byteLength;
      if (done % (32 << 20) < r.value.byteLength || done === f.bytes) prog.report('verifying', done, id);
    }
    if (hasher.digest('hex') !== f.sha256) {
      return { type: 'verified', ok: false, reason: `The ${LABEL[id]} is damaged (checksum mismatch). Re-download the map.` };
    }
    prog.base += f.bytes;
  }
  return { type: 'verified', ok: true };
}

async function writeSmallFile(dir: FileSystemDirectoryHandle, name: string, data: string | Uint8Array) {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const h = await (await dir.getFileHandle(name, { create: true })).createSyncAccessHandle();
  try {
    h.truncate(0);
    let w = 0;
    while (w < bytes.byteLength) w += h.write(bytes.subarray(w), { at: w });
    h.flush();
  } finally {
    h.close();
  }
}

const pct = (a: number, b: number) => `${Math.floor((a / b) * 100)}%`;

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new DOMException('Aborted', 'AbortError'));
    }, { once: true });
  });
}
