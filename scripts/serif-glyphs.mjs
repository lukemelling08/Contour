// Builds MapLibre SDF glyph ranges (<fontstack>/<start>-<end>.pbf) from TrueType fonts,
// with no font tooling beyond resvg (already used for the sprite sheet):
//   - a minimal TrueType reader takes the character map, advance widths and family name
//   - resvg draws each character at 4x, and a Euclidean distance transform turns the
//     drawing into the signed distance field MapLibre expects
//   - characters the font lacks are taken from an existing Noto Sans stack, so Welsh,
//     Gaelic, Irish, Greek, Cyrillic… names still render
//
// Output matches the openmaptiles/fontnik conventions used by the Noto Sans files:
// 24 px em, 3 px buffer, SDF radius 8 with the glyph edge at 191, top = ascent - 26.
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { PbfReader, PbfWriter } from 'pbf';

const EM = 24; // glyph size MapLibre's SDF glyphs are made at
const BUFFER = 3;
const RADIUS = 8;
const CUTOFF = 0.25;
const TOP_OFFSET = 26;
const SCALE = 4; // drawn at 4x, sampled down

// ---------------------------------------------------------------- TrueType tables
export function readTrueType(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const tables = {};
  const n = dv.getUint16(4);
  for (let i = 0; i < n; i++) {
    const rec = 12 + i * 16;
    const tag = String.fromCharCode(...buf.subarray(rec, rec + 4));
    tables[tag] = { off: dv.getUint32(rec + 8), len: dv.getUint32(rec + 12) };
  }
  const unitsPerEm = dv.getUint16(tables.head.off + 18);
  const numHMetrics = dv.getUint16(tables.hhea.off + 34);
  const advance = (gid) => dv.getUint16(tables.hmtx.off + 4 * Math.min(gid, numHMetrics - 1));

  // cmap: prefer a full-Unicode subtable (3,10 / 0,4+) then the BMP one (3,1 / 0,x).
  const cmap = new Map();
  const c = tables.cmap.off;
  const subs = [];
  for (let i = 0; i < dv.getUint16(c + 2); i++) {
    const p = dv.getUint16(c + 4 + i * 8), e = dv.getUint16(c + 6 + i * 8);
    const off = c + dv.getUint32(c + 8 + i * 8);
    const rank = p === 3 && e === 10 ? 0 : p === 0 && e >= 4 ? 1 : p === 3 && e === 1 ? 2 : p === 0 ? 3 : 9;
    if (rank < 9) subs.push({ rank, off });
  }
  subs.sort((a, b) => a.rank - b.rank);
  if (!subs.length) throw new Error('font has no Unicode cmap');
  const s = subs[0].off;
  const format = dv.getUint16(s);
  if (format === 4) {
    const segX2 = dv.getUint16(s + 6);
    const ends = s + 14, starts = ends + segX2 + 2, deltas = starts + segX2, ranges = deltas + segX2;
    for (let i = 0; i < segX2 / 2; i++) {
      const end = dv.getUint16(ends + 2 * i), start = dv.getUint16(starts + 2 * i);
      const delta = dv.getInt16(deltas + 2 * i), ro = dv.getUint16(ranges + 2 * i);
      for (let cp = start; cp <= end && cp !== 0xffff; cp++) {
        let gid;
        if (ro === 0) gid = (cp + delta) & 0xffff;
        else {
          const g = dv.getUint16(ranges + 2 * i + ro + 2 * (cp - start));
          gid = g === 0 ? 0 : (g + delta) & 0xffff;
        }
        if (gid) cmap.set(cp, gid);
      }
    }
  } else if (format === 12) {
    for (let i = 0; i < dv.getUint32(s + 12); i++) {
      const g = s + 16 + i * 12;
      const start = dv.getUint32(g), end = dv.getUint32(g + 4), gid0 = dv.getUint32(g + 8);
      for (let cp = start; cp <= end; cp++) cmap.set(cp, gid0 + cp - start);
    }
  } else throw new Error(`unsupported cmap format ${format}`);

  // Family name (name ID 16 typographic family, else 1), Windows UTF-16 or Mac Roman.
  let family = null;
  const nm = tables.name.off;
  const strings = nm + dv.getUint16(nm + 4);
  for (const want of [16, 1]) {
    for (let i = 0; i < dv.getUint16(nm + 2) && !family; i++) {
      const r = nm + 6 + i * 12;
      const [p, , , id, len, off] = [0, 2, 4, 6, 8, 10].map((k) => dv.getUint16(r + k));
      if (id !== want) continue;
      const bytes = buf.subarray(strings + off, strings + off + len);
      family = p === 3 || p === 0
        ? String.fromCharCode(...Array.from({ length: len / 2 }, (_, k) => (bytes[2 * k] << 8) | bytes[2 * k + 1]))
        : String.fromCharCode(...bytes);
    }
    if (family) break;
  }
  return { unitsPerEm, cmap, advance, family };
}

// ---------------------------------------------------------------- distance field
/** 1-D squared Euclidean distance transform (Felzenszwalb & Huttenlocher), in place. */
function edt1d(f, n, v, z, d) {
  let k = 0;
  v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s;
    do { const r = v[k]; s = (f[q] - f[r] + q * q - r * r) / (2 * q - 2 * r); } while (s <= z[k] && --k > -1);
    k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
  }
  for (let q = 0, j = 0; q < n; q++) { while (z[j + 1] < q) j++; const r = v[j]; d[q] = (q - r) * (q - r) + f[r]; }
}
function edt(grid, w, h) {
  const n = Math.max(w, h), f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = grid[y * w + x];
    edt1d(f, h, v, z, d);
    for (let y = 0; y < h; y++) grid[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = grid[y * w + x];
    edt1d(f, w, v, z, d);
    for (let x = 0; x < w; x++) grid[y * w + x] = Math.sqrt(d[x]);
  }
}

