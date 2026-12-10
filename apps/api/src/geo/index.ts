// The api `geo` module: the ONLY place with spatial SQL (CLAUDE.md, spec §12).
// SRID 4326 everywhere, coordinates [lng, lat]; metre-based functions or geography
// casts for distances. The road network (schema `roads`, from osm2pgrouting) is
// read-only here.
import type pg from 'pg';
import type { HealthResponse } from '@taxi/shared';
import { POOL_SIZE } from '../db.ts';

export type Queryable = Pick<pg.Pool | pg.PoolClient, 'query'>;

interface Logger {
  info(message: string): void;
  warn(message: string): void;
}

async function roadsImported(db: Queryable): Promise<boolean> {
  const { rows } = await db.query<{ present: boolean }>(
    `SELECT to_regclass('roads.ways') IS NOT NULL
        AND to_regclass('roads.ways_vertices_pgr') IS NOT NULL AS present`,
  );
  return rows[0]?.present ?? false;
}

/**
 * Start-up warm-up, run before the server listens (ported from the M0 spike). After a
 * database restart the first routing query took 15 s until the cache was warm. This
 * loads the road tables and their indexes into shared_buffers, and opens every pool
 * connection with PostGIS/PROJ already loaded (~0.6 s per backend).
 */
export async function warmUp(pool: pg.Pool, log: Logger): Promise<void> {
  const started = performance.now();
  if (await roadsImported(pool)) {
    await pool.query('CREATE EXTENSION IF NOT EXISTS pg_prewarm');
    const { rows } = await pool.query<{ blocks: string }>(
      `SELECT sum(pg_prewarm(c.oid))::bigint AS blocks
       FROM pg_class c
       WHERE c.oid IN ('roads.ways'::regclass, 'roads.ways_vertices_pgr'::regclass)
          OR c.oid IN (SELECT indexrelid FROM pg_index
                       WHERE indrelid IN ('roads.ways'::regclass, 'roads.ways_vertices_pgr'::regclass))`,
    );
    log.info(`geo: prewarmed ${rows[0]?.blocks ?? 0} road blocks`);
  } else {
    log.warn('geo: no road network imported yet; run `pnpm roads:import`');
  }

  const clients = await Promise.all(Array.from({ length: POOL_SIZE }, () => pool.connect()));
  try {
    await Promise.all(clients.map((c) => c.query(`SELECT ST_Buffer('SRID=4326;POINT(28 -26)'::geography, 1)`)));
  } finally {
    clients.forEach((c) => c.release());
  }
  log.info(`geo: warm-up done in ${Math.round(performance.now() - started)} ms`);
}

/** Versions of the spatial extensions and the size of the imported road network. */
export async function dbHealth(db: Queryable): Promise<HealthResponse['db']> {
  const { rows } = await db.query<{ postgis: string; pgrouting: string }>(
    'SELECT postgis_lib_version() AS postgis, pgr_version() AS pgrouting',
  );
  const versions = rows[0];
  if (!versions) throw new Error('version query returned no row');

  let roads: HealthResponse['db']['roads'] = null;
  if (await roadsImported(db)) {
    const counts = await db.query<{ edges: number; vertices: number }>(
      `SELECT (SELECT count(*) FROM roads.ways)::int AS edges,
              (SELECT count(*) FROM roads.ways_vertices_pgr)::int AS vertices`,
    );
    roads = counts.rows[0] ?? null;
  }
  return { postgis: versions.postgis, pgrouting: versions.pgrouting, roads };
}
