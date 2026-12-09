# Contour: offline UK walking map

Contour is a mobile-first web app (PWA). It shows a map of the whole United Kingdom, Great Britain and Northern Ireland, made for walkers, and the map keeps working with no internet once its data has been installed on the device.

- **Base map:** OpenStreetMap (Geofabrik UK extract) → [Planetiler](https://github.com/onthegomap/planetiler) (OpenMapTiles schema) → a PMTiles archive.
- **Walking layer:** a custom Planetiler profile builds a second archive with:
  - footpaths, bridleways, byways and tracks, coloured by their **rights-of-way status** from OSM tags
  - **walking routes**: National Trails, Scotland's Great Trails, regional and local routes
  - **CRoW open access land** for England (Natural England) and Wales (Natural Resources Wales)
  - national parks, National Landscapes (AONBs) and National Scenic Areas
  - walker features: bothies, huts, shelters, trig pillars, water, viewpoints, stiles and gates
- **Elevation:** the Copernicus GLO-30 DEM, as Terrarium-encoded tiles. The device draws **hill shading** and generates **contour lines** (10 m interval when zoomed in) from them, and reads the height under a tap.
- **Rendering:** MapLibre GL JS 6 with an old-map style on neutral paper (no yellow cast: sea-green water, sage woods, grey-brown relief, sepia contours, inked rivers and rights of way, serif lettering, faint paper edges) and a plain content set: **no roads, railways, ferries, buildings, POIs, airports, city and town labels, or walking-route bands**. Rivers show at every zoom (major ones when zoomed out, smaller ones as you zoom in). Walker features (bothies, huts, springs, trig pillars, stiles…) appear as small coloured squares, each with its own icon, when the eye button above the location button is turned on (off by default; bothies, huts, shelters and campsites from zoom 8, trig pillars, viewpoints, waterfalls, caves and water from zoom 11, stiles, gates, cairns and signposts from zoom 13). They come from OpenStreetMap with ruined, disused and private entries removed, shelters limited to real walkers' shelters, campsites to ones that take tents, and viewpoints to named ones. With the eye on and a Wi-Fi connection, 30 hand-picked **highlights** (summits, waterfalls, coast and gorges) show at every zoom; tapping one opens a description and photo from Wikipedia (text CC BY-SA, photo licence linked) for 20 seconds; `node scripts/build-hotspots.mjs` refreshes them. **Routes** tab: a page listing your saved routes, with *New route* at the top. Choose a start (or *Start from my location*) and a finish on the map and the route is found for you (`src/routes/router.ts`): it reads the path network straight from the on-device map files (outdoor paths and rights of way, plus streets, lanes and tracks from the base map) in a corridor round the two points, so it works offline and is not limited to what is on screen (legs up to 60 km). Drag the line to pull it through a new stop, drag a stop to move it, tap a stop to remove it; Undo and Clear. New routes are named Route 1, Route 2… and recorded walks Walk 1, Walk 2… (or after the route walked). The panel shows distance, climb (from the terrain data), a time estimate (Naismith's rule) and a height profile. Open a saved route to see it, rename it, *Edit* it or *Walk it*; the ⋯ button on each row renames or deletes it.

**Completed** tab: walks you have recorded, with *Record a walk* at the top. Recording tracks your location while the app is open (the screen is kept awake), survives a reload, can be paused, and shows the route being walked if you started from *Walk it*. Everything is kept on the device (localStorage).

