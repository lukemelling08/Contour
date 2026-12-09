#!/usr/bin/env bash
# Reproducibly build every file of the offline UK map into map-data/:
#   uk.pmtiles          base map (OpenMapTiles schema) from the Geofabrik OSM extract
#   uk-outdoor.pmtiles  rights of way, walking routes, CRoW access land, walker features
#   uk-terrain.pmtiles  Copernicus GLO-30 elevation (Terrarium WebP) for contours + hill shading
#   uk.places.json      offline search index
#   uk.manifest.json    sizes + SHA-256 of all of the above (what the app downloads and verifies)
#
# Requirements: Java 21+, Node 20+ (after npm install), uv (Python), curl, sha256sum, md5sum,
#               ~20 GB free disk, ~8 GB RAM.
# Usage:  scripts/build-map-data.sh [stage...]     (or: npm run map:build)
#   stages: base outdoor terrain places manifest   (default: all, in that order)
#   e.g. scripts/build-map-data.sh outdoor places manifest   rebuilds only the outdoor layer
#
# Environment overrides:
#   PLANETILER_VERSION  Planetiler release tag (default v0.11.1)
#   JAVA_HEAP           Max JVM heap (default 6g)
#   MAXZOOM             Max tile zoom (default 14 – MapLibre overzooms beyond this)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA="$ROOT/map-data"
SRC="$DATA/sources"
PLANETILER_VERSION="${PLANETILER_VERSION:-v0.11.1}"
JAVA_HEAP="${JAVA_HEAP:-6g}"
MAXZOOM="${MAXZOOM:-14}"
PBF_URL="https://download.geofabrik.de/europe/united-kingdom-latest.osm.pbf"
JAR_URL="https://github.com/onthegomap/planetiler/releases/download/${PLANETILER_VERSION}/planetiler.jar"

mkdir -p "$SRC"
cd "$DATA"

log() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }

command -v java >/dev/null || { echo "Java 21+ is required" >&2; exit 1; }
JAVA_MAJOR=$(java -version 2>&1 | head -1 | sed -E 's/.*"([0-9]+).*/\1/')
if [ "$JAVA_MAJOR" -lt 21 ]; then echo "Java 21+ required (found $JAVA_MAJOR)" >&2; exit 1; fi

