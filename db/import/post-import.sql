-- Indexes the routing queries rely on. osm2pgrouting creates some of these;
-- IF NOT EXISTS keeps this idempotent.
CREATE INDEX IF NOT EXISTS ways_the_geom_gist ON roads.ways USING gist (the_geom);
CREATE INDEX IF NOT EXISTS ways_source_idx ON roads.ways (source);
CREATE INDEX IF NOT EXISTS ways_target_idx ON roads.ways (target);
CREATE INDEX IF NOT EXISTS ways_vertices_pgr_the_geom_gist ON roads.ways_vertices_pgr USING gist (the_geom);
ANALYZE roads.ways;
ANALYZE roads.ways_vertices_pgr;

-- Sanity counts, printed at the end of the import.
SELECT count(*) AS ways,
       round(sum(length_m) / 1000) AS km,
       count(*) FILTER (WHERE cost < 0 OR reverse_cost < 0) AS one_way_edges
FROM roads.ways;
SELECT count(*) AS vertices FROM roads.ways_vertices_pgr;
