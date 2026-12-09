#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11"
# dependencies = ["rasterio>=1.4"]
# ///
"""Merges the England and Wales CRoW access land downloads into one WGS84 GeoJSON
(map-data/sources/access/access-land.geojson) with a small, uniform attribute set:
  nation: "england" | "wales"
  type:   "open_country" | "common_land" | "dedicated"
Natural England publishes in British National Grid (EPSG:27700); it is reprojected here."""
import json
from pathlib import Path
from rasterio.warp import transform_geom

DIR = Path(__file__).resolve().parent.parent / "map-data" / "sources" / "access"
out = []

eng = json.loads((DIR / "england-crow-access.geojson").read_text())
crs = (eng.get("crs") or {}).get("properties", {}).get("name", "EPSG:4326")
src_crs = "EPSG:27700" if "27700" in crs else "EPSG:4326"
for f in eng["features"]:
    p = f["properties"]
    kind = "dedicated" if p.get("S16") == "Yes" else "common_land" if p.get("RCL") == "Yes" else "open_country"
    geom = f["geometry"] if src_crs == "EPSG:4326" else transform_geom(src_crs, "EPSG:4326", f["geometry"], precision=6)
    out.append({"type": "Feature", "properties": {"nation": "england", "type": kind}, "geometry": geom})

for name, kind in [("NRW_OPEN_COUNTRY_2014", "open_country"), ("NRW_COMMON_LAND_2014", "common_land")]:
    for f in json.loads((DIR / f"wales-{name}.geojson").read_text())["features"]:
        out.append({"type": "Feature", "properties": {"nation": "wales", "type": kind}, "geometry": f["geometry"]})

(DIR / "access-land.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": out}))
print(f"access-land.geojson: {len(out)} polygons (England from {src_crs})")
