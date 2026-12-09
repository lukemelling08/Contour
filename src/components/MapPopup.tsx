import { useLayoutEffect, useRef, useState } from 'react';
import type { Map as MlMap } from 'maplibre-gl';

interface Props {
  map: MlMap;
  lng: number;
  lat: number;
  /** 'tap' for what you pressed on; 'nearby' for the small one shown while panning past things */
  size: 'tap' | 'tap-photo' | 'nearby' | 'spot';
  /** how long it stays up once the map is still, in ms */
  duration: number;
  onDone: () => void;
  children: React.ReactNode;
}

const GAP = 16;

/**
 * A small label that sits just beside a point on the map and follows it as the map moves.
 * A bar along the bottom runs down while the map is still and the popup goes when it ends;
 * while the map is moving the popup turns see-through and the countdown pauses.
 * Tapping it, or anywhere on the map, closes it (handled by the parent for the map).
 */
export function MapPopup({ map, lng, lat, size, duration, onDone, children }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [moving, setMoving] = useState(() => map.isMoving());
  const done = useRef(onDone);
  done.current = onDone;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    const place = () => {
      raf = 0;
      const p = map.project([lng, lat]);
      const { clientWidth: mw, clientHeight: mh } = map.getContainer();
      // Gone once its point has left the screen.
      if (p.x < -40 || p.y < -40 || p.x > mw + 40 || p.y > mh + 40) return done.current();
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      // To the right of the point, else to the left; on a narrow screen where it fits on
      // neither side, above it (or below, near the top). Never on top of the point itself.
      const fitsRight = p.x + GAP + w <= mw - 8;
      const fitsLeft = p.x - GAP - w >= 8;
      let x: number;
      let y: number;
      let side: string;
      if (fitsRight || fitsLeft) {
        side = fitsRight ? 'right' : 'left';
        x = fitsRight ? p.x + GAP : p.x - GAP - w;
        y = Math.max(8, Math.min(p.y - h / 2, mh - h - 8));
      } else {
        side = p.y - GAP - h >= 72 ? 'above' : 'below';
        x = p.x - w / 2;
        y = side === 'above' ? p.y - GAP - h : p.y + GAP;
      }
      el.style.transform = `translate(${Math.round(Math.max(8, Math.min(x, mw - w - 8)))}px, ${Math.round(y)}px)`;
      el.dataset.side = side;
    };
    const onMove = () => void (raf ||= requestAnimationFrame(place));
    const onStart = () => setMoving(true);
    const onEnd = () => setMoving(false);
    place();
    // Re-place when the popup changes size (e.g. a photo arrives).
    const ro = new ResizeObserver(onMove);
    ro.observe(el);
    map.on('move', onMove);
    map.on('movestart', onStart);
    map.on('moveend', onEnd);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      map.off('move', onMove);
      map.off('movestart', onStart);
      map.off('moveend', onEnd);
    };
  }, [map, lng, lat]);

  return (
    <div
      ref={ref}
      className={`popup popup--${size === 'tap-photo' ? 'tap popup--photo' : size} ${moving ? 'is-moving' : ''}`}
      role="status"
      onClick={onDone}
    >
      <div className="popup__body">{children}</div>
      <div className="popup__timer" style={{ animationDuration: `${duration}ms` }} onAnimationEnd={onDone} />
    </div>
  );
}
