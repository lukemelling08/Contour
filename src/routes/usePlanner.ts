/**
 * The route being planned. You choose a start and a finish and the route is found for you;
 * dragging the line adds a stop it must pass through, dragging a stop moves it, and tapping
 * a stop removes it. Every change can be undone.
 *
 * The stops (waypoints) are the only real state: the legs between them are worked out
 * (and remembered) from them.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Terrain } from '../map/terrain';
import { ascent, lineLength, walkMinutes, type LngLat } from './geo';
import { heightsAlong } from './profile';
import { findLeg, snapToPath, type Leg, type RouteTiles } from './router';

const key = (a: LngLat, b: LngLat) => `${a[0].toFixed(6)},${a[1].toFixed(6)}>${b[0].toFixed(6)},${b[1].toFixed(6)}`;

export function usePlanner(tiles: RouteTiles | null, terrain: Terrain | null) {
  const [waypoints, setWaypoints] = useState<LngLat[]>([]);
  const [history, setHistory] = useState<LngLat[][]>([]);
  const [legs, setLegs] = useState<(Leg | null)[]>([]);
  const [heights, setHeights] = useState<number[]>([]);
  const done = useRef(new Map<string, Leg>());
  const pending = useRef(new Map<string, Promise<Leg>>());
  const wpRef = useRef(waypoints);
  wpRef.current = waypoints;

  // Work out each leg (remembered, so moving one stop only re-routes its two legs).
  useEffect(() => {
    let live = true;
    const pairs = waypoints.slice(1).map((b, i) => [waypoints[i], b] as const);
    setLegs(pairs.map(([a, b]) => done.current.get(key(a, b)) ?? null));
    if (!tiles) return;
    pairs.forEach(([a, b], i) => {
      const k = key(a, b);
      if (done.current.has(k)) return;
      let p = pending.current.get(k);
      if (!p) {
        p = findLeg(tiles, a, b).catch(() => ({ line: [a, b], snapped: false }));
        pending.current.set(k, p);
      }
      void p.then((leg) => {
        done.current.set(k, leg);
        pending.current.delete(k);
        if (live)
          setLegs((ls) => {
            const n = [...ls];
            n[i] = leg;
            return n;
          });
      });
    });
    return () => void (live = false);
  }, [waypoints, tiles]);

  const commit = useCallback((next: LngLat[]) => {
    setHistory((h) => [...h.slice(-50), wpRef.current]);
    setWaypoints(next);
  }, []);
  const snap = useCallback((p: LngLat) => (tiles ? snapToPath(tiles, p) : Promise.resolve(p)), [tiles]);

  /** Taps on the map: the first sets the start, the second the finish. */
  const tap = useCallback(
    async (p: LngLat) => {
      if (wpRef.current.length >= 2) return;
      const s = await snap(p);
      commit([...wpRef.current, s]);
    },
    [snap, commit],
  );
  const move = useCallback(async (i: number, p: LngLat) => {
    const s = await snap(p);
    commit(wpRef.current.map((w, j) => (j === i ? s : w)));
  }, [snap, commit]);
  /** Adds a stop on leg `leg` (between stops leg and leg+1). */
  const insert = useCallback(async (leg: number, p: LngLat) => {
    const s = await snap(p);
    const w = wpRef.current;
    commit([...w.slice(0, leg + 1), s, ...w.slice(leg + 1)]);
  }, [snap, commit]);
  /** Removes a stop in the middle (the start and finish stay). */
  const remove = useCallback((i: number) => {
    const w = wpRef.current;
    if (i <= 0 || i >= w.length - 1) return;
    commit(w.filter((_, j) => j !== i));
  }, [commit]);
  /** Removes every stop, to choose a new start (undoable). */
  const clear = useCallback(() => commit([]), [commit]);
  const histRef = useRef(history);
  histRef.current = history;
  const undo = useCallback(() => {
    const h = histRef.current;
    if (!h.length) return;
    setWaypoints(h[h.length - 1]);
    setHistory(h.slice(0, -1));
  }, []);
  /** Starts afresh, or from a saved route's stops (to edit it). */
  const reset = useCallback((stops: LngLat[] = []) => {
    setHistory([]);
    setWaypoints(stops);
  }, []);

  const ready = legs.length > 0 && legs.every(Boolean);
  const line = useMemo(() => (ready ? (legs as Leg[]).flatMap((l, i) => (i === 0 ? l.line : l.line.slice(1))) : []), [legs, ready]);
  useEffect(() => {
    let live = true;
    void heightsAlong(terrain, line).then((h) => live && setHeights(h));
    return () => void (live = false);
  }, [terrain, line]);

  const distance = useMemo(() => lineLength(line), [line]);
  const climb = useMemo(() => ascent(heights), [heights]);
  return {
    waypoints,
    legs,
    line,
    ready,
    busy: legs.some((l) => !l),
    canUndo: history.length > 0,
    tap,
    move,
    insert,
    remove,
    clear,
    undo,
    reset,
    heights,
    distance,
    ascent: climb,
    minutes: walkMinutes(distance, climb),
    anyStraight: legs.some((l) => l && !l.snapped),
  };
}

export type Planner = ReturnType<typeof usePlanner>;
