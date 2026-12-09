#!/usr/bin/env node
// Builds every static map asset the app needs offline, into public/:
//   public/map/fonts/<fontstack>/<range>.pbf   SDF glyphs: the old-map serif stacks, drawn here from
//                                               Libre Baskerville and IM FELL English SC (OFL), with
//                                               Noto Sans (openmaptiles/fonts v2.0) for any character
//                                               the serif fonts lack
//   public/map/sprites/sprite{,@2x}.{json,png} map icon sprite sheet (drawn here from SVG)
//   public/icons/*.png                          PWA / iOS home-screen icons
//
// Glyph ranges that MapLibre renders with the device's own fonts (CJK, Hangul, complex
// shaping scripts) are skipped: they are never requested, so shipping them would waste ~90 MB.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, rm, access } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';
import { Resvg } from '@resvg/resvg-js';
import { buildCompositeStack } from './serif-glyphs.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = join(ROOT, 'public');
const CACHE = join(ROOT, 'map-data', 'sources');

const FONT_ZIP_URL = 'https://github.com/openmaptiles/fonts/releases/download/v2.0/noto-sans.zip';
const FONT_ZIP_SHA256 = process.env.FONT_ZIP_SHA256 ?? '';
const NOTO_STACKS = ['Noto Sans Regular', 'Noto Sans Bold', 'Noto Sans Italic'];

// The map's own font stacks (named in src/map/style.ts and outdoorStyle.ts). Fonts come from
// google/fonts at a pinned commit and are checked against their SHA-256.
const GF = 'https://raw.githubusercontent.com/google/fonts';
const SERIF_STACKS = [
  { name: 'Contour Serif Regular', fallback: 'Noto Sans Regular', style: 'normal', file: 'LibreBaskerville[wght].ttf',
    url: `${GF}/b3d4b3ba7c4d54f15ed2be72d7f58b9097c3b252/ofl/librebaskerville/LibreBaskerville%5Bwght%5D.ttf`,
    sha256: '05a95421961341c5b2556285e8415df9db27dab4f4abe22b446b3c6a8b916c5d' },
  { name: 'Contour Serif Italic', fallback: 'Noto Sans Italic', style: 'italic', file: 'LibreBaskerville-Italic[wght].ttf',
    url: `${GF}/b3d4b3ba7c4d54f15ed2be72d7f58b9097c3b252/ofl/librebaskerville/LibreBaskerville-Italic%5Bwght%5D.ttf`,
    sha256: '223959683dc73ec4437bd61fabaa4b3f22209e22855ffd3aee36ba61a5116e97' },
  { name: 'Contour Display', fallback: 'Noto Sans Bold', style: 'normal', file: 'IMFeENsc28P.ttf',
    url: `${GF}/a0a380dcefcb4927f09c4439c687f03d2f10183e/ofl/imfellenglishsc/IMFeENsc28P.ttf`,
    sha256: '102324fb5434bb5da7963533426b0ad44c85bbc9e7755067535c9d11464a176b' },
];

