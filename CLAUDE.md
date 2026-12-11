# CLAUDE.md

Crowdsourced map of South African minibus taxi routes. The full spec is in `docs/spec.md` and it is the source of truth. Read it before you plan any milestone.

## Working rules
- Work **one milestone at a time** (spec §15). Use plan mode for each milestone and wait for approval before editing.
- A milestone is done only when its "done when" criteria are met **and** typecheck, lint and tests pass.
- Before scaffolding or starting a milestone, **list every account, credential or API key I need to create**, then stop.
- Use official scaffolding CLIs rather than hand-writing project boilerplate.
- Don't change `docs/spec.md` silently. If a decision needs to change, propose the edit and wait. Thresholds marked [S] may be tuned, but record the new value in the spec.
- Ask before adding a dependency that isn't listed in spec §12.
- No AI attribution in git: no `Co-Authored-By` trailers or "Generated with Claude Code" lines in commits or PRs.
- **M0 spike carry-over:** `spike/m0` is a throwaway prototype that validated the route input (dots) and the road database. When planning any milestone, also read `spike/m0/FINDINGS.md`, especially "Carry-over to the real app". Port every row listed for that milestone: read the spike code and its tests, then rewrite them to fit this structure. Don't reinvent what the spike already solved, and never import from `spike/`. If a plan departs from the spike, say why.

## Stack
pnpm monorepo · `apps/web` (React, TS, Vite, Tailwind CSS, MapLibre GL JS, Turf.js, TanStack Query) · `apps/api` (Express, TS, REST) · `packages/shared` (zod schemas and types) · Postgres + PostGIS + pgRouting + pg_trgm · Prisma · Better Auth (email + password only for now).

## Commands
- `pnpm install`
- `pnpm dev`: start the database (port 5434), apply migrations, seed, run api (3000) and web (5173)
- `pnpm roads:import`: import OSM roads into the `roads` schema (`BBOX`, `PBF`, `RECLIP` settings; Gauteng by default). Needs the WSL memory cap raised to 6 GB while it runs
- `pnpm typecheck` · `pnpm lint` · `pnpm test` · `pnpm build`. The api tests need the database up, migrated and imported.
- `pnpm db:migrate`: apply migrations. New migration: `pnpm --filter @taxi/api exec prisma migrate dev --create-only --name <name>`, add any CHECKs by hand, then `prisma migrate dev`.
- `pnpm db:seed`: load the seed data (`apps/api/prisma/seed/routes.json`: the M0 routes r1–r3 and their ranks) and a local dev account (`DEV_ACCOUNT` in `apps/api/src/seed.ts`). Idempotent.
- `pnpm --filter @taxi/api bench:viewport`: viewport fetch latency with 100 synthetic routes (not on CI).
- `pnpm --filter @taxi/api bench:path`: path computation over the M0 routes r1–r3, match and p95 (needs the Gauteng import; not on CI).
- `pnpm e2e`: Playwright drawing flow. Reuses running `pnpm dev` servers (or starts them), stubs MapTiler with a blank style, and uses the installed Chrome locally. Needs roads imported. It signs up one `@e2e.invalid` user per run and deletes it afterwards.
- The web app needs `VITE_MAPTILER_KEY` in `apps/web/.env.local` (git-ignored; see `apps/web/.env.example`).
- `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL` live in the root `.env`; `scripts/ensure-env.mjs` (run by `pnpm dev`) adds missing keys and generates the secret.
- TypeScript stays on ~6.0 until typescript-eslint supports TS 7.

## Geo rules
- SRID 4326 everywhere. Coordinates are **[lng, lat]**.
- Geometry columns are Prisma `Unsupported(...)` with GiST indexes. **All spatial SQL lives in the api `geo` module**. No raw spatial SQL anywhere else.
- Use `geography` casts or metre-based functions for distances and lengths. Never compare raw degree values.
- Road network tables come from `osm2pgrouting`, live in the `roads` schema (outside Prisma), and are read-only to the application.
- The **server** computes submission geometry. Never trust geometry sent by the client.

## Invariants (spec §5)
- Routes are one-directional. Endpoints are a rank or a roadside point (ranks optional); origin and destination differ. Routes are **not** unique by endpoints.
- A Route has exactly one current submission; route updates are pending submissions decided by a timed review round, and replaced versions go to a read-only version history.
- One vote per user per submission. No voting on your own submission.
- Operating times are optional and **not clamped**. `end < start` means the route runs overnight.
- Fares are integer cents ZAR, 0 < fare ≤ 50000, and always stored with `fareReportedAt`.
- Soft-deleted content is excluded from the map, scores and status.

## Conventions
- Validate every API input with the zod schemas from `packages/shared`.
- Protected endpoints use `requireUser(auth)` and read the user with `sessionUser(res)` (`apps/api/src/session.ts`). Public endpoints that show the signed-in user something extra (their votes) use `optionalUser(auth)` and `maybeUser(res)`. Never return another user's email; display names are the only public identity.
- Status and round winners come from `routeStatus` and `roundWinner` in `packages/shared/src/votes.ts`; the SQL only counts votes. Review rounds close in `geo/rounds.ts` (`closeDueRounds`), called by a one-minute job in `apps/api/src/index.ts` and before route reads. Pass `now` in, so tests control the clock.
- No user location is ever stored.
- Keep the OSM attribution visible on the map.
- Style all UI with Tailwind utility classes. `apps/web/src/index.css` holds only the Tailwind entry, `@theme` tokens and third-party CSS layer imports. No other CSS files or inline style objects, except values MapLibre needs as paint properties (`apps/web/src/theme.ts`, kept in step with `@theme`).
