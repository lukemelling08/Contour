#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11"
# dependencies = ["rasterio>=1.4", "numpy>=2", "pillow>=11", "pmtiles>=3.4"]
# ///
"""
Builds map-data/uk-terrain.pmtiles: elevation tiles for the UK (GB + NI) from the
Copernicus GLO-30 Digital Surface Model, encoded as 512 px Terrarium WebP tiles.

The app draws hill shading and generates contour lines from these tiles on the device.

Run with:  uv run scripts/build-terrain.py            (or: npm run map:terrain)
Options:   --maxzoom 11 (≈22 m/px at UK latitudes)  --minzoom 5  --workers 4

Source: Copernicus DEM GLO-30, public AWS bucket s3://copernicus-dem-30m (no account).
Licence: © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under
COPERNICUS by the European Union and ESA; all rights reserved. Free for any use with this
attribution (Copernicus DEM licence).
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import io
import json
import math
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, reproject
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import Writer

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "map-data"
SRC = DATA / "sources" / "copernicus-glo30"
WORK = DATA / "tmp-terrain"
OUT = DATA / "uk-terrain.pmtiles"
BUCKET = "https://copernicus-dem-30m.s3.amazonaws.com"
TILE = 512

# Whole-degree source tiles covering GB, NI, Scilly, Shetland (lat 49..60, lon -9..1).
LATS = range(49, 61)
LONS = range(-9, 2)
# Output coverage: UK bounding box, minus the Republic of Ireland (see in_coverage()).
BBOX = (-8.75, 49.85, 1.80, 60.90)


def src_name(lat: int, lon: int) -> str:
    ew = "W" if lon < 0 else "E"
    return f"Copernicus_DSM_COG_10_N{lat:02d}_00_{ew}{abs(lon):03d}_00_DEM"


def download_sources(workers: int) -> list[Path]:
    SRC.mkdir(parents=True, exist_ok=True)
    listing = SRC / "tileList.txt"
    if not listing.exists():
        subprocess.run(["curl", "-fsSL", "--retry", "3", "-o", str(listing), f"{BUCKET}/tileList.txt"], check=True)
    available = set(listing.read_text().split())
    wanted = [src_name(la, lo) for la in LATS for lo in LONS if src_name(la, lo) in available]
    print(f"Copernicus GLO-30: {len(wanted)} source tiles cover the area", flush=True)

    def fetch(name: str) -> Path:
        dest = SRC / f"{name}.tif"
        if dest.exists():
            return dest
        part = dest.with_suffix(".tif.part")
        url = f"{BUCKET}/{name}/{name}.tif"
        subprocess.run(["curl", "-fsSL", "--retry", "5", "-C", "-", "-o", str(part), url], check=True)
        # Size check against the bucket (S3 serves Content-Length; COGs have no checksum file).
        head = subprocess.run(["curl", "-fsSI", url], check=True, capture_output=True, text=True).stdout
        size = int(next(l.split(":")[1] for l in head.splitlines() if l.lower().startswith("content-length")))
        if part.stat().st_size != size:
            raise RuntimeError(f"{name}: size mismatch")
        part.rename(dest)
        return dest

    with cf.ThreadPoolExecutor(workers) as ex:
        paths = list(ex.map(fetch, wanted))
    print("Sources downloaded", flush=True)
    return paths


def build_vrt(paths: list[Path]) -> Path:
    """Mosaics the 1°x1° source tiles onto a single 1 arc-second grid (GDAL VRT).
    North of 50°N the sources are 1.5" in longitude; the VRT resamples them onto the grid."""
    res = 1 / 3600
    x0, y0 = min(LONS), max(LATS) + 1
    width, height = len(LONS) * 3600, len(LATS) * 3600
    sources = []
    for p in paths:
        with rasterio.open(p) as ds:
            t = ds.transform
            dx = round((t.c - x0) / res)
            dy = round((y0 - t.f) / res)
            dw = round(ds.width * t.a / res)
            dh = round(ds.height * -t.e / res)
            nodata = ds.nodata
            sources.append(
                f"""<ComplexSource resampling="bilinear"><SourceFilename relativeToVRT="0">{p}</SourceFilename><SourceBand>1</SourceBand>
<SrcRect xOff="0" yOff="0" xSize="{ds.width}" ySize="{ds.height}"/><DstRect xOff="{dx}" yOff="{dy}" xSize="{dw}" ySize="{dh}"/>
{f'<NODATA>{nodata}</NODATA>' if nodata is not None else ''}</ComplexSource>"""
            )
    vrt = f"""<VRTDataset rasterXSize="{width}" rasterYSize="{height}">
<SRS>EPSG:4326</SRS><GeoTransform>{x0}, {res}, 0, {y0}, 0, {-res}</GeoTransform>
<VRTRasterBand dataType="Float32" band="1"><NoDataValue>-32767</NoDataValue>
{''.join(sources)}
</VRTRasterBand></VRTDataset>"""
    WORK.mkdir(parents=True, exist_ok=True)
    path = WORK / "mosaic.vrt"
    path.write_text(vrt)
    return path