async function fetchPinned(url, path, sha256) {
  try {
    await access(path);
  } catch {
    console.log(`Downloading ${url}`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`);
    await writeFile(path, Buffer.from(await res.arrayBuffer()));
  }
  const sha = createHash('sha256').update(await readFile(path)).digest('hex');
  if (sha !== sha256) throw new Error(`Checksum mismatch for ${path}: ${sha}`);
  return path;
}

// ---------------------------------------------------------------- fonts
async function loadUnicodePredicates() {
  const src = await readFile(join(ROOT, 'node_modules/maplibre-gl/src/util/unicode_properties.g.ts'), 'utf8');
  const extract = (fn) => {
    const m = src.match(new RegExp(`function ${fn}\\(codePoint: number\\): boolean \\{\\s*return /(.+)/gim\\.test`));
    if (!m) throw new Error(`Could not read ${fn} from maplibre-gl`);
    const re = new RegExp(m[1], 'im'); // no "g": .test() must be stateless
    return (cp) => re.test(String.fromCodePoint(cp));
  };
  const local = extract('codePointUsesLocalIdeographFontFamily');
  const complex = extract('codePointIsInComplexShapingScript');
  return (cp) => local(cp) || complex(cp);
}

async function buildFonts() {
  await mkdir(CACHE, { recursive: true });
  const zipPath = join(CACHE, 'noto-sans.zip');
  try {
    await access(zipPath);
  } catch {
    console.log(`Downloading ${FONT_ZIP_URL}`);
    const res = await fetch(FONT_ZIP_URL);
    if (!res.ok) throw new Error(`Font download failed: ${res.status}`);
    await writeFile(zipPath, Buffer.from(await res.arrayBuffer()));
  }
  const zip = await readFile(zipPath);
  const sha = createHash('sha256').update(zip).digest('hex');
  if (FONT_ZIP_SHA256 && sha !== FONT_ZIP_SHA256) throw new Error(`Font zip checksum mismatch: ${sha}`);

  const rendersLocally = await loadUnicodePredicates();
  const rangeNeeded = (start, end) => {
    for (let cp = start; cp <= end; cp++) {
      if (cp >= 0xd800 && cp <= 0xdfff) continue; // lone surrogates are not characters
      if (!rendersLocally(cp)) return true;
    }
    return false;
  };

  // Noto Sans ranges are only the fallback source for the serif stacks: not shipped.
  const files = unzipSync(new Uint8Array(zip));
  const notoDir = join(CACHE, 'noto-glyphs');
  await rm(notoDir, { recursive: true, force: true });
  const ranges = [];
  for (const [name, data] of Object.entries(files)) {
    const m = name.match(/^(.+)\/(\d+)-(\d+)\.pbf$/);
    if (!m || !NOTO_STACKS.includes(m[1])) continue;
    const [, stack, a, b] = m;
    if (!rangeNeeded(Number(a), Number(b))) continue;
    await mkdir(join(notoDir, stack), { recursive: true });
    await writeFile(join(notoDir, stack, `${a}-${b}.pbf`), data);
    if (stack === NOTO_STACKS[0]) ranges.push(`${a}-${b}`);
  }

  const outDir = join(PUBLIC, 'map', 'fonts');
  await rm(outDir, { recursive: true, force: true });
  await mkdir(join(CACHE, 'fonts'), { recursive: true });
  let bytes = 0;
  for (const s of SERIF_STACKS) {
    const fontPath = await fetchPinned(s.url, join(CACHE, 'fonts', s.file), s.sha256);
    const r = await buildCompositeStack({ name: s.name, fontPath, style: s.style, fallbackDir: join(notoDir, s.fallback), outDir, skip: rendersLocally });
    console.log(`  ${s.name}: ${r.own} glyphs from ${r.family}, the rest from ${s.fallback} (${r.files} ranges)`);
    bytes += r.bytes;
  }
  // The app's glyph guard uses this list so a missing range never triggers a network request.
  await writeFile(join(outDir, 'ranges.json'), JSON.stringify({ stacks: SERIF_STACKS.map((s) => s.name), ranges }));
  console.log(`Fonts: ${SERIF_STACKS.length} stacks, ${(bytes / 1e6).toFixed(1)} MB (Noto zip sha256 ${sha})`);
}

// ---------------------------------------------------------------- sprites
// Each icon is drawn at 1x in a viewBox matching its pixel size. Circle badges follow the
// Google-Maps convention: coloured disc, white glyph, thin white ring.
const badge = (fill, glyph, size = 18) => ({
  w: size,
  h: size,
  svg: `<circle cx="${size / 2}" cy="${size / 2}" r="${size / 2 - 0.5}" fill="#fff"/>
        <circle cx="${size / 2}" cy="${size / 2}" r="${size / 2 - 1.75}" fill="${fill}"/>
        <g transform="translate(${(size - 12) / 2} ${(size - 12) / 2})" fill="#fff" stroke="none">${glyph}</g>`,
});

const ICONS = {
  peak: { w: 12, h: 11, svg: `<path d="M6 1 L11.3 10.2 H0.7 Z" fill="#8d6e53" stroke="#fff" stroke-width="1.1" stroke-linejoin="round"/>` },
  saddle: { w: 10, h: 10, svg: `<path d="M1 3 Q5 9 9 3" fill="none" stroke="#8d6e53" stroke-width="1.6" stroke-linecap="round"/>` },
  railway: badge('#5c6bc0', `<rect x="3" y="1.5" width="6" height="7" rx="1.6"/><rect x="4" y="3" width="4" height="2" fill="#5c6bc0"/><circle cx="4.6" cy="6.8" r=".7" fill="#5c6bc0"/><circle cx="7.4" cy="6.8" r=".7" fill="#5c6bc0"/><path d="M4 9 L3 11 M8 9 L9 11" stroke="#fff" stroke-width="1"/>`),
  airport: badge('#5c6bc0', `<path d="M6 .8c.5 0 .8.5.8 1v3.1l4 2.3v1.2l-4-1.2v2.4l1.2.9v1l-2-.6-2 .6v-1l1.2-.9V7.2l-4 1.2V7.2l4-2.3V1.8c0-.5.3-1 .8-1z"/>`),
  parking: badge('#4285f4', `<path d="M4 2h2.8a2.6 2.6 0 0 1 0 5.2H5.6V10H4zM5.6 3.4v2.4h1.1a1.2 1.2 0 0 0 0-2.4z"/>`),
  toilets: badge('#78909c', `<circle cx="3.6" cy="2.4" r="1.1"/><circle cx="8.4" cy="2.4" r="1.1"/><path d="M2.4 4h2.4v6H2.4zM8.4 4l1.9 4H6.5z"/><rect x="7.6" y="7.5" width="1.6" height="2.5"/>`),
  information: badge('#78909c', `<circle cx="6" cy="2.6" r="1.2"/><path d="M4.6 5h2.4v4.4h1v1.2H4.4V9.4h1V6.2h-.8z"/>`),
  viewpoint: badge('#0f9d58', `<path d="M1 6c1.6-2.6 3.3-3.6 5-3.6s3.4 1 5 3.6c-1.6 2.6-3.3 3.6-5 3.6S2.6 8.6 1 6z"/><circle cx="6" cy="6" r="1.9" fill="#0f9d58"/>`),
  campsite: badge('#0f9d58', `<path d="M6 1.6 11 10.4H1z"/><path d="M6 6.2 7.6 10.4H4.4z" fill="#0f9d58"/>`),
  park: badge('#34a853', `<path d="M6 1.2c2 0 3.4 1.6 3.4 3.4 0 1.7-1.2 3-2.7 3.3V11H5.3V7.9C3.8 7.6 2.6 6.3 2.6 4.6 2.6 2.8 4 1.2 6 1.2z"/>`),
  hospital: badge('#e53935', `<path d="M4.8 2h2.4v2.8H10v2.4H7.2V10H4.8V7.2H2V4.8h2.8z"/>`),
  beer: badge('#f29900', `<path d="M3 2.4h5v1.2h1.6a1 1 0 0 1 1 1v2.4a1 1 0 0 1-1 1H8V10H3zM8 4.6v2.2h1.4V4.6z"/>`),
  cafe: badge('#f29900', `<path d="M2.4 3h6.2v4a2.6 2.6 0 0 1-2.6 2.6H5A2.6 2.6 0 0 1 2.4 7zM8.6 4h.6a1.5 1.5 0 0 1 0 3h-.6V5.8h.5a.4.4 0 0 0 0-.8h-.5z"/><rect x="2" y="10.2" width="7" height="1"/>`),
  attraction: badge('#12b5cb', `<path d="M6 1.2l1.4 3.1 3.4.4-2.5 2.3.7 3.4L6 8.7 3 10.4l.7-3.4L1.2 4.7l3.4-.4z"/>`),
  castle: badge('#12b5cb', `<path d="M1.8 2h1.6v1.4h1V2H5.8v1.4h.4V2h1.4v1.4h1V2h1.6v4.2l-.8.8V10.4H2.6V7l-.8-.8zM5 7.6v2.8h2V7.6a1 1 0 0 0-2 0z"/>`),
  // outdoor layer features
  bothy: badge('#8d4b2a', `<path d="M6 1.4 11 5.6V10.6H1V5.6z"/><rect x="4.9" y="7" width="2.2" height="3.6" fill="#8d4b2a"/>`),
  hut: badge('#8d4b2a', `<path d="M6 1.4 11 5.6V10.6H1V5.6z"/><path d="M3.4 10.6V7.4h5.2v3.2z" fill="#8d4b2a"/>`),
  shelter: badge('#8d6e53', `<path d="M6 1.6 11.2 6H9.6V10.6H8.2V6H3.8V10.6H2.4V6H.8z"/>`),
  trig: { w: 13, h: 13, svg: `<path d="M6.5 1 12 11.6H1z" fill="#fff" stroke="#1d4f91" stroke-width="1.3" stroke-linejoin="round"/><circle cx="6.5" cy="8" r="1.5" fill="#1d4f91"/>` },
  spring: badge('#1a73e8', `<path d="M6 1.4C7.6 3.8 9 5.6 9 7.4a3 3 0 0 1-6 0C3 5.6 4.4 3.8 6 1.4z"/>`),
  water: badge('#1a73e8', `<path d="M3 2h6v1.4H6.8v1.4a2.6 2.6 0 0 1 2.4 2.6V10.6H2.8V7.4a2.6 2.6 0 0 1 2.4-2.6V3.4H3z"/>`),
  waterfall: badge('#1a73e8', `<path d="M2 2h8v1.4H8.6v7.2H7.2V3.4H6.7v7.2H5.3V3.4h-.5v7.2H3.4V3.4H2z"/>`),
  cave: badge('#5f6368', `<path d="M1 10.6 4 3.4l2 1.8 2-2.6 3 8zM4.6 10.6a1.4 2.6 0 0 1 2.8 0z" fill-rule="evenodd"/>`),
  cairn: { w: 11, h: 11, svg: `<ellipse cx="5.5" cy="9" rx="4.4" ry="1.6" fill="#8d6e53" stroke="#fff" stroke-width=".8"/><ellipse cx="5.5" cy="6.2" rx="3.2" ry="1.4" fill="#8d6e53" stroke="#fff" stroke-width=".8"/><ellipse cx="5.5" cy="3.6" rx="1.9" ry="1.2" fill="#8d6e53" stroke="#fff" stroke-width=".8"/>` },
  guidepost: { w: 12, h: 13, svg: `<rect x="5.2" y="2" width="1.6" height="10.5" fill="#7a5a3c" stroke="#fff" stroke-width=".6"/><path d="M1 2.2h7.4l2 1.6-2 1.6H1z" fill="#7a5a3c" stroke="#fff" stroke-width=".8"/>` },
  stile: { w: 11, h: 11, svg: `<path d="M2 1.5v8.5M9 1.5v8.5M.8 4.2h9.4M.8 7.4h9.4" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/><path d="M2 1.5v8.5M9 1.5v8.5M.8 4.2h9.4M.8 7.4h9.4" stroke="#6d4c33" stroke-width="1.2" stroke-linecap="round"/>` },
  gate: { w: 11, h: 11, svg: `<path d="M1.5 2v8M9.5 2v8M1.5 3h8M1.5 9h8M1.5 9l8-6" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/><path d="M1.5 2v8M9.5 2v8M1.5 3h8M1.5 9h8M1.5 9l8-6" stroke="#6d4c33" stroke-width="1.1" stroke-linecap="round"/>` },
  dot: { w: 8, h: 8, svg: `<circle cx="4" cy="4" r="3.2" fill="#fff" stroke="#80868b" stroke-width="1.2"/>` },
  capital: { w: 12, h: 12, svg: `<circle cx="6" cy="6" r="5" fill="#fff" stroke="#5f6368" stroke-width="1.3"/><circle cx="6" cy="6" r="2.4" fill="#5f6368"/>` },
};

// Stretchable road shields (UK conventions: motorway blue, primary green w/ yellow text, B/other white).
const SHIELDS = {
  'shield-motorway': { fill: '#2f6cc4', stroke: '#fff' },
  'shield-primary': { fill: '#2e7d4f', stroke: '#fff' },
  'shield-other': { fill: '#ffffff', stroke: '#9aa0a6' },
};

async function buildSprites() {
  const outDir = join(PUBLIC, 'map', 'sprites');
  await mkdir(outDir, { recursive: true });
  const entries = [
    ...Object.entries(ICONS).map(([name, i]) => ({ name, ...i })),
    ...Object.entries(SHIELDS).map(([name, s]) => ({
      name,
      w: 24,
      h: 18,
      svg: `<rect x="0.75" y="0.75" width="22.5" height="16.5" rx="3" fill="${s.fill}" stroke="${s.stroke}" stroke-width="1.5"/>`,
      shield: true,
    })),
  ];
  for (const ratio of [1, 2]) {
    // Simple shelf packing in one row-wrapped strip.
    const pad = 2;
    const maxW = 128;
    let x = 0, y = 0, rowH = 0;
    const json = {};
    const parts = [];
    for (const e of entries) {
      if (x + e.w + pad > maxW) { x = 0; y += rowH + pad; rowH = 0; }
      json[e.name] = {
        x: x * ratio, y: y * ratio, width: e.w * ratio, height: e.h * ratio, pixelRatio: ratio,
        ...(e.shield ? { stretchX: [[4 * ratio, 20 * ratio]], stretchY: [[4 * ratio, 14 * ratio]], content: [4 * ratio, 2 * ratio, 20 * ratio, 16 * ratio] } : {}),
      };
      parts.push(`<g transform="translate(${x} ${y})">${e.svg}</g>`);
      x += e.w + pad;
      rowH = Math.max(rowH, e.h);
    }
    const H = y + rowH;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${maxW * ratio}" height="${H * ratio}" viewBox="0 0 ${maxW} ${H}">${parts.join('')}</svg>`;
    const png = new Resvg(svg, { fitTo: { mode: 'width', value: maxW * ratio } }).render().asPng();
    const suffix = ratio === 1 ? '' : `@${ratio}x`;
    await writeFile(join(outDir, `sprite${suffix}.png`), png);
    await writeFile(join(outDir, `sprite${suffix}.json`), JSON.stringify(json));
  }
  console.log(`Sprites: ${entries.length} icons`);
}

// ---------------------------------------------------------------- app icons
const appIcon = (maskable) => {
  const inset = maskable ? 0 : 0; // full-bleed artwork; iOS/Android apply their own mask
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2f9e6b"/><stop offset="1" stop-color="#1b6e4b"/></linearGradient></defs>
  <rect x="${inset}" y="${inset}" width="${512 - inset * 2}" height="${512 - inset * 2}" fill="url(#g)"/>
  <g fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round" transform="translate(256 270) scale(${maskable ? 0.78 : 0.9}) translate(-256 -270)">
    <path d="M96 376 C150 300 196 300 236 330 C272 356 306 352 334 312 C362 272 394 262 424 290" stroke-width="22" opacity=".55"/>
    <path d="M130 330 C176 262 214 262 246 286 C276 308 300 304 322 270 C346 234 372 228 396 250" stroke-width="22" opacity=".75"/>
    <path d="M176 278 C210 222 240 220 262 238 C284 256 300 252 316 228 C332 204 350 198 366 212" stroke-width="22"/>
    <path d="M256 120 L300 200 H212 Z" fill="#fff" stroke-width="14"/>
  </g>
</svg>`;
};

async function buildIcons() {
  const outDir = join(PUBLIC, 'icons');
  await mkdir(outDir, { recursive: true });
  const out = [
    ['icon-192.png', 192, false],
    ['icon-512.png', 512, false],
    ['maskable-512.png', 512, true],
    ['apple-touch-icon.png', 180, false],
    ['favicon-32.png', 32, false],
  ];
  for (const [file, size, maskable] of out) {
    const png = new Resvg(appIcon(maskable), { fitTo: { mode: 'width', value: size } }).render().asPng();
    await writeFile(join(outDir, file), png);
  }
  await writeFile(join(outDir, 'icon.svg'), appIcon(false));
  console.log(`Icons: ${out.length} PNGs`);
}

await buildFonts();
await buildSprites();
await buildIcons();
