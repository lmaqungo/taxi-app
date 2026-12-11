-- Runs once, when the data volume is first created. The Prisma init migration
-- also creates these (its shadow database needs them); IF NOT EXISTS keeps both safe.
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgrouting;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS citext;
-- Imported OSM road network (osm2pgrouting). Read-only to the application, and
-- kept out of `public` so Prisma Migrate never sees it as drift.
CREATE SCHEMA IF NOT EXISTS roads;