# ------------------------------------------------------------------ tile maths
R = 6378137.0
ORIGIN = math.pi * R


def tile_bounds_merc(z: int, x: int, y: int) -> tuple[float, float, float, float]:
    size = 2 * ORIGIN / 2**z
    w = -ORIGIN + x * size
    n = ORIGIN - y * size
    return w, n - size, w + size, n


def tile_bounds_lonlat(z: int, x: int, y: int) -> tuple[float, float, float, float]:
    def lon(xx): return xx / 2**z * 360 - 180
    def lat(yy): return math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * yy / 2**z))))
    return lon(x), lat(y + 1), lon(x + 1), lat(y)


def lonlat_to_tile(lon: float, lat: float, z: int) -> tuple[int, int]:
    x = int((lon + 180) / 360 * 2**z)
    y = int((1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * 2**z)
    return x, y


def in_coverage(z: int, x: int, y: int) -> bool:
    w, s, e, n = tile_bounds_lonlat(z, x, y)
    if e < BBOX[0] or w > BBOX[2] or n < BBOX[1] or s > BBOX[3]:
        return False
    # Skip tiles wholly in the Republic of Ireland (west of the Irish Sea, south of NI),
    # but keep Scilly (south of 51.3°N).
    if e < -6.0 and s > 51.3 and n < 54.05:
        return False
    if e < -8.2:
        return False
    return True


# ------------------------------------------------------------------ max-zoom tiles from the DEM
_vrt = None


def _init(vrt_path: str):
    global _vrt
    _vrt = rasterio.open(vrt_path)


def render_maxzoom(args) -> tuple[int, int, bool]:
    z, x, y = args
    w, s, e, n = tile_bounds_merc(z, x, y)
    dst = np.full((TILE, TILE), -32767, dtype=np.float32)
    reproject(
        source=rasterio.band(_vrt, 1),
        destination=dst,
        dst_transform=from_bounds(w, s, e, n, TILE, TILE),
        dst_crs="EPSG:3857",
        dst_nodata=-32767,
        resampling=Resampling.bilinear,
    )
    dst[dst <= -1000] = 0  # no data (open sea beyond the source tiles) → sea level
    elev = np.clip(np.rint(dst), -500, 2000).astype(np.int16)
    has_land = bool((elev > 0).any())
    if has_land:
        np.save(WORK / f"{z}-{x}-{y}.npy", elev)
    return x, y, has_land


def encode_terrarium(elev: np.ndarray) -> bytes:
    v = elev.astype(np.int32) + 32768
    rgb = np.zeros((TILE, TILE, 3), dtype=np.uint8)
    rgb[..., 0] = v >> 8
    rgb[..., 1] = v & 0xFF
    buf = io.BytesIO()
    Image.fromarray(rgb, "RGB").save(buf, "WEBP", lossless=True, quality=100, method=5)
    return buf.getvalue()


def downsample(z: int, x: int, y: int) -> bool:
    """Builds a tile from its four children (2x2 mean). Returns whether it has land."""
    big = np.zeros((TILE * 2, TILE * 2), dtype=np.float32)
    found = False
    for dx in (0, 1):
        for dy in (0, 1):
            p = WORK / f"{z + 1}-{2 * x + dx}-{2 * y + dy}.npy"
            if p.exists():
                big[dy * TILE:(dy + 1) * TILE, dx * TILE:(dx + 1) * TILE] = np.load(p)
                found = True
    if not found:
        return False
    small = big.reshape(TILE, 2, TILE, 2).mean(axis=(1, 3))
    elev = np.rint(small).astype(np.int16)
    if not (elev > 0).any():
        return False
    np.save(WORK / f"{z}-{x}-{y}.npy", elev)
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--maxzoom", type=int, default=11)
    ap.add_argument("--minzoom", type=int, default=5)
    ap.add_argument("--workers", type=int, default=os.cpu_count() or 4)
    args = ap.parse_args()
    t0 = time.time()

    paths = download_sources(min(args.workers, 6))
    vrt = build_vrt(paths)

    zmax = args.maxzoom
    x0, y0 = lonlat_to_tile(BBOX[0], BBOX[3], zmax)
    x1, y1 = lonlat_to_tile(BBOX[2], BBOX[1], zmax)
    jobs = [(zmax, x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1) if in_coverage(zmax, x, y)]
    print(f"z{zmax}: rendering {len(jobs)} candidate tiles with {args.workers} workers", flush=True)
    land: dict[int, set[tuple[int, int]]] = {zmax: set()}
    with cf.ProcessPoolExecutor(args.workers, initializer=_init, initargs=(str(vrt),)) as ex:
        for i, (x, y, has) in enumerate(ex.map(render_maxzoom, jobs, chunksize=8)):
            if has:
                land[zmax].add((x, y))
            if (i + 1) % 1000 == 0:
                print(f"  {i + 1}/{len(jobs)} ({time.time() - t0:.0f} s)", flush=True)
    print(f"z{zmax}: {len(land[zmax])} tiles contain land", flush=True)

    for z in range(zmax - 1, args.minzoom - 1, -1):
        parents = {(x // 2, y // 2) for x, y in land[z + 1]}
        land[z] = {p for p in parents if downsample(z, *p)}
        print(f"z{z}: {len(land[z])} tiles", flush=True)

    # Encode + write, in tile-id order (clustered archive).
    entries = sorted((zxy_to_tileid(z, x, y), z, x, y) for z in land for x, y in land[z])
    tmp = OUT.with_suffix(".partial.pmtiles")
    total = 0
    with open(tmp, "wb") as f:
        writer = Writer(f)
        with cf.ProcessPoolExecutor(args.workers) as ex:
            batch = 256
            for i in range(0, len(entries), batch):
                chunk = entries[i:i + batch]
                datas = list(ex.map(_encode_file, [(z, x, y) for _, z, x, y in chunk]))
                for (tid, *_), data in zip(chunk, datas):
                    writer.write_tile(tid, data)
                    total += len(data)
        e7 = lambda v: int(v * 1e7)
        writer.finalize(
            {
                "tile_type": TileType.WEBP,
                "tile_compression": Compression.NONE,
                "min_lon_e7": e7(BBOX[0]), "min_lat_e7": e7(BBOX[1]),
                "max_lon_e7": e7(BBOX[2]), "max_lat_e7": e7(BBOX[3]),
                "center_zoom": 6, "center_lon_e7": e7(-3.0), "center_lat_e7": e7(54.5),
            },
            {
                "name": "Contour UK terrain",
                "encoding": "terrarium",
                "tileSize": TILE,
                "description": "Copernicus GLO-30 DSM, terrarium-encoded, 1 m vertical steps",
                "attribution": "Copernicus DEM © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the EU and ESA",
            },
        )
    tmp.rename(OUT)
    shutil.rmtree(WORK)
    print(f"Wrote {OUT} ({OUT.stat().st_size / 1e6:.0f} MB, {len(entries)} tiles) in {time.time() - t0:.0f} s", flush=True)


def _encode_file(zxy) -> bytes:
    z, x, y = zxy
    return encode_terrarium(np.load(WORK / f"{z}-{x}-{y}.npy"))


if __name__ == "__main__":
    main()
