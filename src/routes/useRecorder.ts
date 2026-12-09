/**
 * Records a walk from the location fixes the app already receives. The track is saved to
 * localStorage as it grows, so closing or reloading the app mid-walk loses nothing.
 *
 * A web app only gets locations while it is open on screen, so recording keeps the screen
 * awake (Screen Wake Lock) for as long as it runs.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Position } from '../geo/useGeolocation';
import { lineLength, metres, type LngLat } from './geo';

export interface Recording {
  status: 'recording' | 'paused';
  /** each pause starts a new segment, so a pause does not draw a line across a car journey */
  segments: LngLat[][];
  /** moving time banked before the current stretch */
  banked: number;
  /** when the current stretch started (ms since epoch), while recording */
  since: number | null;
  /** the planned route being walked, if any (shown on the map; names the walk) */
  follow?: string;
}

const KEY = 'contour:recording';
const load = (): Recording | null => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null') as Recording | null;
  } catch {
    return null;
  }
};

export function recordingStats(r: Recording, now = Date.now()) {
  const distance = r.segments.reduce((d, s) => d + lineLength(s), 0);
  const elapsed = r.banked + (r.status === 'recording' && r.since ? now - r.since : 0);
  return { distance, elapsed };
}

export function useRecorder(position: Position | null) {
  const [rec, setRec] = useState<Recording | null>(load);
  const recRef = useRef(rec);
  recRef.current = rec;

  useEffect(() => {
    try {
      if (rec) localStorage.setItem(KEY, JSON.stringify(rec));
      else localStorage.removeItem(KEY);
    } catch {
      /* storage full: the walk carries on in memory */
    }
  }, [rec]);

  // Add good fixes that have moved on from the last point.
  useEffect(() => {
    const r = recRef.current;
    if (!r || r.status !== 'recording' || !position || position.accuracy > 40) return;
    const p: LngLat = [position.lng, position.lat];
    const seg = r.segments[r.segments.length - 1] ?? [];
    const last = seg[seg.length - 1];
    if (last && metres(last, p) < Math.max(5, position.accuracy / 2)) return;
    setRec({ ...r, segments: [...r.segments.slice(0, -1), [...seg, p]] });
  }, [position]);

  // Keep the screen on while recording.
  const recording = rec?.status === 'recording';
  useEffect(() => {
    if (!recording || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let gone = false;
    const take = () =>
      void navigator.wakeLock.request('screen').then(
        (l) => (gone ? void l.release() : (lock = l)),
        () => undefined,
      );
    take();
    // The lock is dropped whenever the page is hidden: take it again on return.
    const onVis = () => document.visibilityState === 'visible' && take();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      gone = true;
      document.removeEventListener('visibilitychange', onVis);
      void lock?.release();
    };
  }, [recording]);

  const start = useCallback((follow?: string) => setRec({ status: 'recording', segments: [[]], banked: 0, since: Date.now(), follow }), []);
  const pause = useCallback(
    () => setRec((r) => (r && r.status === 'recording' ? { ...r, status: 'paused', banked: recordingStats(r).elapsed, since: null } : r)),
    [],
  );
  const resume = useCallback(() => setRec((r) => (r && r.status === 'paused' ? { ...r, status: 'recording', since: Date.now(), segments: [...r.segments, []] } : r)), []);
  /** Ends the recording and returns it (null if there was none). */
  const finish = useCallback((): Recording | null => {
    const r = recRef.current;
    setRec(null);
    return r ? { ...r, banked: recordingStats(r).elapsed } : null;
  }, []);

  return { rec, start, pause, resume, finish };
}
