# App database: postgres:17 plus PostGIS, pgRouting and the OSM import tools.
# Same base digest and package pins as the M0 spike image, so a rebuild reuses
# the local layers. pg_trgm ships with postgres itself.
FROM postgres:17@sha256:0d938e975177bef9f1f61f3f9dbcf2e0aa0a139568f66d3415ed8892eb97f6ac

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      postgresql-17-postgis-3=3.7.0+dfsg-3.pgdg13+1 \
      postgresql-17-pgrouting=4.0.3-1.pgdg13+1 \
      osm2pgrouting=2.3.8-3 \
      osmium-tool=1.18.0-1 \
 && rm -rf /var/lib/apt/lists/*

COPY initdb/ /docker-entrypoint-initdb.d/
