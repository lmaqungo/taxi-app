# Taxi Route Map

A crowdsourced map of South African minibus taxi routes. The spec is [docs/spec.md](docs/spec.md).

## Layout
- `apps/web`: React + TypeScript + Vite, Tailwind CSS, MapLibre GL JS, TanStack Query
- `apps/api`: Express + TypeScript, Prisma, and the `geo` module (all spatial SQL)
- `packages/shared`: zod schemas and types used by both
- `db/`: database image (Postgres 17 + PostGIS + pgRouting + pg_trgm) and the road import
- `spike/m0`: throwaway M0 prototype; never imported by the app

## Setup
You need Node 24, pnpm and Docker Desktop. On Windows, run the commands from PowerShell; the road import uses Git Bash.

1. Install dependencies:
   ```powershell
   pnpm install
   ```
2. Download the South Africa extract into `data/` (git-ignored, about 400 MB):
   https://download.geofabrik.de/africa/south-africa-latest.osm.pbf
3. Import the road network. By default this is Gauteng (about 920k road edges); it takes about 6 minutes plus a one-off 3–4 minutes to filter the national extract to roads, and stops if free disk drops below 2 GB. The importer peaks at about 3.5 GB of memory, so on Windows raise the WSL cap for the import (`memory=6GB` in `%USERPROFILE%\.wslconfig`, then `wsl --shutdown` and restart Docker Desktop) and set it back afterwards:
   ```powershell
   pnpm roads:import
   ```
   Settings: `BBOX=minLng,minLat,maxLng,maxLat` (or `none`), `PBF=data/<file>.osm.pbf`, `RECLIP=1`.
4. Add a MapTiler key for the base map: copy `apps/web/.env.example` to `apps/web/.env.local` (git-ignored) and set `VITE_MAPTILER_KEY`. Restrict the key to `http://localhost:5173` in the MapTiler dashboard.

## Run
```powershell
pnpm dev
```
This creates `.env` from `.env.example` if needed (adding any missing keys and a random `BETTER_AUTH_SECRET`), starts the database (port 5434), applies migrations, loads the seed data, and runs the api (port 3000) and the web app (http://localhost:5173).

`pnpm db:seed` loads the seed data on its own: the three real routes recorded in M0 (north-west Johannesburg) and their ranks, plus a local dev account to log in with (email `dev@seed.invalid`; the password is `DEV_ACCOUNT` in `apps/api/src/seed.ts`). It is safe to run again.

## Checks
```powershell
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```
The api tests need the database up, migrated and imported.

Viewport fetch latency (not run on CI) adds 100 synthetic routes, times 200 requests, and removes them again:
```powershell
pnpm --filter @taxi/api bench:viewport
```

## Data
Road data © OpenStreetMap contributors, available under the [Open Database License](https://www.openstreetmap.org/copyright). `data/fixtures/jhb-cbd.osm.pbf` is a small extract of it (Johannesburg CBD roads) used by CI.