Tap popups show a photo: offline from `uk.photos.bin` (an optional part of the map download, built by `node scripts/build-photos.mjs` from Wikimedia Commons: the highlights, bothies and huts, and summits with their own Wikipedia article and a Wikidata photo; each photo's author and licence are shown under it), otherwise looked up online from Wikimedia (the named place's own Wikipedia photo, or the nearest geotagged Commons photo); "No image" when there is none. Land not free to walk through (military land and ranges, airfields, prisons, working quarries, areas tagged `access=no`) is hatched in black. Panning past one shows a small popup with what it is and how far away it is. **Tapping** a path, feature or access area shows a short popup beside the tap (what it is and its rights-of-way status) with a countdown bar; tap anywhere to close it. Paths with no designation in the data are shown as "Public access unknown". Location starts automatically and the map opens on your last known position.
- **Opening screen:** "Contour" on dark green over slowly drifting contour lines. While no map is installed it offers the download: tick any of the **12 regions** (Highlands & Islands, Southern Scotland, Northern Ireland, North East, North West, Yorkshire & Humber, Wales, East and West Midlands, East of England, London & South East, South West) or **Whole UK**. Each ticked region adds its own colour to the main bar, sized by its share of the whole UK, and the label gives the total. Tap the bar to download. **Cancel** stops the download, deletes everything saved so far and brings the choice back. **or use online mode** opens the map straight away, reading tiles from the server as needed (nothing saved; needs a connection).
- **Offline:** the chosen regions are installed into the browser's **Origin Private File System (OPFS)**, and every file is SHA-256-verified. A **service worker** serves the vector archives back to the map with **HTTP Range** support and precaches the app shell, fonts, sprites and icons. The page reads terrain straight from OPFS.
- **No external services at runtime:** no tile APIs, CDNs or fonts are fetched from anywhere except the app's own origin. Nothing falls back to online tiles.

> **Rights of way are not legal advice.** Their status comes from OpenStreetMap volunteers' `designation=*` tags, not the councils' definitive maps, which have no open UK-wide dataset. Tags can be missing or out of date. The app says this in the credits line along the bottom of the map. Scotland has general access rights instead of a rights-of-way network.

Route planning, saved places and a profile appear in the bottom bar as disabled placeholders.

---

## Contents

