# /// script
# requires-python = ">=3.11"
# dependencies = ["pmtiles>=3.4", "shapely>=2", "pyshp>=2.3", "numpy>=2"]
# ///
"""
Splits the UK map archives into one file per region, so the app can download only the
regions you want (and still show them as one seamless map).

  map-data/uk.pmtiles          -> map-data/regions/base-<region>.pmtiles
  map-data/uk-outdoor.pmtiles  -> map-data/regions/outdoor-<region>.pmtiles
  map-data/uk-terrain.pmtiles  -> map-data/regions/terrain-<region>.pmtiles
  map-data/regions/regions.json   (ids, names, outlines' bounding boxes)

Regions are the UK statistical regions from Natural Earth admin-1 (England's nine, with
London joined to the South East; Wales; Scotland split into the Highlands & Islands and
Southern Scotland; Northern Ireland). A region file holds every tile that touches the
region, widened by 2 km over land (so borders join cleanly) and 12 km out to sea (so the
coast never shows blank sea when zoomed in). Tiles are copied byte-for-byte; low-zoom
tiles that cover several regions are in each of them.

Run with:  uv run scripts/split-regions.py
"""
import json
import math
import sys
import zipfile
from pathlib import Path

import shapefile
from shapely.geometry import shape, mapping
from shapely.ops import unary_union, transform
from pmtiles.reader import MmapSource, Reader, all_tiles
from pmtiles.tile import zxy_to_tileid
from pmtiles.writer import Writer

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "map-data"
OUT = DATA / "regions"
NE = DATA / "sources" / "natural_earth" / "ne_10m_admin_1_states_provinces.zip"
LAYERS = {"base": DATA / "uk.pmtiles", "outdoor": DATA / "uk-outdoor.pmtiles", "terrain": DATA / "uk-terrain.pmtiles"}
MASK_Z = 14

# region id, display name, (Natural Earth geonunit, region) pairs that make it up
REGIONS = [
    ("highlands", "Highlands & Islands", [("Scotland", "Highlands and Islands")]),
    ("scotland-south", "Southern Scotland", [("Scotland", "Eastern"), ("Scotland", "South Western"), ("Scotland", "North Eastern")]),
    ("northern-ireland", "Northern Ireland", [("Northern Ireland", "Northern Ireland")]),
    ("north-east", "North East", [("England", "North East")]),
    ("north-west", "North West", [("England", "North West")]),
    ("yorkshire", "Yorkshire & Humber", [("England", "Yorkshire and the Humber")]),
    ("wales", "Wales", [("Wales", "East Wales"), ("Wales", "West Wales and the Valleys")]),
    ("east-midlands", "East Midlands", [("England", "East Midlands")]),
    ("west-midlands", "West Midlands", [("England", "West Midlands")]),
    ("east", "East of England", [("England", "East")]),
    ("south-east", "London & South East", [("England", "South East"), ("England", "Greater London")]),
    ("south-west", "South West", [("England", "South West")]),
]


def load_regions():
    with zipfile.ZipFile(NE) as z:
        shp = z.open("ne_10m_admin_1_states_provinces.shp")
        dbf = z.open("ne_10m_admin_1_states_provinces.dbf")
        shx = z.open("ne_10m_admin_1_states_provinces.shx")
        r = shapefile.Reader(shp=shp, dbf=dbf, shx=shx)
        names = [f[0] for f in r.fields[1:]]
        parts = {}
        for sr in r.iterShapeRecords():
            d = dict(zip(names, sr.record))
            if d.get("adm0_a3") != "GBR":
                continue
            parts.setdefault((d["geonunit"], d["region"]), []).append(shape(sr.shape.__geo_interface__))
    out = []
    for rid, name, keys in REGIONS:
        geoms = [g for k in keys for g in parts.get(k, [])]
        if not geoms:
            sys.exit(f"No Natural Earth shapes for region {rid} ({keys})")
        out.append((rid, name, unary_union(geoms)))
    return out


def to_metres(geom):
    """Rough local projection (km-accurate is plenty for buffering)."""
    return transform(lambda x, y, z=None: (x * 111_320 * math.cos(math.radians(55)), y * 110_540), geom)


