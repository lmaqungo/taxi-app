/** Times each statement of the painted-edges step on the ~30 km synthetic painting. */
import { buffer } from '@turf/buffer';
import { lineString } from '@turf/helpers';
import { createPool, plainShortestPath } from '../src/geo.ts';
import { databaseUrl } from '../src/env.ts';

const pool = createPool(databaseUrl());
const ref = (await plainShortestPath(pool, [27.858, -26.243], [28.056, -26.107]))!;
const area = buffer(lineString(ref.coordinates), 21, { units: 'meters', steps: 8 })!.geometry;
console.log('path vertices', ref.coordinates.length, 'area ring vertices', (area.coordinates as number[][][])[0].length);
const c = await pool.connect();
const t = async (label: string, sql: string, params: unknown[] = []) => {
  const s = performance.now();
  const r = await c.query(sql, params);
  console.log(label.padEnd(28), (performance.now() - s).toFixed(0).padStart(5), 'ms', r.rowCount ?? '', r.rows?.[0] ? JSON.stringify(r.rows[0]) : '');
};
for (const round of [1, 2]) {
  console.log(`--- round ${round}`);
  await c.query('BEGIN');
  await t('area (MakeValid)', `CREATE TEMP TABLE m0_area ON COMMIT DROP AS SELECT ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON($1),4326)),3) g`, [JSON.stringify(area)]);
  await t('segmentize+subdivide', `CREATE TEMP TABLE m0_parts ON COMMIT DROP AS SELECT ST_Subdivide(ST_Segmentize(g::geography,50)::geometry,16) g FROM m0_area`);
  await t('candidates (&& only)', `SELECT count(*) FROM m0_parts p JOIN ways w ON w.the_geom && p.g`);
  await t('candidates (+Intersects)', `SELECT count(*) FROM m0_parts p JOIN ways w ON w.the_geom && p.g AND ST_Intersects(w.the_geom, p.g)`);
  await t('intersection lengths', `SELECT sum(ST_Length(ST_Intersection(w.the_geom, p.g)::geography)) FROM m0_parts p JOIN ways w ON w.the_geom && p.g AND ST_Intersects(w.the_geom, p.g)`);
  await t('intersection (planar len)', `SELECT sum(ST_Length(ST_Intersection(w.the_geom, p.g))) FROM m0_parts p JOIN ways w ON w.the_geom && p.g AND ST_Intersects(w.the_geom, p.g)`);
  await c.query('ROLLBACK');
}
c.release();
await pool.end();
