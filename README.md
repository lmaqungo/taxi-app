# Taxi Route Map

A crowdsourced map of South African minibus taxi routes. The spec is [docs/spec.md](docs/spec.md).

## Layout
- `apps/web`: React + TypeScript + Vite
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
3. Import the road network. By default this is the City of Johannesburg; it takes about 5 minutes and stops if free disk drops below 2 GB:
   ```powershell
   pnpm roads:import
   ```
   Settings: `BBOX=minLng,minLat,maxLng,maxLat` (or `none`), `PBF=data/<file>.osm.pbf`, `RECLIP=1`.

## Run
```powershell
pnpm dev
```
This creates `.env` from `.env.example` if needed, starts the database (port 5434), applies migrations, and runs the api (port 3000) and the web app (http://localhost:5173).

## Checks
```powershell
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```
The api tests need the database up, migrated and imported.

## Data
Road data © OpenStreetMap contributors, available under the [Open Database License](https://www.openstreetmap.org/copyright). `data/fixtures/jhb-cbd.osm.pbf` is a small extract of it (Johannesburg CBD roads) used by CI.
