/**
 * Reshaping a planned route by hand: press on the route line and drag to pull it through a
 * new stop; press on a stop and drag to move it; tap a middle stop to remove it. While a
 * finger is down, the map does not pan, and the route shows straight "rubber band" lines to
 * the dragged point; letting go re-routes the affected legs.
 */
import { useEffect, useRef, useState } from 'react';
import type { Map as MlMap, MapMouseEvent, MapTouchEvent } from 'maplibre-gl';
import type { LngLat } from './geo';
import type { Planner } from './usePlanner';

export interface DragPreview {
  /** index of the stop being moved, or of the new stop being inserted */
  i: number;
  inserted: boolean;
  at: LngLat;
}

const HIT = 16; // px round the finger that count as touching the route

export function useRouteDrag(map: MlMap | null, enabled: boolean, planner: Planner): DragPreview | null {
  const [preview, setPreview] = useState<DragPreview | null>(null);
  const pl = useRef(planner);
  pl.current = planner;

  useEffect(() => {
    if (!map || !enabled) return;
    const canvas = map.getCanvasContainer();
    let drag: { stop: number | null; leg: number | null; x: number; y: number; moved: boolean } | null = null;

    const onDown = (e: MapMouseEvent | MapTouchEvent) => {
      if ('points' in e && e.points.length > 1) return; // pinch: leave it to the map
      if (pl.current.waypoints.length < 2) return;
      const { x, y } = e.point;
      const box: [[number, number], [number, number]] = [[x - HIT, y - HIT], [x + HIT, y + HIT]];
      const layers = ['route-points', 'route-hit'].filter((l) => map.getLayer(l));
      const hits = map.queryRenderedFeatures(box, { layers });
      const stop = hits.find((f) => f.layer.id === 'route-points');
      const line = hits.find((f) => f.layer.id === 'route-hit');
      if (!stop && !line) return;
      e.preventDefault(); // no map panning for this press
      drag = {
        stop: stop ? Number(stop.properties.i) : null,
        leg: stop ? null : Number(line!.properties.leg),
        x,
        y,
        moved: false,
      };
      canvas.style.cursor = 'grabbing';
      map.on('mousemove', onMove);
      map.on('touchmove', onMove);
      map.once('mouseup', onUp);
      map.once('touchend', onUp);
      map.once('touchcancel', onCancel);
    };

    const onMove = (e: MapMouseEvent | MapTouchEvent) => {
      if (!drag) return;
      if (!drag.moved && Math.hypot(e.point.x - drag.x, e.point.y - drag.y) < 6) return;
      drag.moved = true;
      e.preventDefault();
      const at: LngLat = [e.lngLat.lng, e.lngLat.lat];
      setPreview(drag.stop != null ? { i: drag.stop, inserted: false, at } : { i: drag.leg! + 1, inserted: true, at });
    };

    const finish = () => {
      map.off('mousemove', onMove);
      map.off('touchmove', onMove);
      map.off('mouseup', onUp);
      map.off('touchend', onUp);
      map.off('touchcancel', onCancel);
      canvas.style.cursor = '';
    };
    const onCancel = () => {
      finish();
      drag = null;
      setPreview(null);
    };
    const onUp = (e: MapMouseEvent | MapTouchEvent) => {
      finish();
      const d = drag;
      drag = null;
      if (!d) return;
      if (!d.moved) {
        // A tap on a middle stop removes it.
        if (d.stop != null) pl.current.remove(d.stop);
        setPreview(null);
        return;
      }
      const at: LngLat = [e.lngLat.lng, e.lngLat.lat];
      const done = d.stop != null ? pl.current.move(d.stop, at) : pl.current.insert(d.leg!, at);
      // Keep the rubber band showing until the new stop is in place.
      void done.finally(() => setPreview(null));
    };

    map.on('mousedown', onDown);
    map.on('touchstart', onDown);
    return () => {
      map.off('mousedown', onDown);
      map.off('touchstart', onDown);
      finish();
    };
  }, [map, enabled]);

  return enabled ? preview : null;
}

/** The stops and legs to draw, with a drag in progress applied as straight rubber bands. */
export function withPreview(waypoints: LngLat[], legs: Planner['legs'], p: DragPreview | null) {
  const stops = [...waypoints];
  const drawn = legs.map((l, i) => (l ? { ...l } : { line: [waypoints[i], waypoints[i + 1]], snapped: false, pending: true }));
  if (!p) return { stops, legs: drawn };
  if (p.inserted) {
    stops.splice(p.i, 0, p.at);
    drawn.splice(p.i - 1, 1, { line: [stops[p.i - 1], p.at], snapped: false, pending: true }, { line: [p.at, stops[p.i + 1]], snapped: false, pending: true });
  } else {
    stops[p.i] = p.at;
    if (p.i > 0) drawn[p.i - 1] = { line: [stops[p.i - 1], p.at], snapped: false, pending: true };
    if (p.i < drawn.length) drawn[p.i] = { line: [p.at, stops[p.i + 1]], snapped: false, pending: true };
  }
  return { stops, legs: drawn };
}
