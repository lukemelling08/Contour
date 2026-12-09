/**
 * Map images drawn in the browser at start-up (no sprite to rebuild):
 * - `badge-<kind>`: walker feature badges, a small square in the feature's colour with a
 *   white icon, centred on the spot;
 * - `hotspot-<kind>`: larger round medallions for the hand-picked highlights;
 * - `hatch`: the black diagonal hatching over land that is not free to walk through.
 */
import type { Map as MlMap } from 'maplibre-gl';

type Draw = (g: CanvasRenderingContext2D) => void;

/** Colour and icon for each feature kind. Icons are drawn in a 12×12 box. */
export const FLAGS: Record<string, { color: string; label: string; icon: Draw }> = {
  bothy: { color: '#9a3324', label: 'Bothy', icon: house },
  hut: { color: '#b0552b', label: 'Mountain hut', icon: house },
  shelter: { color: '#6e5a45', label: 'Shelter', icon: roof },
  campsite: { color: '#3b7448', label: 'Campsite', icon: tent },
  trig: { color: '#4b4f72', label: 'Trig pillar', icon: trig },
  spring: { color: '#2b7d86', label: 'Spring', icon: drop },
  water: { color: '#2a65a0', label: 'Drinking water', icon: drop },
  viewpoint: { color: '#a8641c', label: 'Viewpoint', icon: eye },
  waterfall: { color: '#3b7e9c', label: 'Waterfall', icon: falls },
  cave: { color: '#544537', label: 'Cave', icon: cave },
  cairn: { color: '#7a6e5f', label: 'Cairn', icon: cairn },
  guidepost: { color: '#6f4683', label: 'Signpost', icon: sign },
  stile: { color: '#667339', label: 'Stile', icon: stile },
  gate: { color: '#58703f', label: 'Kissing gate', icon: gate },
};

const SCALE = 2;
const INK = '#2f2820';

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w * SCALE;
  c.height = h * SCALE;
  const g = c.getContext('2d')!;
  g.scale(SCALE, SCALE);
  return { c, g };
}

function iconAt(g: CanvasRenderingContext2D, draw: Draw, x: number, y: number, scale = 1) {
  g.save();
  g.translate(x, y);
  g.scale(scale, scale);
  g.fillStyle = '#fff';
  g.strokeStyle = '#fff';
  g.lineWidth = 1.4;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  draw(g);
  g.restore();
}

/** A rounded square in the feature's colour, paper edge and ink outline, white icon. */
export function drawBadge(kind: string): ImageData | null {
  const f = FLAGS[kind];
  if (!f) return null;
  const S = 22;
  const { c, g } = canvas(S, S);
  const box = () => {
    g.beginPath();
    g.roundRect(2, 2, S - 4, S - 4, 3.5);
  };
  box();
  g.lineWidth = 2.6;
  g.strokeStyle = '#fbfaf7';
  g.stroke();
  g.fillStyle = f.color;
  g.fill();
  g.lineWidth = 0.8;
  g.strokeStyle = INK;
  g.stroke();
  iconAt(g, f.icon, 5, 5);
  return g.getImageData(0, 0, c.width, c.height);
}

/** Hotspot kinds: colour and icon of the medallion. */
export const HOTSPOT_STYLE: Record<string, { color: string; icon: Draw }> = {
  mountain: { color: '#6b3d2a', icon: peak },
  waterfall: { color: '#1f6a92', icon: falls },
  coast: { color: '#22726c', icon: waves },
  landmark: { color: '#6a4f86', icon: star },
};