def to_degrees(geom):
    return transform(lambda x, y, z=None: (x / (111_320 * math.cos(math.radians(55))), y / 110_540), geom)


def tile_xy(lon, lat, z):
    n = 2**z
    x = (lon + 180) / 360 * n
    r = math.radians(max(-85, min(85, lat)))
    y = (1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * n
    return x, y


def tiles_touching(geom, z):
    """Set of (x, y) tiles at zoom z whose square touches geom (lon/lat)."""
    from shapely.geometry import box
    from shapely.prepared import prep

    w, s, e, n = geom.bounds
    x0, y1 = tile_xy(w, s, z)
    x1, y0 = tile_xy(e, n, z)
    g = prep(geom)
    out = set()
    nn = 2**z
    for x in range(int(x0), int(x1) + 1):
        lon0 = x / nn * 360 - 180
        lon1 = (x + 1) / nn * 360 - 180
        for y in range(int(y0), int(y1) + 1):
            lat1 = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / nn))))
            lat0 = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (y + 1) / nn))))
            if g.intersects(box(lon0, lat0, lon1, lat1)):
                out.add((x, y))
    return out


def main():
    OUT.mkdir(exist_ok=True)
    regions = load_regions()
    land_m = to_metres(unary_union([g for _, _, g in regions]))
    masks = {}
    info = []
    for rid, name, geom in regions:
        gm = to_metres(geom)
        # 2 km over land, 12 km out to sea
        area = to_degrees(unary_union([gm.buffer(2000), gm.buffer(12000).difference(land_m)]))
        t14 = tiles_touching(area, MASK_Z)
        masks[rid] = t14
        w, s, e, n = geom.bounds
        info.append({"id": rid, "name": name, "bounds": [round(w, 3), round(s, 3), round(e, 3), round(n, 3)]})
        print(f"  {name}: {len(t14):,} z{MASK_Z} tiles", flush=True)

    # Tile sets at every zoom: a tile is in a region if any of its z14 descendants is.
    def wanted(rid, z, x, y):
        if z >= MASK_Z:
            s = z - MASK_Z
            return (x >> s, y >> s) in masks[rid]
        return (x, y) in levels[rid][z]

    levels = {rid: {z: {(x >> (MASK_Z - z), y >> (MASK_Z - z)) for x, y in m} for z in range(MASK_Z)} for rid, m in masks.items()}

    for layer, src in LAYERS.items():
        if not src.exists():
            print(f"skipping {layer}: {src} not found")
            continue
        print(f"{layer}: splitting {src.name} ({src.stat().st_size / 1e6:.0f} MB)", flush=True)
        with open(src, "rb") as f:
            get = MmapSource(f)
            reader = Reader(get)
            header = reader.header()
            metadata = reader.metadata()
            files = {rid: open(OUT / f"{layer}-{rid}.pmtiles.tmp", "wb") for rid, _, _ in regions}
            writers = {rid: Writer(fh) for rid, fh in files.items()}
            count = 0
            for (z, x, y), data in all_tiles(get):
                tid = zxy_to_tileid(z, x, y)
                for rid in writers:
                    if wanted(rid, z, x, y):
                        writers[rid].write_tile(tid, data)
                count += 1
                if count % 500_000 == 0:
                    print(f"  {count:,} tiles", flush=True)
            for rid, name, geom in regions:
                w, s, e, n = geom.bounds
                h = dict(header)
                h.update(
                    min_lon_e7=int(w * 1e7), min_lat_e7=int(s * 1e7), max_lon_e7=int(e * 1e7), max_lat_e7=int(n * 1e7),
                    center_lon_e7=int((w + e) / 2 * 1e7), center_lat_e7=int((s + n) / 2 * 1e7),
                )
                writers[rid].finalize(h, {**metadata, "contour:region": rid})
                files[rid].close()
                tmp = OUT / f"{layer}-{rid}.pmtiles.tmp"
                tmp.replace(OUT / f"{layer}-{rid}.pmtiles")
                print(f"  {name}: {(OUT / f'{layer}-{rid}.pmtiles').stat().st_size / 1e6:.1f} MB", flush=True)

    (OUT / "regions.json").write_text(json.dumps(info, indent=2) + "\n")
    print("done")


if __name__ == "__main__":
    main()
