#!/usr/bin/env bash
# Imports OSM roads into the pgRouting tables roads.ways and roads.ways_vertices_pgr.
# Runs INSIDE the db container; start it from the repo root with `pnpm roads:import`.
#
#   PBF     source extract, as seen inside the container (default: the SA extract)
#   BBOX    minLng,minLat,maxLng,maxLat to clip to (default: Gauteng);
#           BBOX=none imports the whole PBF without clipping.
#           City of Johannesburg only: BBOX=27.60,-26.55,28.30,-25.85
#   RECLIP  1 to redo the road filter and the clip even if they exist
set -euo pipefail

PBF="${PBF:-/data/south-africa-latest.osm.pbf}"
# Gauteng: the bounds of its OSM boundary (relation 349344: 27.156,-26.924,29.098,-25.110)
# plus about 5 km, from Merafong in the west to past Bronkhorstspruit in the east.
BBOX="${BBOX:-27.10,-26.97,29.15,-25.06}"
WORK=/data/work
mkdir -p "$WORK"
STEM="$WORK/$(basename "$PBF" .osm.pbf)"

# Redo a cached file when it is missing, when RECLIP=1, or when its input is newer.
stale() { [ ! -s "$1" ] || [ "${RECLIP:-0}" = 1 ] || [ "$2" -nt "$1" ]; }

# Filter to roads BEFORE clipping. Clipping the full extract first needs memory in
# proportion to the highest OSM id, and is killed under a 3 GB WSL cap; the roads-only
# file is reused for every box.
ROADS="$STEM.roads.osm.pbf"
if stale "$ROADS" "$PBF"; then
  echo "==> Keeping highway ways (and the nodes they reference) from $PBF"
  osmium tags-filter --overwrite -o "$ROADS.tmp.osm.pbf" "$PBF" w/highway
  mv "$ROADS.tmp.osm.pbf" "$ROADS"
else
  echo "==> Reusing road filter $ROADS (RECLIP=1 to redo)"
fi

if [ "$BBOX" = none ]; then
  CLIP="$ROADS"
  echo "==> Importing all roads in $PBF without clipping"
else
  CLIP="$STEM.roads.$(echo "$BBOX" | tr ',' '_').osm.pbf"
  if stale "$CLIP" "$ROADS"; then
    echo "==> Clipping roads to bbox $BBOX"
    osmium extract --bbox "$BBOX" --strategy complete_ways --overwrite -o "$CLIP.tmp.osm.pbf" "$ROADS"
    mv "$CLIP.tmp.osm.pbf" "$CLIP"
  else
    echo "==> Reusing existing clip $CLIP (RECLIP=1 to redo)"
  fi
fi

echo "==> Dropping any previous (possibly partial) import to free space first"
psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  -c "CREATE SCHEMA IF NOT EXISTS roads" \
  -c "DROP TABLE IF EXISTS roads.ways, roads.ways_vertices_pgr, roads.configuration, roads.pointsofinterest CASCADE"

echo "==> Converting to OSM XML (osm2pgrouting reads XML only)"
osmium cat --overwrite -o "$WORK/roads.osm" "$CLIP"
ls -lh "$WORK"

echo "==> osm2pgrouting"
osm2pgrouting \
  --f "$WORK/roads.osm" \
  --conf /scripts/mapconfig.xml \
  --schema roads \
  --dbname "$POSTGRES_DB" --username "$POSTGRES_USER" \
  --host localhost --port 5432 --password "$POSTGRES_PASSWORD" \
  --clean --chunk 50000

echo "==> Indexes + ANALYZE"
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f /scripts/post-import.sql

echo "==> Removing intermediates"
rm -f "$WORK/roads.osm"

echo "==> Done"