/** One glyph in MapLibre's format, or null if the font cannot draw it. */
function renderGlyph(cp, font, fontPath, style) {
  const px = EM * SCALE;
  const W = px * 3, H = px * 2, ox = px, oy = Math.round(px * 1.4); // origin (pen position on the baseline)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><text x="${ox}" y="${oy}" font-family="${font.family}" font-style="${style}" font-size="${px}" fill="#000">&#x${cp.toString(16)};</text></svg>`;
  const img = new Resvg(svg, { font: { fontFiles: [fontPath], loadSystemFonts: false, defaultFontFamily: font.family }, shapeRendering: 2, textRendering: 2 }).render();
  const rgba = img.pixels;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  const inside = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    if (rgba[i * 4 + 3] >= 128) {
      inside[i] = 1;
      const x = i % W, y = (i / W) | 0;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  const advance = Math.round((font.advance(font.cmap.get(cp)) * EM) / font.unitsPerEm);
  if (x1 < 0) return { id: cp, bitmap: null, width: 0, height: 0, left: 0, top: -TOP_OFFSET, advance };

  const left = Math.floor((x0 - ox) / SCALE);
  const right = Math.ceil((x1 + 1 - ox) / SCALE);
  const ascent = Math.ceil((oy - y0) / SCALE);
  const descent = Math.floor((oy - y1 - 1) / SCALE);
  const width = right - left, height = ascent - descent;

  // signed distance on the 4x drawing: outside > 0, inside < 0
  const out = new Float64Array(W * H), inn = new Float64Array(W * H);
  for (let i = 0; i < W * H; i++) { out[i] = inside[i] ? 0 : 1e20; inn[i] = inside[i] ? 1e20 : 0; }
  edt(out, W, H);
  edt(inn, W, H);

  const bw = width + 2 * BUFFER, bh = height + 2 * BUFFER;
  const bitmap = new Uint8Array(bw * bh);
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const hx = Math.min(W - 1, Math.max(0, Math.round(ox + (left + x - BUFFER + 0.5) * SCALE)));
      const hy = Math.min(H - 1, Math.max(0, Math.round(oy - (ascent - y + BUFFER - 0.5) * SCALE)));
      const i = hy * W + hx;
      const dist = (out[i] - inn[i]) / SCALE; // in 24 px units
      bitmap[y * bw + x] = Math.max(0, Math.min(255, Math.round(255 - 255 * (dist / RADIUS + CUTOFF))));
    }
  }
  return { id: cp, bitmap, width, height, left, top: ascent - TOP_OFFSET, advance };
}

// ---------------------------------------------------------------- PBF
function readRange(buf) {
  const glyphs = [];
  new PbfReader(buf).readFields((tag, _, pbf) => {
    if (tag !== 1) return;
    pbf.readMessage((t, __, p) => {
      if (t !== 3) return;
      glyphs.push(p.readMessage((f, g, q) => {
        if (f === 1) g.id = q.readVarint();
        else if (f === 2) g.bitmap = q.readBytes();
        else if (f === 3) g.width = q.readVarint();
        else if (f === 4) g.height = q.readVarint();
        else if (f === 5) g.left = q.readSVarint();
        else if (f === 6) g.top = q.readSVarint();
        else if (f === 7) g.advance = q.readVarint();
      }, { bitmap: null }));
    }, null);
  });
  return glyphs;
}

function writeRange(name, range, glyphs) {
  const pbf = new PbfWriter();
  pbf.writeMessage(1, (_, p) => {
    p.writeStringField(1, name);
    p.writeStringField(2, range);
    for (const g of glyphs.sort((a, b) => a.id - b.id)) {
      p.writeMessage(3, (__, q) => {
        q.writeVarintField(1, g.id);
        if (g.bitmap?.length) q.writeBytesField(2, g.bitmap);
        q.writeVarintField(3, g.width);
        q.writeVarintField(4, g.height);
        q.writeSVarintField(5, g.left);
        q.writeSVarintField(6, g.top);
        q.writeVarintField(7, g.advance);
      });
    }
  });
  return pbf.finish();
}

/**
 * Writes `outDir/<name>/<range>.pbf` for every range of the fallback stack (read from
 * `fallbackDir`), with each character the font can draw replaced by the font's own glyph.
 */
export async function buildCompositeStack({ name, fontPath, style = 'normal', fallbackDir, outDir, skip = () => false }) {
  const buf = await readFile(fontPath);
  const font = readTrueType(buf);
  const files = (await readdir(fallbackDir)).filter((f) => /^\d+-\d+\.pbf$/.test(f));
  await mkdir(join(outDir, name), { recursive: true });
  let own = 0, bytes = 0;
  for (const f of files) {
    const [a, b] = f.slice(0, -4).split('-').map(Number);
    const glyphs = new Map(readRange(await readFile(join(fallbackDir, f))).map((g) => [g.id, g]));
    for (const cp of font.cmap.keys()) {
      if (cp < a || cp > b || skip(cp)) continue;
      const g = renderGlyph(cp, font, fontPath, style);
      if (g) { glyphs.set(cp, g); own++; }
    }
    const data = writeRange(name, `${a}-${b}`, [...glyphs.values()]);
    await writeFile(join(outDir, name, f), data);
    bytes += data.length;
  }
  return { name, family: font.family, own, files: files.length, bytes };
}
