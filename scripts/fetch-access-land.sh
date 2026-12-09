#!/usr/bin/env bash
# Downloads CRoW Act 2000 open access land for England and Wales as GeoJSON (WGS84)
# into map-data/sources/access/. Both datasets are Open Government Licence v3.
#  England: Natural England "CRoW Act 2000 - Access Layer" (item 6ce15f2cd06c4536983d315694dad16b)
#           © Natural England copyright. Contains Ordnance Survey data © Crown copyright and database right.
#  Wales:   Natural Resources Wales CRoW access land (DataMapWales INSPIRE WFS):
#           open country and registered common land (the layers NRW labels "CRoW Access Land").
#           Section 16 dedicated land in Wales is not published in a clearly labelled form, so is omitted.
#           Contains Natural Resources Wales information © Natural Resources Wales and database right.
# Scotland has statutory access rights over most land (Land Reform (Scotland) Act 2003), and
# Northern Ireland has no equivalent open-access designation, so neither has a layer.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/map-data/sources/access"
mkdir -p "$OUT"
fetch() { # url dest
  if [ -s "$2" ] && [ -z "${REFRESH:-}" ]; then echo "  have $(basename "$2")"; return; fi
  curl -fL --retry 5 --max-time 1800 -o "$2.part" "$1"
  python3 -c "import json,sys; d=json.load(open(sys.argv[1])); assert d['type']=='FeatureCollection' and d['features'], 'empty'; print('  ', sys.argv[1].rsplit('/',1)[-1], len(d['features']), 'features')" "$2.part"
  mv "$2.part" "$2"
}
echo "England (Natural England)"
fetch "https://naturalengland-defra.opendata.arcgis.com/api/download/v1/items/6ce15f2cd06c4536983d315694dad16b/geojson?layers=0" "$OUT/england-crow-access.geojson"
echo "Wales (Natural Resources Wales)"
for L in NRW_OPEN_COUNTRY_2014 NRW_COMMON_LAND_2014; do
  fetch "https://datamap.gov.wales/geoserver/ows?service=WFS&version=2.0.0&request=GetFeature&typeNames=inspire-nrw:$L&outputFormat=application/json&srsName=EPSG:4326" "$OUT/wales-$L.geojson"
done
echo "Merging and reprojecting to WGS84"
uv run "$ROOT/scripts/prepare-access-land.py"
