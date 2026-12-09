import { useEffect, useRef, useState, type ReactNode } from 'react';

const SPLASH_COLOR = '#1d3a2b';
const APP_COLOR = '#f3f1ec';

/**
 * The opening screen: "Contour" on dark green over contour lines that slowly reshape. It stays
 * until the map has drawn, and is where the map download is offered whenever the map is
 * missing or incomplete (`children`). index.html draws the same screen (without the lines)
 * before any script runs, so there is no flash.
 */
export function Splash({ done, children }: { done: boolean; children?: ReactNode }) {
  const [gone, setGone] = useState(false);
  // The phone's status bar matches the splash, then the map.
  useEffect(() => {
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', done ? APP_COLOR : SPLASH_COLOR);
    if (!done) return setGone(false);
    const t = setTimeout(() => setGone(true), 450);
    return () => clearTimeout(t);
  }, [done]);
  if (gone) return null;
  return (
    <div className={`splash ${done ? 'is-leaving' : ''}`} role={children ? 'dialog' : undefined} aria-label="Contour">
      <ContourBackground />
      <div className="splash__brand">
        <h1 className="splash__title">Contour</h1>
      </div>
      <div className="splash__body">{children || (!done && <p className="splash__loading">Loading…</p>)}</div>
    </div>
  );
}

// ------------------------------------------------------------------ background

const N = 90; // grid cells across the longer side
const LEVELS: number[] = [];
for (let l = -0.4; l < 1.3; l += 0.07) LEVELS.push(l);

/** Hills that wander, swell and shrink: [x, y, radius, height, speed, phase] in grid units. */
const HILLS: [number, number, number, number, number, number][] = [
  [25, 28, 14, 1, 0.9, 0], [70, 20, 17, 0.9, 0.7, 1.3], [52, 62, 18, 1.1, 0.6, 2.6],
  [15, 75, 12, 0.7, 1.1, 4.1], [85, 75, 15, 0.8, 0.8, 5.2], [44, 40, 9, -0.5, 1.2, 0.7],
];

/** The landscape at time t (seconds). */
function heightAt(x: number, y: number, t: number): number {
  let h = 0;
  for (const [cx, cy, r, a, sp, ph] of HILLS) {
    const k = t * 0.08 * sp + ph;
    const hx = cx + 9 * Math.sin(k) + 4 * Math.sin(k * 2.3);
    const hy = cy + 8 * Math.cos(k * 0.8) + 3 * Math.cos(k * 1.9);
    const rr = r * (1 + 0.18 * Math.sin(k * 1.4));
    const aa = a * (1 + 0.25 * Math.sin(k * 1.1 + 1));
    h += aa * Math.exp(-((x - hx) ** 2 + (y - hy) ** 2) / (2 * rr * rr));
  }
  return h + 0.08 * Math.sin(x / 5.5 + t * 0.07) * Math.cos(y / 6.5 - t * 0.05) + 0.05 * Math.sin((x + y) / 3.6 + t * 0.09);
}

/** Draws the contour lines of the landscape at time t (marching squares). */
function draw(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, g: Float32Array, cols: number, rows: number) {
  const cell = Math.max(w, h) / N;
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) g[j * (cols + 1) + i] = heightAt(i, j, t);
  ctx.clearRect(0, 0, w, h);
  ctx.beginPath();
  const at = (i: number, j: number) => g[j * (cols + 1) + i];
  for (const level of LEVELS) {
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1);
        const ia = a < level, ib = b < level, ic = c < level, id = d < level;
        if (ia === ib && ib === ic && ic === id) continue;
        let n = 0;
        let x0 = 0, y0 = 0;
        const edge = (v0: number, v1: number, ax: number, ay: number, bx: number, by: number) => {
          if ((v0 < level) === (v1 < level)) return;
          const f = (level - v0) / (v1 - v0);
          const x = (ax + (bx - ax) * f) * cell, y = (ay + (by - ay) * f) * cell;
          if (n % 2 === 0) { x0 = x; y0 = y; } else { ctx.moveTo(x0, y0); ctx.lineTo(x, y); }
          n++;
        };
        edge(a, b, i, j, i + 1, j);
        edge(b, c, i + 1, j, i + 1, j + 1);
        edge(d, c, i, j + 1, i + 1, j + 1);
        edge(a, d, i, j, i, j + 1);
      }
    }
  }
  ctx.stroke();
}

function ContourBackground() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let w = 0, h = 0, cols = 0, rows = 0, g = new Float32Array(0);
    const size = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.strokeStyle = 'rgba(18, 39, 28, 0.85)';
      ctx.lineWidth = 1.3;
      ctx.lineCap = 'round';
      const cell = Math.max(w, h) / N;
      cols = Math.ceil(w / cell);
      rows = Math.ceil(h / cell);
      g = new Float32Array((cols + 1) * (rows + 1));
    };
    size();
    const t0 = performance.now() - 20000; // start mid-way, not at the rest pose
    let raf = 0, last = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (now - last < 33) return; // ~30 fps is plenty for slow movement
      last = now;
      draw(ctx, w, h, (now - t0) / 1000, g, cols, rows);
    };
    if (still) draw(ctx, w, h, 20, g, cols, rows);
    else raf = requestAnimationFrame(frame);
    const onResize = () => {
      size();
      if (still) draw(ctx, w, h, 20, g, cols, rows);
    };
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
    };
  }, []);
  return (
    <div className="splash__lines" aria-hidden="true">
      <canvas ref={ref} />
    </div>
  );
}