STAGES=("$@")
[ ${#STAGES[@]} -eq 0 ] && STAGES=(base outdoor terrain places regions manifest)
want() { local s; for s in "${STAGES[@]}"; do [ "$s" = "$1" ] && return 0; done; return 1; }
JAR="$SRC/planetiler-${PLANETILER_VERSION}.jar"
PBF="$SRC/united-kingdom-latest.osm.pbf"

fetch_sources() {
# 1. Planetiler (checksum verified)
if [ ! -f "$JAR" ]; then
  log "Downloading Planetiler ${PLANETILER_VERSION}"
  curl -fL --retry 3 -o "$JAR.part" "$JAR_URL"
  EXPECTED=$(curl -fsSL "${JAR_URL}.sha256" | awk '{print $1}')
  ACTUAL=$(sha256sum "$JAR.part" | awk '{print $1}')
  [ "$EXPECTED" = "$ACTUAL" ] || { echo "Planetiler checksum mismatch" >&2; rm -f "$JAR.part"; exit 1; }
  mv "$JAR.part" "$JAR"
fi

# 2. UK OSM extract from Geofabrik (includes Northern Ireland), MD5 verified, resumable
log "Fetching Geofabrik UK extract (≈2.3 GB, resumable)"
curl -fL --retry 5 -C - -o "$PBF" "$PBF_URL" || true
EXPECTED_MD5=$(curl -fsSL "${PBF_URL}.md5" | awk '{print $1}')
ACTUAL_MD5=$(md5sum "$PBF" | awk '{print $1}')
if [ "$EXPECTED_MD5" != "$ACTUAL_MD5" ]; then
  echo "PBF checksum mismatch (Geofabrik may have published a newer extract). Re-downloading." >&2
  rm -f "$PBF"
  curl -fL --retry 5 -o "$PBF" "$PBF_URL"
  ACTUAL_MD5=$(md5sum "$PBF" | awk '{print $1}')
  [ "$EXPECTED_MD5" = "$ACTUAL_MD5" ] || { echo "PBF checksum still mismatched" >&2; exit 1; }
fi

}

build_base() {
# 3. Generate PMTiles. --download fetches the extra sources the OpenMapTiles profile
#    needs (OSM water polygons for coastline/sea, Natural Earth for low zooms, lake centerlines).
log "Generating uk.pmtiles with Planetiler (this takes a while)"
java -Xmx"$JAVA_HEAP" -jar "$JAR" \
  --osm-path="$PBF" \
  --download \
  --download-dir="$SRC" \
  --tmpdir="$DATA/tmp" \
  --output="$DATA/uk.partial.pmtiles" \
  --force \
  --maxzoom="$MAXZOOM" \
  --languages=en,cy,gd,ga \
  --exclude-layers=housenumber,building,poi,transportation,transportation_name,aeroway,aerodrome_label \
  --nodemap-type=sparsearray \
  --storage=mmap
rm -rf "$DATA/tmp"
mv "$DATA/uk.partial.pmtiles" "$DATA/uk.pmtiles"

  # Provenance for the manifest
  OSM_DATE=$(curl -fsSIL "$PBF_URL" | grep -i '^last-modified' | tail -1 | cut -d' ' -f2- | tr -d '\r')
  printf '{\n  "source": "%s",\n  "sourceDate": "%s",\n  "generator": "planetiler %s",\n  "maxzoom": %s,\n  "schema": "openmaptiles"\n}\n' \
    "$PBF_URL" "$OSM_DATE" "$PLANETILER_VERSION" "$MAXZOOM" > "$DATA/uk.provenance.json"
}

build_outdoor() {
  log "Fetching CRoW open access land (Natural England, Natural Resources Wales)"
  bash "$ROOT/scripts/fetch-access-land.sh"
  log "Generating uk-outdoor.pmtiles (rights of way, routes, access land, features)"
  mkdir -p "$DATA/tmp-outdoor"
  java -Xmx"$JAVA_HEAP" -cp "$JAR" "$ROOT/scripts/outdoor/OutdoorProfile.java" \
    --osm_path="$PBF" \
    --access_path="$SRC/access/access-land.geojson" \
    --out="$DATA/uk-outdoor.partial.pmtiles" \
    --maxzoom=14 \
    --tmpdir="$DATA/tmp-outdoor" \
    --nodemap-type=sparsearray \
    --storage=mmap
  rm -rf "$DATA/tmp-outdoor"
  mv "$DATA/uk-outdoor.partial.pmtiles" "$DATA/uk-outdoor.pmtiles"
}

build_terrain() {
  command -v uv >/dev/null || { echo "uv is required for the terrain build (https://docs.astral.sh/uv/)" >&2; exit 1; }
  log "Generating uk-terrain.pmtiles from Copernicus GLO-30"
  (cd "$ROOT" && uv run scripts/build-terrain.py)
}

if want base || want outdoor; then fetch_sources; fi
if want base; then build_base; fi
if want outdoor; then build_outdoor; fi
if want terrain; then build_terrain; fi
if want places; then
  log "Building search index"
  node "$ROOT/scripts/build-places-index.mjs" "$DATA/uk.pmtiles" "$DATA/uk-outdoor.pmtiles"
fi
if want regions; then
  log "Splitting into regions"
  uv run "$ROOT/scripts/split-regions.py"
fi
if want manifest; then
  log "Writing manifest"
  node "$ROOT/scripts/write-manifest.mjs" "$DATA"
fi
log "Done"
