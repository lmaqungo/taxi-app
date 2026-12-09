-- Indexes the spike's queries rely on. osm2pgrouting creates some of these;
-- IF NOT EXISTS keeps this idempotent.
CREATE INDEX IF NOT EXISTS ways_the_geom_gist ON ways USING gist (the_geom);
CREATE INDEX IF NOT EXISTS ways_source_idx ON ways (source);
CREATE INDEX IF NOT EXISTS ways_target_idx ON ways (target);
CREATE INDEX IF NOT EXISTS ways_vertices_pgr_the_geom_gist ON ways_vertices_pgr USING gist (the_geom);
ANALYZE ways;
ANALYZE ways_vertices_pgr;

SELECT count(*) AS ways,
       round(sum(length_m) / 1000) AS km,
       count(*) FILTER (WHERE cost < 0 OR reverse_cost < 0) AS one_way_edges
FROM ways;
SELECT count(*) AS vertices FROM ways_vertices_pgr;