/** A round medallion with a gold ring: clearly a highlight, not an ordinary badge. */
export function drawHotspot(kind: string): ImageData | null {
  const h = HOTSPOT_STYLE[kind];
  if (!h) return null;
  const S = 34;
  const { c, g } = canvas(S, S);
  g.beginPath();
  g.arc(S / 2, S / 2, S / 2 - 1.5, 0, Math.PI * 2);
  g.fillStyle = '#fbfaf7';
  g.fill();
  g.lineWidth = 1;
  g.strokeStyle = INK;
  g.stroke();
  g.beginPath();
  g.arc(S / 2, S / 2, S / 2 - 3.5, 0, Math.PI * 2);
  g.fillStyle = '#c99a2e';
  g.fill();
  g.beginPath();
  g.arc(S / 2, S / 2, S / 2 - 6, 0, Math.PI * 2);
  g.fillStyle = h.color;
  g.fill();
  iconAt(g, h.icon, S / 2 - 8, S / 2 - 8, 16 / 12);
  return g.getImageData(0, 0, c.width, c.height);
}

/** Black diagonal hatching for restricted land (tiles seamlessly). */
function drawHatch(): ImageData {
  const S = 12;
  const { c, g } = canvas(S, S);
  g.strokeStyle = 'rgba(20,16,12,0.85)';
  g.lineWidth = 1.3;
  g.beginPath();
  for (const o of [-S, 0, S]) {
    g.moveTo(o, S);
    g.lineTo(o + S, 0);
  }
  g.stroke();
  return g.getImageData(0, 0, c.width, c.height);
}

/** Registers every image up front, so tiles laid out later already have them. */
export function provideFlags(map: MlMap): void {
  const add = () => {
    const put = (id: string, img: ImageData | null) => img && !map.hasImage(id) && map.addImage(id, img, { pixelRatio: SCALE });
    for (const kind of Object.keys(FLAGS)) put(`badge-${kind}`, drawBadge(kind));
    for (const kind of Object.keys(HOTSPOT_STYLE)) put(`hotspot-${kind}`, drawHotspot(kind));
    put('hatch', drawHatch());
  };
  if (map.isStyleLoaded()) add();
  else map.once('style.load', add);
}

