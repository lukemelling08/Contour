import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchNewerManifest, inspectArchive } from './archiveStatus';
import { deleteAllMapData } from './opfs';
import { requestPersistentStorage } from './storage';
import { setUpdateBlocked } from './serviceWorker';
import type { ArchiveManifest, ArchiveStatus, DataFileId, InstallPhase, WorkerRequest, WorkerResponse } from './types';

export interface InstallJob {
  phase: InstallPhase;
  done: number;
  total: number;
  file?: DataFileId;
}

export interface MapArchive {
  status: ArchiveStatus;
  job: InstallJob | null;
  /** Last install/verify error, shown to the user. */
  error: { message: string; retryable: boolean } | null;
  verifyResult: { ok: boolean; reason?: string } | null;
  update: ArchiveManifest | null;
  /** Downloads these regions (default: resume / update what was chosen before). */
  install: (regions?: string[]) => void;
  cancel: () => void;
  verify: () => void;
  remove: () => Promise<void>;
  refresh: () => Promise<void>;
  checkForUpdate: () => Promise<void>;
}

/** Owns the on-device archive lifecycle: detection, install/resume, verification, removal. */
export function useMapArchive(online: boolean): MapArchive {
  const [status, setStatus] = useState<ArchiveStatus>({ kind: 'checking' });
  const [job, setJob] = useState<InstallJob | null>(null);
  const [error, setError] = useState<MapArchive['error']>(null);
  const [verifyResult, setVerifyResult] = useState<MapArchive['verifyResult']>(null);
  const [update, setUpdate] = useState<ArchiveManifest | null>(null);
  const workerRef = useRef<Worker | null>(null);

  const refresh = useCallback(async () => {
    setStatus(await inspectArchive());
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const getWorker = useCallback(() => {
    if (!workerRef.current) {
      const w = new Worker(new URL('./downloadWorker.ts', import.meta.url), { type: 'module', name: 'map-installer' });
      w.onmessage = (ev: MessageEvent<WorkerResponse>) => {
        const m = ev.data;
        switch (m.type) {
          case 'progress':
            setJob({ phase: m.phase, done: m.done, total: m.total, file: m.file });
            break;
          case 'installed':
            setJob(null);
            setUpdate(null);
            setStatus({ kind: 'ready', installed: m.installed });
            break;
          case 'verified':
            setJob(null);
            setVerifyResult({ ok: m.ok, reason: m.reason });
            if (!m.ok) void refresh().then(() => setStatus((s) => (s.kind === 'ready' ? { kind: 'corrupt', reason: m.reason ?? 'Checksum mismatch', installed: s.installed } : s)));
            break;
          case 'cancelled':
            setJob(null);
            void refresh();
            break;
          case 'error':
            setJob(null);
            setError({ message: m.message, retryable: m.retryable });
            void refresh();
            break;
        }
      };
      workerRef.current = w;
    }
    return workerRef.current;
  }, [refresh]);

  useEffect(() => () => workerRef.current?.terminate(), []);

  // Never reload into a new app version in the middle of a download.
  useEffect(() => setUpdateBlocked(!!job), [job]);

  const send = useCallback((req: WorkerRequest) => getWorker().postMessage(req), [getWorker]);

  const install = useCallback((regions?: string[]) => {
    setError(null);
    setVerifyResult(null);
    setJob({ phase: 'preparing', done: 0, total: 0 });
    // Must be requested before writing lots of data; Safari ties it to home-screen install.
    void requestPersistentStorage().finally(() => send({ type: 'install', regions }));
  }, [send]);

  const cancel = useCallback(() => send({ type: 'cancel' }), [send]);

  const verify = useCallback(() => {
    setVerifyResult(null);
    setJob({ phase: 'verifying', done: 0, total: 0 });
    send({ type: 'verify' });
  }, [send]);

  const remove = useCallback(async () => {
    workerRef.current?.terminate();
    workerRef.current = null;
    setJob(null);
    setError(null);
    // The stopped worker's file handles take a moment to close.
    for (let i = 0; i < 25; i++) {
      try {
        await deleteAllMapData();
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    await refresh();
  }, [refresh]);

  const checkForUpdate = useCallback(async () => {
    if (status.kind !== 'ready') return;
    setUpdate(await fetchNewerManifest(status.installed));
  }, [status]);

  // Quietly look for a newer archive when connectivity returns. Never auto-downloads.
  useEffect(() => {
    if (online && status.kind === 'ready') void checkForUpdate();
  }, [online, status.kind, checkForUpdate]);

  return { status, job, error, verifyResult, update, install, cancel, verify, remove, refresh, checkForUpdate };
}
