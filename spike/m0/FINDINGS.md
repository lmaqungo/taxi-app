# M0 findings

Status: **done-when met.** Spec §7 rewritten for Dots on 2026-12-09 (uncommitted draft, awaiting owner review). The owner entered 3 real, known routes with Dots: all 3 came out correct with zero fixes, and server time is well under 1 s (bench p95 140–286 ms). No brush runs were recorded, so the brush thresholds stay unvalidated on real routes.

## Setup
- Road network: City of Johannesburg bbox `27.60,-26.55,28.30,-25.85`, Geofabrik SA extract of 2026-12-08.
  - After import: 427,716 edges (38,121 km), 85,631 one-way, 332,643 vertices.
  - Import takes about 2.7 min (osm2pgrouting 2.3.8) when started from the 23 MB clip.
- DB: postgres:17 + PostGIS 3.7.0 + pgRouting 4.0.3 in Docker Desktop (WSL2, 8 vCPU, 3.8 GB).
  - Settings: `shared_buffers=512MB`, `jit=off`.

## Correctness (synthetic: plain shortest path painted with a 21 m radius, i.e. a 20 px brush at z15)
| Case | Honest painting | Middle 30% missing |
|---|---|---|
| CBD → Hillbrow, 2.5 km (one-way grid) | ok, match > 0.95 both ways | soft: gap · hard: no path/gap |
| Baragwanath → CBD, 14.9 km | ok, match > 0.95 both ways | soft: gap · hard: no path/gap |

Both search regions (bbox, corridor) return the same path for these cases.

## Latency
Host was under heavy unrelated load during all runs (about 46% CPU and 52% disk busy while idle; a BitTorrent client was running). The numbers swing 2–3× between identical runs, so treat them as an upper bound.

| Measurement | Result |
|---|---|
| SQL only, warm, in psql, 14.9 km | painted 39 ms + Dijkstra over 15k edges 86 ms ≈ **0.2 s** |
| `computePath` via Node, 14.9 km, bbox/500 m | p50 0.5–1.2 s, p95 1.8–2.0 s ✗ |
| `computePath` via Node, 30.2 km, bbox/500 m | p50 1.4 s ✗ |
| `computePath` via Node, 30.2 km, corridor/300 m | p50 1.15 s ✗ (route step 484 ms vs 979 ms bbox) |
| First call on a new DB connection | +~0.6 s loading PostGIS/PROJ (now paid when the pool opens a connection) |

What has already been fixed while measuring:
1. **Painted strip not subdivided.** `ST_Subdivide` left low-vertex strips whole, so the bbox pulled in about 940 edges. The outline is now densified first when it has fewer than 400 points.
2. **Search box via temp table.** The box is now inlined as literal coordinates. This took the 2.5 km route from 939 ms to about 290 ms p50.
3. **Postgres defaults.** The 128 MB cache was smaller than the 191 MB roads table, and JIT was on. Now 512 MB cache and `jit=off`.

### After the 3 GB WSL cap + server warm-up (pg_prewarm + pre-warmed connections)
| Measurement | Result |
|---|---|
| profile, 2.5 / 14.9 / 30.2 km, bbox/500 m, 10 runs | p50 200 / 343 / 691 ms · max 599 / 760 / 795 ms ✓ |
| latency test, 14.9 km, 40 runs | p50 380–456 ms ✓ · p95 between 0.9 s and 2.0 s across runs ✗ (flaky) |

The typical case is now comfortably inside the budget, but the **tail is not under control**: a few runs in 40 take 1.3–2 s.
Unconfirmed causes:
- the busy host
- catalog churn from creating 3–4 temp tables per request

Next experiment: replace the temp tables with array parameters.

## Open decisions (need owner approval before the spec changes)
- **Search region (§7.3.2).** The spec says "bounding box plus a margin". On long diagonal routes the bbox holds 10–20× more edges than a corridor around the painting.
  - Corridor at 300 m halves the routing step on 30 km.
  - Recommendation is pending fixture results on a quiet machine.
- **Pin snapping (§7.3.2).** The spec routes "from the road vertex nearest the origin".
  - Problem: OSM vertices sit only at junctions, so with a pin mid-block the path overshoots to the far junction or stops short at the near one. It can also snap to an unpainted service-lane end. This was the owner's first feedback on the paint page.
  - Experiment (`snap: 'edge'`): each pin snaps to the nearest painted street within 75 m, or else the nearest street. The path is routed with `pgr_withPoints` and cut exactly at the pins. The partial end streets are judged on the part actually used.
  - Measured: synthetic paths end within 2 m of mid-street pins; +2–4 ms per request; 2.5/14.9/30.2 km p50 135/251/461 ms.
  - Recommendation: adopt it. Spec edit to propose with the threshold results.
- **Thresholds (coverage 0.6, penalty 20×, gap 15%).** Unchanged until the human fixtures are swept with `pnpm bench`.

