import { useEffect, useState } from 'react';
import { INSTALL_SOURCE } from '../config';
import { formatBytes, getStorageInfo, hasRoomFor, type StorageInfo } from '../offline/storage';
import type { ArchiveManifest } from '../offline/types';
import { bytesToDownload } from '../offline/archiveStatus';
import type { MapArchive } from '../offline/useMapArchive';

interface Props {
  archive: MapArchive;
  online: boolean;
  /** Hides an update offer / running update (the map keeps working); null when the map is missing. */
  onDismiss: (() => void) | null;
}

/**
 * The map download as one bar in the middle of the screen, saying only how much is left.
 * For an update the bar is split: the part already on the device (kept as it is) and the
 * part still to come, so it starts part-full rather than empty. Tap the bar to start.
 */
export default function MapDataBar({ archive, online, onDismiss }: Props) {
  const { status, job, error, update } = archive;
  const [manifest, setManifest] = useState<ArchiveManifest | null>(null);
  const [storage, setStorage] = useState<StorageInfo | null>(null);

  useEffect(() => {
    if (!online) return;
    fetch(INSTALL_SOURCE.manifestUrl, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then(setManifest)
      .catch(() => setManifest(null));
  }, [online]);
  useEffect(() => void getStorageInfo().then(setStorage), [status]);

  if (status.kind === 'checking' && !job) return null;
  if (status.kind === 'unsupported') return <div className="dlbar"><p className="dlbar__label">{status.reason}</p></div>;

  const installed = status.kind === 'ready' || status.kind === 'corrupt' ? status.installed : null;
  const target = update ?? manifest;
  // Bytes the new map needs in all, and how many of those must still come over the network.
  const whole = target?.bytes ?? (status.kind === 'partial' ? status.bytesTotal : 0);
  const extra = target?.files ? bytesToDownload(target, installed) : status.kind === 'partial' ? status.bytesTotal : whole;
  const kept = Math.max(0, whole - extra);
  const isUpdate = !!installed && status.kind === 'ready';

  let fetched = status.kind === 'partial' ? status.bytesDone : 0;
  let left = extra - fetched;
  let label: string;
  let busyText: string | null = null;
  if (job) {
    if (job.phase === 'downloading' && job.total > 0) {
      fetched = job.done;
      left = job.total - job.done;
    } else {
      busyText = job.phase === 'rechecking' ? 'Checking saved data…' : job.phase === 'verifying' ? 'Checking the download…' : job.phase === 'finalising' ? 'Finishing…' : 'Starting…';
    }
  }
  const room = storage && left > 0 ? hasRoomFor(storage, left) : null;

  if (job) label = busyText ?? `Downloading · ${formatBytes(left)} left`;
  else if (!online) label = 'Connect to the internet to download the map';
  else if (room === false) label = `Not enough free space for ${formatBytes(left)}`;
  else if (status.kind === 'partial') label = `Paused · ${formatBytes(left)} left · tap to resume`;
  else if (status.kind === 'corrupt') label = `Map damaged · ${formatBytes(left)} to fix · tap to download`;
  else if (isUpdate) label = `Map update · ${formatBytes(left)} extra · tap to download`;
  else label = `UK map · ${formatBytes(left)} · tap to download`;

  const canStart = !job && online && room !== false && whole > 0;
  const action = status.kind === 'partial' ? 'Resume download' : status.kind === 'corrupt' ? 'Download again' : isUpdate ? 'Download update' : 'Download UK map';
  const pct = (n: number) => `${whole > 0 ? Math.min(100, (n / whole) * 100) : 0}%`;
  const indeterminate = !!busyText && job?.phase !== 'verifying' && job?.phase !== 'rechecking';

  return (
    <div className="dlbar" aria-live="polite">
      <button
        type="button"
        className={`dlbar__track ${indeterminate ? 'is-indeterminate' : ''}`}
        aria-label={job ? label : `${action} (${formatBytes(left)})`}
        disabled={!canStart}
        onClick={() => archive.install()}
        role={job ? 'progressbar' : undefined}
        aria-valuemin={job ? 0 : undefined}
        aria-valuemax={job ? 100 : undefined}
        aria-valuenow={job && whole ? Math.floor(((kept + fetched) / whole) * 100) : undefined}
      >
        {kept > 0 && <span className="dlbar__kept" style={{ width: pct(kept) }} />}
        <span className="dlbar__new" style={{ left: pct(kept), width: pct(fetched) }} />
      </button>
      <p className="dlbar__label progress__label">{label}</p>
      {status.kind === 'corrupt' && !job && !error && <p className="dlbar__error">{status.reason}</p>}
      {error && !job && <p className="dlbar__error">{error.message}</p>}
      {onDismiss && (
        <button type="button" className="link dlbar__later" onClick={onDismiss}>
          {job ? 'Hide' : 'Not now'}
        </button>
      )}
    </div>
  );
}
