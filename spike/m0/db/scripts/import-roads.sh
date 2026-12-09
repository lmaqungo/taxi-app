#!/usr/bin/env bash
# Import Johannesburg roads into pgRouting tables (ways, ways_vertices_pgr).
# Runs INSIDE the db container:  docker compose exec db bash /scripts/import-roads.sh
set -euo pipefail

PBF="${PBF:-/data/south-africa-latest.osm.pbf}"
# City of Johannesburg: Orange Farm/Soweto in the south-west to Diepsloot/Midrand in the north.
BBOX="${BBOX:-27.60,-26.55,28.30,-25.85}"
WORK=/data/work
mkdir -p "$WORK"

# The JHB clip (~25 MB) is all the import needs; reuse it unless RECLIP=1,
# so the national extract (~400 MB) can be deleted after the first run.
if [ -s "$WORK/jhb.osm.pbf" ] && [ "${RECLIP:-0}" != 1 ]; then
  echo "==> Reusing existing clip $WORK/jhb.osm.pbf (RECLIP=1 to redo)"
else
  echo "==> Clipping $PBF to bbox $BBOX"
  osmium extract --bbox "$BBOX" --strategy complete_ways --overwrite \
    -o "$WORK/jhb.osm.pbf.tmp" "$PBF"
  mv "$WORK/jhb.osm.pbf.tmp" "$WORK/jhb.osm.pbf"
fi

echo "==> Dropping any previous (possibly partial) import to free space first"
psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  -c "DROP TABLE IF EXISTS ways, ways_vertices_pgr, configuration, pointsofinterest CASCADE"

echo "==> Keeping highway ways (and the nodes they reference)"
osmium tags-filter --overwrite -o "$WORK/jhb-roads.osm.pbf" "$WORK/jhb.osm.pbf" w/highway

echo "==> Converting to OSM XML (osm2pgrouting reads XML only)"
osmium cat --overwrite -o "$WORK/jhb-roads.osm" "$WORK/jhb-roads.osm.pbf"
ls -lh "$WORK"

echo "==> osm2pgrouting"
osm2pgrouting \
  --f "$WORK/jhb-roads.osm" \
  --conf /scripts/mapconfig.xml \
  --dbname "$POSTGRES_DB" --username "$POSTGRES_USER" \
  --host localhost --port 5432 --password "$POSTGRES_PASSWORD" \
  --clean --chunk 50000

echo "==> Indexes + ANALYZE"
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f /scripts/post-import.sql

echo "==> Removing intermediates (kept: $WORK/jhb.osm.pbf)"
rm -f "$WORK/jhb-roads.osm" "$WORK/jhb-roads.osm.pbf"

echo "==> Done"
