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
- **Latency:** warm requests for r3 take 55–80 ms; 8 simultaneous requests (like quick edits) take up to 330 ms; the first request after idling 140–290 ms. The owner once saw 1079 ms on r3 in the page; it could not be reproduced and is most likely machine load at the time (browser + 3 GB Docker VM). Every edit re-routes the whole route, so time grows with route length. **M6 improvement:** re-route only the legs next to the changed dot (a change then costs ~20 ms regardless of route length).

### Spec edit (Dots as the input), written 2026-12-09 at the owner's request
Touches: §1 goal wording, §3 scope, §7.1 interaction, §7.2 (brush → dots), §7.3 path computation (per-leg routing with `pgr_withPointsVia`, detour 1.4× / +100 m, leg margin 300 m [S]), pins snap to the street at the pin, dots from zoom 14 [S], §10 gestures (tap adds a dot, drag or middle-drag pans), and the M0/M6 done-when wording.

