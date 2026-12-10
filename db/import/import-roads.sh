#!/usr/bin/env bash
# Imports OSM roads into the pgRouting tables roads.ways and roads.ways_vertices_pgr.
# Runs INSIDE the db container; start it from the repo root with `pnpm roads:import`.
#
#   PBF     source extract, as seen inside the container (default: the SA extract)
#   BBOX    minLng,minLat,maxLng,maxLat to clip to (default: City of Johannesburg);
#           BBOX=none imports the whole PBF without clipping
#   RECLIP  1 to redo the clip even if a clip for this PBF + BBOX exists
set -euo pipefail

PBF="${PBF:-/data/south-africa-latest.osm.pbf}"
# City of Johannesburg: Orange Farm/Soweto in the south-west to Diepsloot/Midrand in the north.
BBOX="${BBOX:-27.60,-26.55,28.30,-25.85}"
WORK=/data/work
mkdir -p "$WORK"

if [ "$BBOX" = none ]; then
  CLIP="$PBF"
  echo "==> Importing $PBF without clipping"
else
  # One clip per source + box, reused unless RECLIP=1 (the national extract can then be deleted).
  CLIP="$WORK/$(basename "$PBF" .osm.pbf).$(echo "$BBOX" | tr ',' '_').osm.pbf"
  if [ -s "$CLIP" ] && [ "${RECLIP:-0}" != 1 ]; then
    echo "==> Reusing existing clip $CLIP (RECLIP=1 to redo)"
  else
    echo "==> Clipping $PBF to bbox $BBOX"
    osmium extract --bbox "$BBOX" --strategy complete_ways --overwrite -o "$CLIP.tmp.osm.pbf" "$PBF"
    mv "$CLIP.tmp.osm.pbf" "$CLIP"
  fi
fi

echo "==> Dropping any previous (possibly partial) import to free space first"
psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  -c "CREATE SCHEMA IF NOT EXISTS roads" \
  -c "DROP TABLE IF EXISTS roads.ways, roads.ways_vertices_pgr, roads.configuration, roads.pointsofinterest CASCADE"

echo "==> Keeping highway ways (and the nodes they reference)"
osmium tags-filter --overwrite -o "$WORK/roads.osm.pbf" "$CLIP" w/highway

echo "==> Converting to OSM XML (osm2pgrouting reads XML only)"
osmium cat --overwrite -o "$WORK/roads.osm" "$WORK/roads.osm.pbf"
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
rm -f "$WORK/roads.osm" "$WORK/roads.osm.pbf"

echo "==> Done"