// ------------------------------------------------------------------ icons (12×12)
function house(g: CanvasRenderingContext2D) {
  g.beginPath();
  g.moveTo(6, 0.5);
  g.lineTo(12, 5.5);
  g.lineTo(10.5, 5.5);
  g.lineTo(10.5, 11.5);
  g.lineTo(1.5, 11.5);
  g.lineTo(1.5, 5.5);
  g.lineTo(0, 5.5);
  g.closePath();
  g.fill();
}
function roof(g: CanvasRenderingContext2D) {
  g.beginPath();
  g.moveTo(0, 5.5);
  g.lineTo(6, 0.5);
  g.lineTo(12, 5.5);
  g.moveTo(2, 4.5);
  g.lineTo(2, 11.5);
  g.moveTo(10, 4.5);
  g.lineTo(10, 11.5);
  g.stroke();
}
function tent(g: CanvasRenderingContext2D) {
  g.beginPath();
  g.moveTo(6, 0.5);
  g.lineTo(12, 11.5);
  g.lineTo(0, 11.5);
  g.closePath();
  g.fill();
  g.fillStyle = 'rgba(0,0,0,0.35)';
  g.beginPath();
  g.moveTo(6, 5);
  g.lineTo(8.2, 11.5);
  g.lineTo(3.8, 11.5);
  g.closePath();
  g.fill();
}
function trig(g: CanvasRenderingContext2D) {
  g.beginPath();
  g.moveTo(6, 0.5);
  g.lineTo(11.5, 11.5);
  g.lineTo(0.5, 11.5);
  g.closePath();
  g.stroke();
  g.beginPath();
  g.arc(6, 7.8, 1.6, 0, Math.PI * 2);
  g.fill();
}
function drop(g: CanvasRenderingContext2D) {
  g.beginPath();
  g.moveTo(6, 0);
  g.bezierCurveTo(8, 3.5, 10.5, 5.5, 10.5, 7.8);
  g.arc(6, 7.8, 4.5, 0, Math.PI);
  g.bezierCurveTo(1.5, 5.5, 4, 3.5, 6, 0);
  g.fill();
}
function eye(g: CanvasRenderingContext2D) {
  g.beginPath();
  g.moveTo(0, 6);
  g.quadraticCurveTo(6, -1, 12, 6);
  g.quadraticCurveTo(6, 13, 0, 6);
  g.closePath();
  g.stroke();
  g.beginPath();
  g.arc(6, 6, 2.2, 0, Math.PI * 2);
  g.fill();
}
function falls(g: CanvasRenderingContext2D) {
  g.beginPath();
  for (const x of [2.5, 6, 9.5]) {
    g.moveTo(x, 0.5);
    g.bezierCurveTo(x + 1.6, 3.5, x - 1.6, 7, x, 11.5);
  }
  g.stroke();
}
function cave(g: CanvasRenderingContext2D) {
  g.beginPath();
  g.moveTo(0, 11.5);
  g.lineTo(0, 6);
  g.arc(6, 6, 6, Math.PI, 0);
  g.lineTo(12, 11.5);
  g.closePath();
  g.fill();
  g.fillStyle = 'rgba(0,0,0,0.5)';
  g.beginPath();
  g.moveTo(3, 11.5);
  g.lineTo(3, 7.5);
  g.arc(6, 7.5, 3, Math.PI, 0);
  g.lineTo(9, 11.5);
  g.closePath();
  g.fill();
}
function cairn(g: CanvasRenderingContext2D) {
  for (const [x, y, rx, ry] of [[6, 10, 5.5, 1.8], [6, 6.6, 4, 1.6], [6, 3.6, 2.6, 1.3], [6, 1.2, 1.3, 1]]) {
    g.beginPath();
    g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    g.fill();
  }
}
function sign(g: CanvasRenderingContext2D) {
  g.beginPath();
  g.moveTo(4, 1);
  g.lineTo(4, 11.5);
  g.stroke();
  g.beginPath();
  g.moveTo(1, 1.5);
  g.lineTo(9.5, 1.5);
  g.lineTo(12, 3.5);
  g.lineTo(9.5, 5.5);
  g.lineTo(1, 5.5);
  g.closePath();
  g.fill();
}
function stile(g: CanvasRenderingContext2D) {
  g.beginPath();
  g.moveTo(1.5, 0.5);
  g.lineTo(1.5, 11.5);
  g.moveTo(10.5, 0.5);
  g.lineTo(10.5, 11.5);
  g.moveTo(1.5, 4);
  g.lineTo(10.5, 4);
  g.moveTo(0, 8.5);
  g.lineTo(12, 8.5);
  g.stroke();
}
function gate(g: CanvasRenderingContext2D) {
  g.beginPath();
  g.moveTo(1, 1);
  g.lineTo(1, 11.5);
  g.moveTo(11, 1);
  g.lineTo(11, 11.5);
  g.moveTo(1, 3);
  g.lineTo(11, 3);
  g.moveTo(1, 9.5);
  g.lineTo(11, 9.5);
  g.moveTo(1, 9.5);
  g.lineTo(11, 3);
  g.stroke();
}
function peak(g: CanvasRenderingContext2D) {
  g.beginPath();
  g.moveTo(0, 11.5);
  g.lineTo(4.5, 3);
  g.lineTo(7, 7);
  g.lineTo(8.5, 5);
  g.lineTo(12, 11.5);
  g.closePath();
  g.fill();
}
function waves(g: CanvasRenderingContext2D) {
  g.beginPath();
  for (const y of [3, 7, 11]) {
    g.moveTo(0, y);
    g.quadraticCurveTo(1.5, y - 2, 3, y);
    g.quadraticCurveTo(4.5, y + 2, 6, y);
    g.quadraticCurveTo(7.5, y - 2, 9, y);
    g.quadraticCurveTo(10.5, y + 2, 12, y);
  }
  g.stroke();
}
function star(g: CanvasRenderingContext2D) {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 2.6 : 6;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    g.lineTo(6 + r * Math.cos(a), 6.3 + r * Math.sin(a));
  }
  g.closePath();
  g.fill();
}