1. [Requirements](#requirements)
2. [Quick start](#quick-start)
3. [Generating the UK map archive](#generating-the-uk-map-archive)
4. [Running](#running)
5. [Testing offline](#testing-offline)
6. [Testing on an iPhone](#testing-on-an-iphone)
7. [Storage and its limits](#storage-and-its-limits)
8. [Architecture](#architecture)
9. [Deploying](#deploying)
10. [Test status](#test-status)

---

## Requirements

| Tool | Version | Used for |
|---|---|---|
| Node.js | 20+ (developed on 26 LTS) | app, build, scripts |
| Java | 21+ | Planetiler (map generation only) |
| [uv](https://docs.astral.sh/uv/) | any recent | terrain and access-land preparation (Python with GDAL/rasterio, fetched by uv) |
| Disk | ~20 GB free | OSM extract, DEM sources and archives during generation |
| RAM | 8 GB+ recommended | Planetiler |

## Quick start

```bash
npm install
npm run assets        # fonts (glyph PBFs), sprite sheet, app icons → public/
npm run map:build     # build every map file into map-data/ (1–2 h, see below)
npm run map:verify    # check all files against the manifest, sample tiles and summit heights
npm run build
npm run preview       # http://localhost:4173
```

Open the app, tick the regions you want (or **Whole UK**) and tap the bar. When the download panel closes and the map appears, the map works offline.

## Generating the UK map archive

`scripts/build-map-data.sh` (`npm run map:build`) builds everything into `map-data/` in stages. Each stage can be re-run and gives the same result. Run a subset with `scripts/build-map-data.sh outdoor places manifest`, or use `npm run map:outdoor` or `npm run map:terrain`.

| Stage | Output | What it does |
|---|---|---|
| `base` | `uk.pmtiles` (1.6 GB) | Downloads a pinned Planetiler release (`v0.11.1`, SHA-256 checked) and the Geofabrik UK extract (England, Scotland, Wales, NI; resumable, MD5 checked). Runs the OpenMapTiles profile at z0–14, with house numbers, buildings, POIs, roads and airports excluded (walker points come from the outdoor layer) and names in English, Welsh, Gaelic and Irish. |
| `outdoor` | `uk-outdoor.pmtiles` | Fetches CRoW access land (`scripts/fetch-access-land.sh`), reprojects it with `prepare-access-land.py`, then runs `scripts/outdoor/OutdoorProfile.java` (a Planetiler profile run with Java's single-file launcher, so no build tool is needed). Layers: `paths`, `routes`, `access`, `protected`, `protected_label`, `rivers` (every zoom from z4), `features`. |
| `terrain` | `uk-terrain.pmtiles` (187 MB) | `scripts/build-terrain.py` downloads the 93 Copernicus GLO-30 tiles covering GB and NI from the public AWS bucket (no account needed). It resamples them to 512 px Web Mercator tiles at z5–11 (~22 m/px), encodes Terrarium RGB as lossless WebP, and leaves out the sea and the Republic of Ireland. |
| `places` | `uk.places.json` | Offline search index: settlements, islands, summits, lakes and national parks from the base map, plus walking routes and bothies from the outdoor layer. |
| `regions` | `regions/*.pmtiles` (2.1 GB) | `scripts/split-regions.py` (`uv run`) cuts the base, outdoor and terrain archives into 12 regions using the Natural Earth admin-1 region outlines. Each region holds every tile within 2 km of it over land and 12 km out to sea, so neighbouring regions join seamlessly. Tiles are copied unchanged. The app reads all installed regions as one map. Takes about 5 minutes. |
| `manifest` | `uk.manifest.json` | Lists every file with its byte size and SHA-256, and each region's total size. When `map-data/regions/` exists the manifest lists the region files instead of the whole-UK archives. The `version` is a hash of the file hashes. |

You can override the defaults with `PLANETILER_VERSION`, `JAVA_HEAP` (default `6g`) and `MAXZOOM` (default `14`).

**Data sources and licences**

| Data | Source | Licence / attribution |
|---|---|---|
| Base map, paths, rights-of-way tags, routes, features, protected areas | OpenStreetMap via Geofabrik | © OpenStreetMap contributors, ODbL |
| Open access land, England | Natural England, *CRoW Act 2000 – Access Layer* | OGL v3. © Natural England; contains OS data © Crown copyright and database right |
| Open access land, Wales | Natural Resources Wales: open country and registered common land (DataMapWales WFS) | OGL v3. © Natural Resources Wales |
| Elevation | Copernicus DEM GLO-30 | © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018, provided under COPERNICUS by the EU and ESA |

The app shows these attributions in the map and in the data panel.

**How rights of way are derived from OSM.** `designation=public_footpath | public_bridleway | restricted_byway | byway_open_to_all_traffic | core_path` sets the status. Permissive paths come from `designation=permissive_*` or `foot|horse|access=permissive`. A path tagged private or `no` for walkers is drawn faded. Pavements and crossings are dropped. A right of way along a road, such as a byway or an unsurfaced road, is drawn over the road. Paths are also tagged with `prow_ref`, `sac_scale`, `trail_visibility` and `surface`, all shown when you tap.

**Updating.** Re-run the stages you need, then `manifest`. Installed apps show "A newer UK map is available" when they are next online, and never update by themselves. Files are stored under content-addressed names, so an update downloads **only the files that changed**: rebuilding the terrain alone means a ~190 MB update, not 1.8 GB. The old map keeps working until the new files are fully downloaded and verified. A device with a Phase 1 install (base map only) is migrated automatically and offered just the outdoor and terrain files.

`npm run assets` (`scripts/build-assets.mjs`) generates the style's other offline assets:
- **Glyphs:** three serif stacks built by `scripts/serif-glyphs.mjs`: *Contour Serif Regular* and *Italic* (Libre Baskerville) and *Contour Display* (IM FELL English SC), both SIL OFL 1.1, fetched from `google/fonts` at a pinned commit with SHA-256 checks. Characters those fonts lack come from Noto Sans (`openmaptiles/fonts` v2.0). Ranges that MapLibre draws with the device's own fonts (CJK, Hangul, complex-shaping scripts) are left out, which keeps the glyphs to ~11 MB.
- **Sprite sheet** (1× and 2×): POI and walker-feature icons (bothy, shelter, trig pillar, water, stile, gate…), summit triangles and UK-style road shields, drawn from SVG.
- **PWA and iOS icons.**

## Running

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server at http://localhost:5173 (service worker enabled in dev, but **test offline against a production build**) |
| `npm run build` | Type-checks and builds `dist/` and `dist/sw.js` |
| `npm run preview` | Serves `dist/`, with `map-data/` at `/data/` (Range-capable) |
| `npm run preview:https` | Same, over HTTPS on your LAN, for phones |
| `npm run test:offline` | Automated end-to-end offline test (below) |
| `npm run test:integrity` | Automated test of interrupted download, resume, verify, damaged and missing data |

The `/data/` route is only the **install source** the archive is downloaded from. The map never reads tiles from it.

## Testing offline

### Automated (headless Chromium)

```bash
npm run build && npm run test:offline
```

`scripts/test-offline.mjs` runs these steps:
1. Starts `vite preview`, opens the app at 390×844 with touch, and installs the map **through the UI**. This is the real download, hashing and verification.
2. **Closes the browser and stops the server.** It relaunches the same browser profile with the network disabled, which is the same as reopening the app with no internet.
3. Checks:
   - the app shell comes from the service worker
   - the app reports the map as installed (`data-map="ready"` on `.app`)
   - the initial view covers GB and NI
   - range requests return 206 for normal and suffix ranges and 416 for an unsatisfiable range
4. Renders London, Snowdon, the Lake District, the Highlands and Belfast at **375, 390 and 430 px** widths and checks that the expected layers render: footpaths, summits, water, rivers and national parks, with no road layers and every layer visible.
5. Runs an offline search ("Ben Nev" → Ben Nevis), then tests geolocation with permission granted (blue dot) and denied (error message).
6. Asserts that **no request left the origin** and that **every app, style and tile request was answered by the service worker**.

Screenshots are written to `test-results/`. Use `--keep-profile` to reuse an installed map on re-runs.

### By hand on a desktop (Chrome or Edge)

1. `npm run build && npm run preview`, then open http://localhost:4173 and tap **Whole UK**, then the bar. Wait for **"UK map on device"**.
2. **Stop the preview server** (Ctrl-C). This is the strongest test, because the origin itself is gone. Optionally also tick DevTools › Network › **Offline**, or turn off Wi-Fi.
3. Close the tab or browser, reopen http://localhost:4173, and pan and zoom anywhere in the UK.
4. DevTools › Network shows every request as "(ServiceWorker)". Requests to `/local-map/base.pmtiles` and `/local-map/outdoor.pmtiles` return **206 Partial Content** and carry the header `X-Contour-Local: opfs`. Terrain makes no requests at all, because the page reads it from OPFS directly.
5. DevTools › Application › Storage shows the files under OPFS (`map/base-<hash>.pmtiles`, `outdoor-…`, `terrain-…`, `places-…`).

### Detecting incomplete or missing data

These are automated in `npm run test:integrity`:

- **Partial download:** close the tab mid-download and reopen it. The panel shows "Download incomplete: X of Y saved" and a **Resume download** button. The resumed download re-hashes the saved part and continues from that byte.
- **Missing or evicted data:** DevTools › Application › Storage › *Clear site data*, then reload. The app reports "Map not installed".
- **Damaged data:** a truncated or missing file is caught at start-up, and the map-data panel opens and names which file. **Download again** fetches only the damaged file.

## Testing on an iPhone

Service workers, OPFS and geolocation need HTTPS, and iOS only registers service workers for **trusted** certificates.

1. Create a locally-trusted certificate with [mkcert](https://github.com/FiloSottile/mkcert):
   ```bash
   mkcert -install
   mkdir -p certs && mkcert -cert-file certs/cert.pem -key-file certs/key.pem <your-LAN-IP> localhost
   ```
2. Install mkcert's root CA on the iPhone. AirDrop `$(mkcert -CAROOT)/rootCA.pem` to the phone, install the profile, then turn on full trust under Settings › General › About › Certificate Trust Settings.
3. Run `npm run build && npm run preview:https` and open `https://<your-LAN-IP>:4173` in Safari.
4. Tap Share › **Add to Home Screen**, then open **Contour** from the Home Screen. Download the map on Wi-Fi and keep the app in the foreground. If iOS suspends it, reopening resumes the download.
5. Turn on **Aeroplane Mode**, swipe the app away in the app switcher, reopen it from the Home Screen, and check that the map, search and location all work.

Check these on the device:
- pinch zoom, two-finger rotate, and one-finger pan
- no page scrolling or zooming
- safe areas around the notch and home indicator
- portrait and landscape
- the location button: allow, deny, and no signal

## Storage and its limits

- The map files (about 1.8 GB in total for the 7 Dec 2026 extract) are stored in OPFS. This is private app storage, not Files or Photos.
- When you start a download, the app requests **persistent storage** (`navigator.storage.persist()`). Chrome grants it on its own judgement. Safari ties persistence to Home Screen web apps.
- **iOS Safari tabs:** WebKit may delete script-writable storage, OPFS included, for sites you haven't used for 7 days. **Home Screen apps are exempt.** The app warns about this in Safari and recommends Add to Home Screen.
- Quota is checked with `navigator.storage.estimate()` before downloading. If there isn't room, the download is blocked with an explanation. Running out of space part-way is also handled, and the saved part is kept for resuming. Chromium under-reports OPFS in `estimate().usage`, so the panel shows the real size of the map files measured from OPFS.
- Clearing site data or browsing history deletes the map. The app detects this at start-up and offers to re-download.
- Private or incognito windows can't keep the map.

## Architecture

```
src/
  config.ts                 URLs, OPFS names, UK bounds
  main.tsx, App.tsx         layout and wiring only
  map/                      RENDERING
    MapView.tsx             MapLibre instance, pmtiles:// protocol, layer toggles
    style.ts                the light base style (OpenMapTiles schema) + assembly
    outdoorStyle.ts         rights of way, routes, access land, protected areas, contours,
                            hill shading, features
    terrain.ts              terrain from OPFS → raster-dem (hill shading) + maplibre-contour
                            (contours, in-page, fetcher replaced), height at a point
    featureInfo.ts          what is under a tap, in plain words
    useOverlays.ts          which layers are on (remembered on the device)
    archiveSource.ts        PMTiles byte source: service worker → OPFS (never network)
    overlays.ts             user-location and search-highlight layers
    padding.ts              safe-area-aware map padding
  offline/                  STORAGE + OFFLINE MANAGEMENT
    types.ts                manifest / installed-record formats, content-addressed names
    opfs.ts                 OPFS helpers shared by page, worker and service worker;
                            migrates Phase 1 install records
    downloadWorker.ts       multi-file resumable Range download → OPFS, incremental SHA-256,
                            reuse of unchanged files, verification
    archiveStatus.ts        start-up detection: missing / partial / corrupt / ready
    useMapArchive.ts        React hook: install, pause, verify, delete, update check
    storage.ts              quota, persistence, platform hints
    useConnectivity.ts      online/offline with a real reachability probe
    serviceWorker.ts        registration, messaging, safe reload into new app versions
  sw.ts                     SERVICE WORKER: precache + Range server for /local-map/{base,outdoor}.pmtiles
  geo/useGeolocation.ts     GEOLOCATION (independent of the map)
  search/placeIndex.ts      offline search: places, summits, routes, bothies (lazy-loaded)
  components/               SearchBar, MapControls (compass), LocateButton, BottomNav, Toast,
                            MapDataSheet (lazy), FeatureCard, SpriteIcon
scripts/
  build-map-data.sh         staged build of every map file + manifest
  outdoor/OutdoorProfile.java  Planetiler profile for the walking layer
  fetch-access-land.sh, prepare-access-land.py   CRoW access land (NE + NRW)
  build-terrain.py          Copernicus GLO-30 → Terrarium WebP PMTiles
  build-places-index.mjs    search index from the archives
  write-manifest.mjs        sizes + hashes of all files
  build-assets.mjs          glyphs, sprites, icons
  verify-map-data.mjs       file, tile-content and summit-height checks
  test-offline.mjs, test-integrity.mjs   end-to-end tests
```

**Where map bytes come from at runtime.**
- **Vector archives:** MapLibre requests `pmtiles:///local-map/{base|outdoor}.pmtiles/{z}/{x}/{y}`. The PMTiles protocol asks `LocalArchiveSource` for byte ranges, which it fetches from `/local-map/….pmtiles` with a `Range` header. The service worker answers from the OPFS file with `206 Partial Content`. No file exists at those paths on the server, so a request can't reach the network by accident. If the page isn't controlled by the service worker (first visit, or a hard reload), the source reads the same OPFS file directly.
- **Terrain:** `terrain.ts` opens the terrain archive with a pmtiles `FileSource` on the OPFS file and registers two in-page MapLibre protocols:
  - one serves raster-dem tiles for hill shading
  - one runs maplibre-contour **in the page, with its tile fetcher replaced by the OPFS read**, so it never issues an HTTP request, not even to the service worker

**Install integrity.**
- Each file downloads as a streamed Range request, retried with back-off. The file's length is its resume point, and the bytes are SHA-256-hashed as they arrive.
- `installed.json` is written **last**, after every file's size, hash and (for archives) PMTiles header have been verified.
- File names are `<id>-<sha-prefix>.<ext>`, so a new version never overwrites a file in use, and unchanged files are kept.
- A new app version that takes over while the page is open reloads the page, but only when no download is running.

**Performance choices:**
- device pixel ratio capped at 2
- no pitch or 3D
- per-layer `minzoom` keeps low zooms cheap: buildings from z14, paths from z11–12, contours from z10
- contour intervals scale with zoom: 100 m at z10, 50 m at z11, 20 m at z12, 10 m from z13
- tile requests are cancelled while zooming
- download and hashing run in a Web Worker
- search index and panels are lazy-loaded

**Extending to route planning.** Add a GeoJSON source and layers in `map/overlays.ts`, and a `routes/` module beside `geo/` and `search/`. The outdoor `paths` layer already carries rights-of-way status, difficulty and surface for a routing UI.

## Deploying

Host `dist/` over **HTTPS** as static files. Put the files listed in `map-data/uk.manifest.json` (`uk.pmtiles`, `uk-outdoor.pmtiles`, `uk-terrain.pmtiles`, `uk.places.json`) and the manifest itself at `/data/` on the same origin. The server must:
- support **byte-range requests** (`Accept-Ranges: bytes`, 206). Nginx, Caddy, S3 and Cloudflare R2 all do.
- serve `index.html` and `sw.js` with `Cache-Control: no-cache`, so updates propagate
- serve `/data/uk.manifest.json` with `no-cache`

## Test status

### Verified (7 Dec 2026, Linux, Playwright headless Chromium 159, SwiftShader WebGL)

> These results were recorded before the plain-map changes (no roads, buildings or POIs; no status chip or layers panel). Re-run after the next map build.

**Map data** (`npm run map:verify`):
- `uk.pmtiles` is 1,607,360,747 bytes, z0–14. Its SHA-256 matches the manifest.
- Its bounds cover GB, NI, Scilly and Shetland.
- Sample z14 tiles have roads, paths, buildings, peaks and water: London (447 paths and tracks), Snowdon, Belfast, the Cairngorms and Lerwick.
- The search index holds 90,153 places, summits, lakes and national parks.

**Offline** (`npm run test:offline`, all checks pass from a fresh profile):
- The map was installed through the UI in 62 s from localhost, with SHA-256 verified.
- After the browser was closed, **the server process was stopped (port confirmed closed)** and the browser was relaunched with the network disabled:
  - the app shell loaded from the service worker
  - the chip showed **Offline** and **UK map on device**
  - the initial view showed GB and NI
- The service worker's Range handling:
  - `bytes=0-126` → 206 with the PMTiles magic
  - suffix range → 206
  - out-of-range → 416
- These views rendered offline at 375, 390 and 430 px:
  - London z14: roads, buildings, footways, road labels
  - Snowdon z14: trails, summits
  - Lake District, Eryri (national park), Highlands, Belfast
- Offline search "Ben Nev" → Ben Nevis, 1,345 m.
- Geolocation granted → blue dot. Denied → clear error message.
- Portrait, landscape and desktop layouts screenshotted.
- **0 requests left the origin.** Every archive read (about 100) was answered from OPFS by the service worker, and every app and style request by the service-worker cache. No page errors.

**Integrity** (`npm run test:integrity`, all checks pass):
- An app closed mid-download (308 MB of 1.5 GB) reopens showing "Download incomplete" and resumes. The result passes SHA-256.
- "Verify integrity" confirms a full checksum match.
- A truncated archive is reported as damaged, with "Download again".
- Cleared storage is reported as "Map not installed".

### Not yet verified — needs a real device
- **iPhone hardware:** Safari and the Home Screen (standalone) app, pinch, rotate and pan feel, safe areas and the home indicator, a real GPS fix, and offline use after force-quitting in Aeroplane Mode. Follow [Testing on an iPhone](#testing-on-an-iphone).
- **WebKit-specific paths:** Safari's OPFS access from a service worker. If Safari refuses it, the app reads OPFS directly from the page instead, which is still local, but that path has only been exercised in Chromium. The same goes for `createSyncAccessHandle` in a module worker on iOS, and for iOS quota and eviction behaviour with a 1.5 GB file.
- Performance on a real mobile GPU: the automated runs used software rendering.
# Contour
