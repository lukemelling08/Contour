/** The files that make up the on-device UK map. */
export type DataFileId = 'base' | 'outdoor' | 'terrain' | 'places' | 'photos';

export interface ManifestFile {
  id: DataFileId;
  /** file name under /data/ on the install server */
  file: string;
  bytes: number;
  sha256: string;
  /** the region this file covers (base, outdoor and terrain come per region); none: UK-wide */
  region?: string;
}

/** A region you can choose to download. */
export interface RegionInfo {
  id: string;
  name: string;
  /** [west, south, east, north] */
  bounds: [number, number, number, number];
  /** total size of its files */
  bytes: number;
}

/** Published next to the data by scripts/write-manifest.mjs. */
export interface ArchiveManifest {
  version: string;
  bytes: number;
  files: ManifestFile[];
  /** present when the map comes in regions */
  regions?: RegionInfo[];
  source: string;
  sourceDate: string;
  builtAt: string;
}

export interface InstalledFile {
  /** file name in OPFS (content-addressed, so unchanged files survive updates) */
  name: string;
  bytes: number;
  sha256: string;
  /** which layer (older installs: taken from the record's key) */
  id?: DataFileId;
  region?: string;
}

/** Written to OPFS only after every file was downloaded and verified. */
export interface InstalledRecord {
  version: string;
  /** keyed by fileKey(): "places", "base@wales"… (older whole-UK installs: "base", "outdoor"…) */
  files: Record<string, InstalledFile>;
  /** regions installed (absent: an older whole-UK install) */
  regions?: string[];
  bytes: number;
  installedAt: string;
  manifest: ArchiveManifest;
}

/** Written to OPFS when a download starts, so it can be resumed after a restart. */
export interface PendingRecord {
  version: string;
  startedAt: string;
  manifest: ArchiveManifest;
  /** regions being downloaded */
  regions?: string[];
}

export type ArchiveStatus =
  | { kind: 'checking' }
  | { kind: 'unsupported'; reason: string }
  | { kind: 'missing' }
  | { kind: 'partial'; pending: PendingRecord; bytesDone: number; bytesTotal: number }
  | { kind: 'corrupt'; reason: string; installed: InstalledRecord | null }
  | { kind: 'ready'; installed: InstalledRecord };

export type InstallPhase = 'preparing' | 'rechecking' | 'downloading' | 'verifying' | 'finalising';

export type WorkerRequest = { type: 'install'; regions?: string[] } | { type: 'cancel' } | { type: 'verify' };

export type WorkerResponse =
  | { type: 'progress'; phase: InstallPhase; done: number; total: number; file?: DataFileId }
  | { type: 'installed'; installed: InstalledRecord }
  | { type: 'verified'; ok: boolean; reason?: string }
  | { type: 'cancelled' }
  | { type: 'error'; message: string; retryable: boolean };

/** OPFS name for a manifest file: content-addressed by hash. */
export const opfsName = (f: ManifestFile) => `${f.id}${f.region ? `-${f.region}` : ''}-${f.sha256.slice(0, 16)}${f.file.slice(f.file.lastIndexOf('.'))}`;

/** Key of a file in an install: its layer, plus the region for per-region files. */
export const fileKey = (f: { id: DataFileId; region?: string }) => (f.region ? `${f.id}@${f.region}` : f.id);

/** The layer a record key belongs to ("base@wales" -> "base"). */
export const keyLayer = (key: string) => key.split('@')[0] as DataFileId;

/** The installed files of one layer (one per region, or one for an older whole-UK install). */
export const layerFiles = (rec: InstalledRecord, id: DataFileId): InstalledFile[] =>
  Object.entries(rec.files)
    .filter(([k]) => keyLayer(k) === id)
    .map(([, f]) => f);

/** The manifest files needed for a choice of regions (all regions when none given). */
export const filesFor = (m: ArchiveManifest, regions?: string[]): ManifestFile[] =>
  m.files.filter((f) => !f.region || !regions || regions.includes(f.region));