## Brush vs Dots (owner request, 2026-12-09)
Dots mode: tap successive dots; each leg is routed with `pgr_withPointsVia` along the streets, one-way streets respected.
- **Speed:** a 15 km route with a dot every 500 m (31 legs) is well under 1 s. Leg edits on a CBD route take 15–20 ms.
- **Detour flag** (leg > 1.4× the straight line and > 100 m extra): this is a hint, not proof. It catches wrong-way and one-way detours. It also fires on correct curvy roads, for example a motorway ramp loop on the Baragwanath → CBD route (499 m of road between dots 246 m apart).
- **Comparison:** the owner chose Dots after trying both ("dots work soooo much better") and recorded only Dots runs, so there is no measured brush column.

### Real routes (owner recordings, 2026-12-09; `RUNS=10 pnpm bench`)
| Route | Road length | Taps (dots + pins) | Time | Fixes | Legs | Leg length straight, median / max | Detour flags | Match vs reference | Server p95 |
|---|---|---|---|---|---|---|---|---|---|
| r1 | 3.7 km | 15 | 91 s | 0 | 14 | 239 / 594 m | 0 | 1.00 / 1.00 | 286 ms |
| r2 | 12.4 km | 26 | 126 s | 0 | 25 | 355 / 2465 m | 0 | 1.00 / 1.00 | 238 ms |
| r3 | 12.2 km | 22 | 210 s | 0 | 21 | 474 / 1385 m | 1 | 1.00 / 1.00 | 140 ms |

- **Accuracy:** each reference was saved from the same session as the quick run, after the owner checked it, so match 1.00 means "the owner judged the quick run correct as entered", not an independent second drawing. All 3 routes needed no undo or edit. Routes start and end at the roadside or at ranks; pins are plain street points (see spec rule 1).
- **Dot spacing:** people place dots about every 250–500 m and stretch to 1.4–2.5 km on long straight roads; every leg routed correctly, so the router is trusted for short legs exactly as intended.
- **Detour flag:** 1 flag in 60 legs (r3 dots 13→14: 714 m of road for 484 m straight, ratio 1.47, +229 m). The owner kept it in the reference, so it is a false alarm on a correct leg. The closest correct legs that were *not* flagged: ratio 1.42 with +95 m (r1, saved by the +100 m floor) and 1.48 with +33 m (r3, a short leg). Both conditions earn their keep. Recommendation: **keep 1.4× and +100 m**; a flag only warns, it never blocks.
- **Leg margin 300 m:** no leg failed or wandered, including a 2.5 km leg. Keep.
- **Snapping a dot to the street:** taps landed within 19 m of a street (median 0–1 m). Nearest street (top 8 by KNN, then metric distance) is enough. Keep.
- **Minimum zoom for dots (14):** no problems seen. Keep.
- **Latency:** warm requests for r3 take 55–80 ms; 8 simultaneous requests (like quick edits) take up to 330 ms; the first request after idling 140–290 ms. The owner once saw 1079 ms on r3 in the page; it could not be reproduced and is most likely machine load at the time (browser + 3 GB Docker VM). Every edit re-routes the whole route, so time grows with route length. **M5 improvement:** re-route only the legs next to the changed dot (a change then costs ~20 ms regardless of route length).

### Spec edit (Dots as the input), written 2026-12-09 at the owner's request
Touches: §1 goal wording, §3 scope, §7.1 interaction, §7.2 (brush → dots), §7.3 path computation (per-leg routing with `pgr_withPointsVia`, detour 1.4× / +100 m, leg margin 300 m [S]), pins snap to the street at the pin, dots from zoom 14 [S], §10 gestures (tap adds a dot, drag or middle-drag pans), and the M0/M6 done-when wording.


## Carry-over to the real app
The spike is throwaway: the real app never imports from `spike/`. Its code and tests are the exact record of logic that worked, so each milestone **ports** the pieces below: it reads the spike file, then rewrites it to fit the real structure (Prisma, the api `geo` module, `packages/shared` zod schemas, spec §7 values). This section says why a piece matters; the code says exactly how. Brush code (`coveredSegments`, `computePath`, `paint.ts`, `brush.ts`, the brush parts of `App.tsx`) is **not** carried over.

### What to port, where, and when
Milestone numbers follow the spec §15 order of 2026-12-11 (drawing + submission is M5).

