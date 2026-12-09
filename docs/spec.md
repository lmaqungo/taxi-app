# Taxi Route Map — Product & Build Spec

> Working title — name TBD.
> Items marked **[S]** are suggestions made while refining this spec, not decisions the owner has made. Treat their *values* as defaults that can be tuned. Ask before changing anything that is not marked [S].

---

## 1. Goal

Minibus taxis are South Africa's dominant form of public transport, but route knowledge spreads only by word of mouth. Anyone in an unfamiliar area has to learn the routes the hard way.

This app crowdsources a map of taxi routes across the country. People who know a route paint it on a map. The app snaps the painting to real streets. Other users vote on competing versions, so the most accurate version of each route rises to the top.

**Success for v1:** a person new to an area can open the map, search the area, and see which routes run there: origin, destination, the streets taken, operating hours and fare, with a clear signal of how much the community trusts each one.

**Inspiration:** hoodmaps.com (painting on a map). Uber (route highlighting style).

---

## 2. Users

- **Anonymous visitors:** view the map, search, filter, open route details.
- **Registered users:** everything above, plus create ranks, submit routes, vote, and report content.
- **Admin [S]:** soft-delete content and handle reports.

Users are pseudonymous. Display names are public, emails never are.

---

## 3. Scope

### v1 (in scope)
- Public map with routes, search, filters, and a route detail drawer
- Email + password accounts
- Rank creation
- Route submission via the paint tool, with street snapping
- Voting on submissions, and route status derived from votes
- Reporting and admin soft-delete
- Mobile and desktop support

### Out of scope for v1
- Social login (enabled later in Better Auth through configuration, with no migration)
- Editing a submission's geometry after creation. Submit a new version instead [S]
- Eraser tool. Undo-last-stroke and clear are enough for v1 [S]
- Trip planning (routing a passenger across several taxi routes)
- Taxi association / operator fields [S] (see §13)
- Offline support and a native app
- Fare history (only the latest reported fare per submission)

---

## 4. Domain model

All geometry uses **SRID 4326**, with coordinates in **[longitude, latitude]** order (GeoJSON order).

### Rank
A taxi rank, which is the start or end point of routes.
- `id`, `name`, `location` (Point), `createdById`, `createdAt`, `deletedAt`

### Route
The canonical identity of a taxi route: one direction, from one rank to another.
- `id`, `originRankId`, `destinationRankId`, `createdAt`
- Display name is derived: `"{origin} → {destination}"`

### Submission
One user's proposed version of a Route. Votes attach to submissions.
- `id`, `routeId`, `authorId`
- `geometry` (LineString): the computed street path, ordered from origin to destination
- `paintedArea` (MultiPolygon): the user's raw painting, kept so the path can be recomputed if the road data changes [S]
- `nickname` (optional, short free text, e.g. "via Main Reef Rd")
- `operatingStart`, `operatingEnd` (optional local times, SAST)
- `operatingNote` (optional free text, e.g. "weekdays only")
- `fareCents` (optional integer, ZAR), `fareReportedAt`
- `createdAt`, `deletedAt`

### Vote
- `userId`, `submissionId`, `value` (+1 or −1), `createdAt`, `updatedAt`

### Report
- `id`, `reporterId`, target (rank or submission), `reason`, `createdAt`, `resolvedAt`, `resolvedById`

### Road network (imported, read-only)
OSM roads imported with `osm2pgrouting` into pgRouting tables. Application code never writes to these tables.

---

## 5. Rules and invariants

These must always hold. Enforce them in the database where possible, and in the API otherwise.

**Routes and ranks**
1. A Route has `originRankId ≠ destinationRankId`.
2. A Route is **one-directional**. A→B and B→A are different Routes.
3. At most one Route exists per `(originRankId, destinationRankId)` pair (unique constraint) [S]. Different corridors between the same two ranks compete as submissions of that one Route.
4. When a user creates a rank within **150 m** [S] of an existing rank, the UI first offers the existing rank. Creating a duplicate anyway is allowed but needs an explicit confirmation.

