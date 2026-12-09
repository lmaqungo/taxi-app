# M0 spike: paint-to-path (throwaway)

Validates spec §7.3 on real Johannesburg streets before any product code exists.
Not product code: M1 builds the real monorepo and must exclude `spike/**`.
The SQL in `server/src/geo.ts` is the reference for M6's api `geo` module.

## One-time setup (PowerShell, from `spike/m0`)

```powershell
Copy-Item .env.example .env
```
Put your MapTiler key in `web/.env.local`:
```
VITE_MAPTILER_KEY=...
```
Download the extract to `data/` (git-ignored):
`https://download.geofabrik.de/africa/south-africa-latest.osm.pbf`

```powershell
pnpm install
pnpm db:up        # builds taxi-m0-db:dev on postgres:17, port 5433
pnpm db:import    # clip JHB -> osm2pgrouting -> indexes (stops if C: < 2 GB free)
```

## Run

```powershell
pnpm dev          # server :8787 + web :5173
```
Open http://localhost:5173, zoom to ≥ 15, pick **Brush**, paint the route, place **A** and **B**.
The path computes automatically 400 ms after the last change. Tune thresholds in the panel.

## Recording fixtures (for the "done when" check)

For each route set a **Route id** (`r1`, `r2`, `r3`):
1. Paint it carefully, check it against the real streets → **Save as reference** → move the file into `fixtures/`.
2. **Clear**, then paint it 2–3 times *carelessly but honestly* → **Export fixture** each time.
3. Paint one with a section missing → **Export gap fixture**.

## Checks

```powershell
pnpm typecheck
pnpm lint
pnpm test         # unit tests + DB integration tests (DB must be up and imported)
pnpm bench        # threshold sweep over fixtures -> bench-results.json
```

## Clean up after M0

```powershell
docker compose down -v
docker rmi taxi-m0-db:dev
```

## Dots mode (experiment)

Toggle **Brush | Dots** in the toolbar. Each mode keeps its own work, and pins A and B are shared.
1. Place **A**, pick **Add dots** (zoom 14 or closer), and tap the streets in the order the taxi drives. Then place **B**.
2. Each dot jumps onto its street, and each leg is routed along the streets (one-way streets respected).
   - **Amber leg:** much longer than the straight line between its dots. Check it; if it's wrong, tap the leg to insert a dot.
   - **Red dashed:** no legal way between the dots.
3. Editing: tap a leg to insert a dot there, drag a dot to move it, tap a dot to delete it, Undo to step back.
4. **Export fixture** saves `<name>.<time>.dots.json`. Put it in `fixtures/` next to the brush fixtures. `pnpm bench` then prints a Brush vs Dots table per route, covering match with the reference, latency and input effort.

