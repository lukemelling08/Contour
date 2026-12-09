/**
 * The download choice on the opening screen. Tick the regions you want (the bar fills by
 * their share of the whole UK), then tap the bar to download them. While downloading the bar shows progress, and Cancel stops and removes
 * everything. Or skip it all with online mode.
 */
import { useEffect, useState } from 'react';
import { INSTALL_SOURCE } from '../config';
import { bytesToDownload } from '../offline/archiveStatus';
import { formatBytes, getStorageInfo, hasRoomFor, type StorageInfo } from '../offline/storage';
import type { ArchiveManifest } from '../offline/types';
import type { MapArchive } from '../offline/useMapArchive';

interface Props {
  archive: MapArchive;
  online: boolean;
  onOnlineMode: (m: ArchiveManifest) => void;
  /** Back to the map (when opened from the You tab). */
  onClose?: () => void;
}

export function RegionPicker({ archive, online, onOnlineMode, onClose }: Props) {
  const { status, job, error } = archive;
  const [manifest, setManifest] = useState<ArchiveManifest | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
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
  if (status.kind === 'unsupported') return <p className="pick__note">{status.reason}</p>;

  const regions = manifest?.regions ?? [];
  const whole = manifest?.bytes ?? 0;

  // ------------------------------------------------------------ downloading / paused / damaged
  const busy = !!job || status.kind === 'partial' || status.kind === 'corrupt';
  if (busy) {
    const total = job?.total || (status.kind === 'partial' ? status.bytesTotal : 0);
    const done = job ? job.done : status.kind === 'partial' ? status.bytesDone : 0;
    const left = Math.max(0, total - done);
    const phase = job && job.phase !== 'downloading' ? (job.phase === 'rechecking' ? 'Checking saved data…' : job.phase === 'verifying' ? 'Checking the download…' : job.phase === 'finalising' ? 'Finishing…' : 'Starting…') : null;
    const label = job
      ? (phase ?? `Downloading · ${formatBytes(left)} left`)
      : status.kind === 'partial'
        ? online ? `Paused · ${formatBytes(left)} left · tap to resume` : 'Paused · connect to the internet to resume'
        : online ? 'Map damaged · tap to repair' : 'Map damaged · connect to the internet to repair';
    const repairRegions = status.kind === 'corrupt' ? status.installed?.regions : undefined;
    return (
      <div className="pick">
        <button
          type="button"
          className={`pick__bar ${job && phase && job.phase !== 'verifying' ? 'is-indeterminate' : ''}`}
          disabled={!!job || !online}
          onClick={() => archive.install(repairRegions)}
          role={job ? 'progressbar' : undefined}
          aria-label={job ? label : status.kind === 'partial' ? 'Resume download' : 'Repair the map'}
          aria-valuemin={job ? 0 : undefined}
          aria-valuemax={job ? 100 : undefined}
          aria-valuenow={job && total ? Math.floor((done / total) * 100) : undefined}
        >
          <span className="pick__fill" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
        </button>
        <p className="pick__label">{label}</p>
        {status.kind === 'corrupt' && <p className="pick__error">{status.reason}</p>}
        {error && !job && <p className="pick__error">{error.message}</p>}
        <button type="button" className="pick__cancel" onClick={() => void archive.remove()}>
          Cancel{status.kind === 'corrupt' ? ' and remove the map' : ' download'}
        </button>
        {onClose && (
          <button type="button" className="pick__online" onClick={onClose}>
            Back to the map
          </button>
        )}
      </div>
    );
  }

  // ------------------------------------------------------------ choosing
  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  const allOn = regions.length > 0 && chosen.length === regions.length;
  const size = manifest && chosen.length ? bytesToDownload(manifest, null, chosen) : 0;
  const room = storage && size ? hasRoomFor(storage, size) : null;
  const canStart = online && chosen.length > 0 && room !== false;
  const label = !online
    ? 'Connect to the internet to download the map'
    : !manifest
      ? 'Finding the map…'
      : !chosen.length
        ? `Choose regions below · whole UK ${formatBytes(whole)}`
        : room === false
          ? `Not enough free space for ${formatBytes(size)}`
          : `${chosen.length === regions.length ? 'Whole UK' : `${chosen.length} region${chosen.length > 1 ? 's' : ''}`} · ${formatBytes(size)} of ${formatBytes(whole)} · tap to download`;

  return (
    <div className="pick">
      <button type="button" className="pick__bar" disabled={!canStart} onClick={() => archive.install(chosen)} aria-label={chosen.length ? `Download ${formatBytes(size)}` : 'Download (choose regions first)'}>
        {/* The chosen regions' share of the whole UK (the search index rides along). */}
        <span className="pick__fill" style={{ width: `${whole ? Math.min(100, (size / whole) * 100) : 0}%` }} />
      </button>
      <p className="pick__label">{label}</p>
      {error && <p className="pick__error">{error.message}</p>}
      {regions.length > 0 && (
        <div className="pick__regions" role="group" aria-label="Regions to download">
          {regions.map((r) => {
            const on = chosen.includes(r.id);
            return (
              <button key={r.id} type="button" className={`region ${on ? 'is-on' : ''}`} aria-pressed={on} onClick={() => toggle(r.id)}>
                <span className="region__swatch" aria-hidden="true" />
                <span className="region__name">{r.name}</span>
                <span className="region__size">{formatBytes(r.bytes)}</span>
              </button>
            );
          })}
          <button type="button" className={`region region--all ${allOn ? 'is-on' : ''}`} aria-pressed={allOn} onClick={() => setChosen(allOn ? [] : regions.map((r) => r.id))}>
            {allOn ? 'Clear all' : 'Whole UK'}
          </button>
        </div>
      )}
      {onClose && status.kind === 'ready' ? (
        <button type="button" className="pick__online" onClick={onClose}>
          Back to the map
        </button>
      ) : (
        <>
          <button type="button" className="pick__online" disabled={!online || !manifest} onClick={() => manifest && onOnlineMode(manifest)}>
            or use online mode
          </button>
          {onClose && (
            <button type="button" className="pick__online" onClick={onClose}>
              Back to the map
            </button>
          )}
        </>
      )}
    </div>
  );
}
