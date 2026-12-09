#!/usr/bin/env bash
# Runs the road import while watching free space on the HOST drive that holds
# Docker's virtual disk. Stops osm2pgrouting/osmium if free space drops below
# MIN_FREE_MB (default 2048). Run from spike/m0 in Git Bash:  bash db/guarded-import.sh
set -uo pipefail
MIN_FREE_MB="${MIN_FREE_MB:-2048}"
DRIVE="${DRIVE:-/c}"
export MSYS_NO_PATHCONV=1

free_mb() { df -Pm "$DRIVE" | awk 'NR==2 {print $4}'; }

echo "free before: $(free_mb) MB (stop threshold ${MIN_FREE_MB} MB)"
docker compose exec -T db bash /scripts/import-roads.sh &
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
  sleep 10
done
wait "$IMPORT_PID"
rc=$?
echo "import exit code: $rc · lowest free during import: ${lowest} MB · free now: $(free_mb) MB"
exit "$rc"