**Submissions**
5. A submission's geometry starts at the snapped origin and ends at the snapped destination.
6. A submission can only be saved if the path computation succeeded (see §7.3). The client never supplies the final geometry. The **server computes it**.
7. Submissions are immutable after creation, except for soft-delete by the author or an admin [S].
8. Operating times are both optional. If both are present and `end < start`, the route runs overnight. This is valid. **Times are not clamped.**
9. `fareCents` is optional. If present: `0 < fareCents ≤ 50000` (R500 sanity cap) [S]. Setting a fare also sets `fareReportedAt`.
10. The fare is always displayed with its date ("R18 · reported Mar 2026").

**Votes**
11. One vote per user per submission (unique constraint). Users may change or withdraw their vote.
12. Users cannot vote on their own submissions [S].
13. Soft-deleted submissions are excluded from scores and status.

**Status** (computed per Route from its non-deleted submissions; *net* = upvotes − downvotes) [S, all thresholds]
- **New:** the top submission's net score is below 3.
- **Contested:** the top two submissions both have net ≥ 3 and are within 2 of each other.
- **Confirmed:** the top submission has net ≥ 3 and leads the runner-up by more than 2.

---

## 6. Map and viewing

- The base map is **MapLibre GL JS** with vector tiles from **MapTiler** (free tier) [S]. The OSM attribution must stay visible (ODbL requirement).
- By default the map shows **only the top-voted submission for each Route**. Alternative submissions appear only in the detail drawer.
- Routes are fetched for the current viewport (bounding-box query), and routes are hidden below zoom 11 [S] so the map stays readable.
- **Highlighting (Uber style):** thick route lines with a darker casing. When a route is selected, all other routes dim and the selected one is drawn on top.
- **Clicking a route** opens a **bottom drawer** with: origin → destination, operating times (or "unknown"), fare with its reported date, status, net votes, vote buttons, a report button, and a list of alternative submissions. Each alternative can be previewed on the map.
- Rank markers appear from zoom 13 [S]. Tapping a rank lists the routes that start or end there.

---

## 7. Route submission flow

### 7.1 Interaction
1. A registered user taps the **"+" button** in a corner of the map.
2. The **drawing toolbar** slides up from the bottom. It contains the brush toggle, brush width control, origin pin, destination pin, undo last stroke, clear, cancel, and confirm (disabled at first).
3. Draw mode requires **zoom ≥ 15** [S]. At lower zoom levels the brush is disabled and a hint says "zoom in to draw".
4. With the brush active the user paints along the streets the taxi takes.
5. **Debounced highlighting:** **400 ms** [S] after the last stroke, the painted area is sent to the server. The road segments it covers are highlighted in the Uber style. This step only gives feedback; the segments are not yet ordered.
6. The user places **origin** and **destination** pins. Each pin snaps to a nearby existing rank or creates a new one (rule 4).
7. Once both pins are placed and painting is present, the server computes the ordered path (§7.3).
   - **Success:** the path is shown as the proposed route and **confirm becomes enabled**.
   - **Gap:** the unconnected section is shown, confirm stays disabled, and a message says "the painting doesn't connect the two ranks — paint the missing section".
8. When the user confirms, the **details form** appears: nickname, operating times, operating note, fare. All fields are optional.
9. The user saves. The app attaches the submission to the existing Route for that rank pair, or creates the Route if it doesn't exist yet.

### 7.2 Brush
- **Round brush:** round line caps and round joins.
- **Smoothed strokes:** raw pointer input is thinned (minimum spacing between points), simplified (Ramer–Douglas–Peucker), then smoothed (Chaikin or Catmull–Rom). The stroke is rendered smoothed while being drawn, not only after release. There must be no jagged MS-Paint edges.
- **Width is clamped:** **12–40 screen px, default 20** [S], adjusted with a slider. Because draw mode requires zoom ≥ 15, the width on the ground is bounded as well.
- When the stroke ends, each stroke is converted from screen pixels to metres at the current zoom and buffered into a polygon (Turf.js). All strokes are merged into one painted area.
- Painting is allowed anywhere. Strokes are **not** restricted to streets while being drawn. Snapping happens on the server.

