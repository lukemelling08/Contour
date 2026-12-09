/**
 * Minimal Mapbox Vector Tile reader: just enough to pull line features (with their
 * properties) out of one layer of a tile, as [lng, lat] coordinates. Used by the route
 * finder, which reads path tiles straight from the on-device archives.
 */
import type { LngLat } from './geo';

export interface TileLine {
  props: Record<string, string | number | boolean>;
  lines: LngLat[][];
}

class Reader {
  pos = 0;
  constructor(readonly buf: Uint8Array) {}
  varint(): number {
    let v = 0;
    let shift = 0;
    for (;;) {
      const b = this.buf[this.pos++];
      v += (b & 0x7f) * 2 ** shift;
      if (b < 0x80) return v;
      shift += 7;
    }
  }
  /** Skips a field of the given wire type. */
  skip(type: number) {
    if (type === 0) this.varint();
    else if (type === 1) this.pos += 8;
    else if (type === 2) this.pos += this.varint();
    else if (type === 5) this.pos += 4;
    else throw new Error(`MVT: unexpected wire type ${type}`);
  }
  sub(): Reader {
    const len = this.varint();
    const r = new Reader(this.buf.subarray(this.pos, this.pos + len));
    this.pos += len;
    return r;
  }
  get done() {
    return this.pos >= this.buf.length;
  }
}

const zigzag = (n: number) => (n % 2 ? -(n + 1) / 2 : n / 2);
const decoder = new TextDecoder();

function readValue(r: Reader): string | number | boolean {
  let v: string | number | boolean = '';
  while (!r.done) {
    const tag = r.varint();
    const f = tag >> 3;
    const t = tag & 7;
    if (f === 1) {
      const len = r.varint();
      v = decoder.decode(r.buf.subarray(r.pos, r.pos + len));
      r.pos += len;
    } else if (f === 2) {
      v = new DataView(r.buf.buffer, r.buf.byteOffset + r.pos, 4).getFloat32(0, true);
      r.pos += 4;
    } else if (f === 3) {
      v = new DataView(r.buf.buffer, r.buf.byteOffset + r.pos, 8).getFloat64(0, true);
      r.pos += 8;
    } else if (f === 4 || f === 5) v = r.varint();
    else if (f === 6) v = zigzag(r.varint());
    else if (f === 7) v = r.varint() !== 0;
    else r.skip(t);
  }
  return v;
}

/** Line features of `layer` in tile z/x/y, in lng/lat. */
export function readLines(data: ArrayBuffer | Uint8Array, layer: string, z: number, x: number, y: number): TileLine[] {
  const tile = new Reader(data instanceof Uint8Array ? data : new Uint8Array(data));
  while (!tile.done) {
    const tag = tile.varint();
    if (tag >> 3 !== 3 || (tag & 7) !== 2) {
      tile.skip(tag & 7);
      continue;
    }
    const lr = tile.sub();
    // First pass: the layer's name, keys, values, extent; features kept for later.
    let name = '';
    let extent = 4096;
    const keys: string[] = [];
    const values: (string | number | boolean)[] = [];
    const features: Reader[] = [];
    while (!lr.done) {
      const t = lr.varint();
      const f = t >> 3;
      if (f === 1) {
        const len = lr.varint();
        name = decoder.decode(lr.buf.subarray(lr.pos, lr.pos + len));
        lr.pos += len;
        if (name !== layer) break; // (the name comes first) not the layer wanted: skip it
      } else if (f === 2) features.push(lr.sub());
      else if (f === 3) {
        const len = lr.varint();
        keys.push(decoder.decode(lr.buf.subarray(lr.pos, lr.pos + len)));
        lr.pos += len;
      } else if (f === 4) values.push(readValue(lr.sub()));
      else if (f === 5) extent = lr.varint();
      else lr.skip(t & 7);
    }
    if (name !== layer) continue;

    const n = 2 ** z;
    const toLngLat = (px: number, py: number): LngLat => {
      const lng = ((x + px / extent) / n) * 360 - 180;
      const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + py / extent)) / n))) * 180) / Math.PI;
      return [lng, lat];
    };
    const out: TileLine[] = [];
    for (const fr of features) {
      let type = 0;
      let tags: number[] = [];
      let geom: number[] = [];
      while (!fr.done) {
        const t = fr.varint();
        const f = t >> 3;
        if (f === 2 || f === 4) {
          const sr = fr.sub();
          const arr: number[] = [];
          while (!sr.done) arr.push(sr.varint());
          if (f === 2) tags = arr;
          else geom = arr;
        } else if (f === 3) type = fr.varint();
        else fr.skip(t & 7);
      }
      if (type !== 2) continue; // lines only
      const props: TileLine['props'] = {};
      for (let i = 0; i + 1 < tags.length; i += 2) props[keys[tags[i]]] = values[tags[i + 1]];
      const lines: LngLat[][] = [];
      let cx = 0;
      let cy = 0;
      let cur: LngLat[] = [];
      for (let i = 0; i < geom.length; ) {
        const cmd = geom[i] & 7;
        const count = geom[i] >> 3;
        i++;
        if (cmd === 1 || cmd === 2) {
          for (let k = 0; k < count; k++) {
            cx += zigzag(geom[i++]);
            cy += zigzag(geom[i++]);
            if (cmd === 1) {
              if (cur.length > 1) lines.push(cur);
              cur = [];
            }
            cur.push(toLngLat(cx, cy));
          }
        }
      }
      if (cur.length > 1) lines.push(cur);
      if (lines.length) out.push({ props, lines });
    }
    return out;
  }
  return [];
}