| Spike file / symbol | What it holds | Moves to | Milestone |
|---|---|---|---|
| `db/Dockerfile` | Postgres 17 + PostGIS 3.7 + pgRouting 4.0.3 + osm2pgrouting + osmium, pinned by digest and package version | Docker Compose database image | M1 |
| `db/initdb/01-extensions.sql` | `postgis`, `pgrouting` (add `pg_trgm`) | database init | M1 |
| `docker-compose.yml` `command` | `shared_buffers=512MB`, `effective_cache_size=1GB`, `work_mem=32MB`, `jit=off` | Compose | M1 |
| `db/scripts/import-roads.sh`, `mapconfig.xml`, `post-import.sql` | clip the SA extract to a metro bbox (osmium), keep `highway` ways, convert to XML (osm2pgrouting reads XML only), `osm2pgrouting` with `mapconfig.xml` choosing the car-routable highway types, then indexes + `ANALYZE` + sanity counts; reuses the clip unless `RECLIP=1`, drops old tables first, deletes intermediates | road import script | M1 |
| `db/guarded-import.sh` | kills the import if free disk drops below 2 GB | road import script | M1 |
| `server/src/schemas.ts` `LngLatSchema` | [lng, lat] bounded to South Africa (lng 16–33, lat −35 to −22) | `packages/shared` | M1 |
| `server/src/schemas.ts` `NodeRouteRequestSchema`, `NodeParamsSchema` | origin, ≤300 dots, optional destination; margin and detour ratio | `packages/shared` (fixed values from spec §7.3, not client params) | M5 |
| `server/src/geo.ts` `createPool`, `warmUp` | pool of 4 with no idle timeout; `pg_prewarm` of `ways`, `ways_vertices_pgr` and their indexes, and opening every pool connection, before the server listens | api `geo` module + start-up | M1 (warm-up), M5 |
| `server/src/geo.ts` `computeNodeRoute` | the dots pipeline: one snap query for all points (KNN 8, then geography distance, `ST_LineInterpolatePoint`); drop consecutive identical snaps; per-leg envelopes grown by the margin, inlined into the edges SQL; one `pgr_withPointsVia(..., 'b', directed, strict => false, details => false)` call; legs keyed by `start_vid`; detour and no-path statuses | api `geo` module | M5 |
| `server/src/geo.ts` `stepCtes` | turns pgRouting rows into geometry, cutting the first and last edge at the pin fractions with `ST_LineSubstring` so the path ends exactly at the pins | api `geo` module | M5 |
| `server/src/geo.ts` `matchScore` | share of one line within N m of another, used to compare a result with a reference | api tests | M5 |
| `server/test/nodes.test.ts` | dots every ~500 m reproduce a route ending mid-street; route draws before B; duplicate dot ignored; Albertina Sisulu Rd is one-way **eastbound** (westbound = detour); schema defaults | api tests | M5 |
| `server/bench/run.ts` | replays recorded routes, reports match and p95 | latency check against the 1 s target | M5 |
| `fixtures/r1–r3` | 3 real routes (owner, 2026-12-09), each with dots and a checked reference | seed data; regression fixtures | M2, M5 |
| `web/src/nodes.ts` (+ tests) | pure dot-list operations: `routePoints`, `appendDot`, `insertDot` (leg index → dot index), `moveDot`, `removeDot`, `pointLabel` | `apps/web` | M5 |
| `web/src/dots.ts` `addDotsLayers`, `useDots` | leg layers (ok / detour / no path), numbered draggable markers, tap a leg (±6 px hit box) to insert, tap a dot to delete, debounce + abort, undo history | `apps/web` drawing flow | M5 |
| `web/src/App.tsx` middle-drag pan effect | pan with the middle button in any tool; blocks browser autoscroll | `apps/web` map | M2 |
| `web/src/App.tsx` top + `vite.config.ts` | `setWorkerUrl(…maplibre-gl-worker.mjs?worker&url)` and `worker: { format: 'es' }` (without them the map is blank under Vite) | `apps/web` map setup | M2 |
| `web/src/index.css` `.map, .map.maplibregl-map` | the map container must win over MapLibre's `position: relative`, or it is 0 px tall | `apps/web` | M2 |
| `web/src/App.tsx` map options | `maxPitch: 0`, rotation off; hide the `Building 3D` layer | `apps/web` map | M2 |

### What changes when it is ported
- **Incremental legs (spec §7.3.7):** the spike re-routes the whole route on every change; the app recomputes only the legs next to the changed dot, and recomputes everything once on save.
- **Fixed values:** margin 300 m and detour 1.4× / +100 m come from the spec, not from client-supplied params.
- **Cancel abandoned work:** when the client aborts a request, cancel its database query too (the spike lets it run).
- **Storage:** a submission stores `origin`, `destination`, `dots` (MultiPoint) and the computed geometry via Prisma `Unsupported(...)` columns; all spatial SQL stays in the `geo` module.
- **Timing:** measure from after the pool connection is acquired, and report queue time separately (the spike's `timingMs` mixes them).

### Environment lessons (this Windows machine)
- Docker Desktop's VM grew to ~4 GB during the import and Windows grew `pagefile.sys` until C: was full. `C:\Users\Luyanda\.wslconfig` now caps WSL at 3 GB; keep the disk guard on imports.
- After a database restart the first routing query took 15 s until the cache was warm; `warmUp` fixes it.
- osm2pgrouting marks a forbidden direction with a negative `cost` / `reverse_cost`; map it to `-1` in the edges SQL.
- Keep the downloaded `data/south-africa-latest.osm.pbf` (406 MB) and move it to the real project instead of downloading it again.

### When the spike can go
Delete `spike/m0` after M5 ships and every row above has been ported (git history keeps it).
