#!/usr/bin/env bash
# Road import: `pnpm roads:import` from the repo root (Git Bash on Windows, bash on CI).
# Starts the database if needed, then runs db/import/import-roads.sh inside it while
# watching free space on the drive that holds Docker's disk; stops the import if it
# drops below MIN_FREE_MB (default 2048). Settings, all optional:
#   PBF=data/<file>.osm.pbf   extract to import (default data/south-africa-latest.osm.pbf)
#   BBOX=minLng,minLat,maxLng,maxLat | none   (default: Gauteng)
#   RECLIP=1                  redo the road filter and the clip
set -uo pipefail
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/.." || exit 1

MIN_FREE_MB="${MIN_FREE_MB:-2048}"
if [ -z "${DRIVE:-}" ]; then
  if [ -d /c ]; then DRIVE=/c; else DRIVE=/; fi
fi
PBF="${PBF:-data/south-africa-latest.osm.pbf}"
case "$PBF" in
  data/*) ;;
  *) echo "PBF must be a path under data/ (it is mounted into the container as /data)"; exit 1 ;;
esac
if [ ! -s "$PBF" ]; then
  echo "Missing $PBF. Download the South Africa extract into data/:"
  echo "  https://download.geofabrik.de/africa/south-africa-latest.osm.pbf"
  exit 1
fi

[ -f .env ] || node scripts/ensure-env.mjs
docker compose up -d --wait db || exit 1

free_mb() { df -Pm "$DRIVE" | awk 'NR==2 {print $4}'; }

echo "free before: $(free_mb) MB (stop threshold ${MIN_FREE_MB} MB)"
docker compose exec -T \
  -e PBF="/$PBF" \
  -e BBOX="${BBOX:-27.10,-26.97,29.15,-25.06}" \
  -e RECLIP="${RECLIP:-0}" \
  db bash /scripts/import-roads.sh &
IMPORT_PID=$!

lowest=$(free_mb)
while kill -0 "$IMPORT_PID" 2>/dev/null; do
  f=$(free_mb)
  [ "$f" -lt "$lowest" ] && lowest=$f
  if [ "$f" -lt "$MIN_FREE_MB" ]; then
    echo "!! free space ${f} MB < ${MIN_FREE_MB} MB: stopping import"
    docker compose exec -T db pkill -f 'osm2pgrouting|osmium' || true
    wait "$IMPORT_PID"
    echo "free after stop: $(free_mb) MB"
    exit 2
  fi
  sleep 5
done
wait "$IMPORT_PID"
rc=$?
echo "import exit code: $rc · lowest free during import: ${lowest} MB · free now: $(free_mb) MB"
exit "$rc"