### 7.3 Path computation (server, PostGIS + pgRouting)
1. **Covered segments:** a road segment counts as painted when **≥ 60%** [S] of its length lies inside the painted area. This keeps cross streets at intersections from leaking in.
2. **Path:** shortest path (`pgr_dijkstra`, directed, respecting one-way streets) from the road vertex nearest the origin rank to the vertex nearest the destination rank. The search is limited to the painted area's bounding box plus a margin.
3. **Cost:** painted segments cost their length. Unpainted segments cost **20×** their length [S]. This soft constraint lets small gaps be bridged without letting the path wander.
4. **Acceptance:** the path is valid only if the unpainted portion is **≤ 15% of its total length** [S]. Otherwise the result is "gap", and the unpainted sections are returned so the UI can show them.
5. **Routable roads:** car-accessible OSM highway types, including `service`. Exclude footways, paths, cycleways and steps.
6. **Bounds:** reject a painted area that produces a path longer than **150 km** [S]. Target **p95 < 1 s** for a path of 30 km or less.

The hard-vs-soft constraint and every threshold above are **validated in the M0 spike** before they are fixed.

---

## 8. Search and filter

**Search** (a single box) covers:
- **Places:** geocoding through MapTiler [S] (not the public Nominatim service, whose usage policy rules out autocomplete). Selecting a place zooms the map to it.
- **Ranks** by name: Postgres trigram search (`pg_trgm`) [S]. Selecting a rank zooms to it and filters to routes touching it.
- **Routes** by origin/destination name or nickname.

**Filters** (all optional, combinable):
- Destination rank
- **Operating now** (based on the operating times; routes with unknown hours are included but labelled)
- Maximum fare
- Status: confirmed / contested / new
- **Hide new routes**, which hides routes with low votes
- Updated in the last 30 / 90 days

**Default:** top submission per Route, all statuses, no filters.

---

## 9. Accounts, abuse and moderation

- **Better Auth**, with only email + password enabled in v1. Social providers are added later through configuration.
- Email verification is required before launch. It may be skipped in local development [S].
- **Rate limits [S]:** 10 submissions per user per day, 200 votes per user per day, 20 ranks per user per day, and a per-IP limit on auth endpoints.
- Any registered user can report a rank or submission. Admins review reports and soft-delete content.
- No user location is stored. Map positions are only ever ones the user explicitly placed.

---

## 10. Non-functional requirements

- **Scale:** 1,000 monthly users at launch. No premature scaling work; one API instance and one Postgres instance.
- **Devices:** mobile and desktop, latest two versions of major browsers.
- **Gestures:**
  - Outside draw mode, one finger pans and pinch zooms.
  - In draw mode on touch screens, **one finger paints and two fingers pan or zoom**.
  - In draw mode on desktop, drag paints, the scroll wheel zooms, and **holding space while dragging** pans [S].
- **Performance:** path computation p95 < 1 s (§7.3). Viewport route fetch p95 < 500 ms [S].
- **Accessibility:** all non-drawing UI works with a keyboard, has visible focus states, and meets WCAG AA contrast. Route status is shown by line style as well as colour.
- **Data:** a South Africa OSM extract from Geofabrik, refreshed manually in v1. Stored submission geometry doesn't depend on the road table, so re-importing the roads doesn't break existing routes.

---

## 11. Design direction

- **Neobrutalism:** thick black borders, hard offset shadows, flat fills, bold type, chunky controls with large tap targets.
- **Brand palette (chrome):** at most 4 colours from the South African flag [S: black, white, green #007A4D, gold #FFB612].
- **Map data colours sit outside the brand palette [S]:** one route colour (flag blue #002395), with status shown by line style: confirmed = solid and thick, contested = dashed, new = thin and translucent. The selected route is drawn in gold, on top.
- UI visuals are generated with AI tooling. This spec controls behaviour and layout rules, not pixel-level design.

---

## 12. Stack

- **Monorepo** (pnpm workspaces) [S]:
  - `apps/web`: React + TypeScript + Vite, MapLibre GL JS, Turf.js, TanStack Query [S]
  - `apps/api`: Express + TypeScript, REST
  - `packages/shared`: zod schemas and the types shared by web and api [S]
- **Database:** PostgreSQL with **PostGIS**, **pgRouting**, `pg_trgm`.
- **ORM:** Prisma for all non-spatial data. Geometry columns are declared as `Unsupported("geometry(...)")` with GiST indexes. **All spatial reads and writes go through raw SQL in a single `geo` module** in the API.
- **Auth:** Better Auth.
- **Local development:** Docker Compose for Postgres with PostGIS and pgRouting.
- **Testing [S]:** Vitest for unit tests, Supertest for API tests, Playwright for the drawing flow from M6.
- **Hosting:** not decided (see §14). The database host **must support PostGIS and pgRouting**.

---

## 13. Risks

- **The core mechanic is unproven.** Painted area → snapped path might feel wrong on real streets. Mitigation: M0 spike before anything else.
- **Duplicate ranks** are where duplicate routes would come back (rule 3 makes Routes unique only per rank pair). Mitigation: rule 4. Watch this in real use.
- **Route territory is contested in the taxi industry, sometimes violently.** A public map of routes is not neutral. For v1: keep users pseudonymous, store no association or operator fields, and have a documented takedown process before launch.

---

## 14. Open questions (owner to decide)

1. Hosting provider (must support PostGIS and pgRouting).
2. Licence for user-contributed route data.
3. Whether a route's metadata (fare, times) should eventually live on the Route instead of on each submission.

---

## 15. Milestones

Work through these in order. Each one ends in something that can be demonstrated. Don't start a milestone until the previous one meets its "done when" criteria.

**M0 — Spike: paint-to-path**
A throwaway page with MapLibre, the brush (round, smoothed, clamped), and two SQL queries (covered segments, cost-weighted path) over one metro's OSM extract in pgRouting.
*Done when:* painting a real, known taxi route with a careless but honest stroke produces the correct street path in under about 1 s, on at least 3 test routes. The chosen thresholds are written back into §7.3.

**M1 — Scaffold**
Monorepo, Express API, React app, Docker Compose database with PostGIS/pgRouting/pg_trgm, Prisma schema for §4, road import script, lint/typecheck/test scripts, CI.
*Done when:* one command starts everything locally, CI is green, and the road import runs from a single script.

**M2 — Public map**
Viewport route fetch, rendering in the Uber style, rank markers, zoom thresholds, seed data.
*Done when:* seeded routes render and refetch on pan/zoom within the latency target.

**M3 — Detail drawer + search/filter**
Drawer from §6, search from §8, all filters.
*Done when:* every filter and search type works against the seed data, on mobile and desktop.

**M4 — Accounts**
Better Auth with email + password, session handling, pseudonymous display names, auth rate limits.
*Done when:* a user can sign up, log in, and log out; protected endpoints reject anonymous requests.

**M5 — Ranks**
Create rank, proximity prompt (rule 4), rank search.
*Done when:* rule 4 behaves as specified, and ranks appear on the map and in search.

**M6 — Drawing + submission**
The full flow from §7, using the thresholds validated in M0.
*Done when:* a logged-in user can paint, pin, compute, confirm, fill in details and save; the gap case blocks confirm; rules 5–10 are enforced on the server; Playwright covers the happy path and the gap path.

**M7 — Voting + status**
Votes, status computation, status line styles, alternatives in the drawer.
*Done when:* rules 11–13 and the status thresholds are enforced and covered by tests.

**M8 — Moderation**
Reports, admin role, soft delete, remaining rate limits.
*Done when:* reported content can be reviewed and removed, and removed content disappears from the map and scores.

**M9 — Design pass**
Apply neobrutalism across the app, responsive polish, gesture rules from §10, accessibility check.
*Done when:* the app meets §10 and §11 on a phone and a desktop browser.
