# Taxi Route Map — Product & Build Spec

> Working title — name TBD.
> Items marked **[S]** are suggestions made while refining this spec, not decisions the owner has made. Treat their *values* as defaults that can be tuned. Ask before changing anything that is not marked [S].

---

## 1. Goal

Minibus taxis are South Africa's dominant form of public transport, but route knowledge spreads only by word of mouth. Anyone in an unfamiliar area has to learn the routes the hard way.

This app crowdsources a map of taxi routes across the country. People who know a route trace it on a map by tapping dots along the streets the taxi takes. The app connects the dots along real streets. Other users vote on competing versions, so the most accurate version of each route rises to the top.

**Success for v1:** a person new to an area can open the map, search the area, and see which routes run there: origin, destination, the streets taken, operating hours and fare, with a clear signal of how much the community trusts each one.

**Coverage:** v1 covers **Gauteng** [S]. Other provinces follow as their roads are imported; the code has no region-specific logic.

**Inspiration:** hoodmaps.com (drawing on a map). Uber (route highlighting style).

---

## 2. Users

- **Anonymous visitors:** view the map, search, filter, open route details.
- **Registered users:** everything above, plus create ranks, submit routes, suggest route updates, vote, and report content.
- **Admin [S]:** soft-delete content and handle reports.

Users are pseudonymous. Display names are public, emails never are.

---

## 3. Scope

### v1 (in scope)
- Public map with routes, search, filters, and a route detail drawer
- Email + password accounts
- Rank creation
- Route submission by connecting dots along the streets (§7), with street snapping. Routes may start and end at a rank or at the roadside
- Route updates: suggested changes to an existing route, decided by a timed vote, with a version history
- Voting on submissions, and route status derived from votes
- Reporting and admin soft-delete
- Mobile and desktop support
- Coverage: Gauteng only (§10)

### Out of scope for v1
- Social login (enabled later in Better Auth through configuration, with no migration)
- Editing a submission's geometry after creation. Suggest a route update instead (§7.4)
- Brush painting as an input. M0 tested it against dots and the owner chose dots (see `spike/m0/FINDINGS.md`)
- Trip planning (routing a passenger across several taxi routes)
- Taxi association / operator fields [S] (see §13)
- Offline support and a native app
- Fare history (only the latest reported fare per submission)

---

## 4. Domain model

All geometry uses **SRID 4326**, with coordinates in **[longitude, latitude]** order (GeoJSON order).

### Rank
A taxi rank. Routes often start or end at a rank, but they don't have to: many taxis load and drop off at the roadside.
- `id`, `name`, `location` (Point), `createdById`, `createdAt`, `deletedAt`

### Route
A taxi route in one direction. A Route is a container for its submissions: exactly one is **current** (the version everyone sees), others may be **pending** updates, and former current versions form its **version history**. Its endpoints are those of its current submission.
- `id`, `currentSubmissionId`, `roundStartedAt` and `roundEndsAt` (when the open review round opened and when it closes; both empty when no round is open), `createdAt`
- Display name is derived from the current submission: `"{origin} → {destination}"`. A rank endpoint uses the rank's name. A roadside endpoint uses the name of the nearest street in the road data, e.g. "Main Reef Rd (roadside)" [S].

### Submission
One user's proposed version of a Route: either the submission that created it, or a route update. Votes attach to submissions.
- `id`, `routeId`, `authorId`
- `state`: `current`, `pending` (a route update in an open review round) or `history` (a former current version)
- `origin`, `destination` (Point): where the route starts and ends, snapped to the street
- `originRankId`, `destinationRankId` (optional): set when that endpoint is a rank, empty for a roadside endpoint
- `replacedAt` (set when the submission moves to history)
- `geometry` (LineString): the computed street path, ordered from origin to destination
- `dots` (MultiPoint, in order, may be empty): the dots the user placed between origin and destination, as tapped. Kept so the path can be recomputed if the road data changes [S]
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

**Routes, endpoints and ranks**
1. Every submission has an origin and a destination. Each one is either a **roadside point** or attached to a **rank**. Ranks are optional. The origin and destination are at least **50 m** apart [S], and if both are ranks they are different ranks.
2. A Route is **one-directional**. A→B and B→A are different Routes.
3. Routes are **not unique by their endpoints**. Several Routes may share endpoints or streets. The app doesn't merge or block look-alike routes: users sort them out through voting, route updates and reports, as a crowdsourced map.
4. When a user creates a rank within **150 m** [S] of an existing rank, the UI first offers the existing rank. Creating a duplicate anyway is allowed but needs an explicit confirmation.

**Route updates and versions**
5. A Route always has exactly **one current submission**. The map shows the current submission by default.
6. A **route update** is a new submission attached to an existing Route, in the `pending` state. It may change anything about the route, including its endpoints (for example, extending it).
7. **Review rounds:** the first pending update on a Route opens a review round that closes **14 days** later [S]. Updates submitted while a round is open join that round. **Every round starts from zero:** a submission's *round score* counts only the votes cast or changed during the round (`updatedAt ≥ roundStartedAt`), so the current submission gets no head start from its earlier votes. A user who voted on the current submission before the round votes again to have that vote count in the round. When the round closes, the submission with the highest round score, among the current submission and the pending updates, becomes current. A tie, including a round nobody voted in, keeps the current submission [S]. A replaced current submission moves to the version history, and the losing updates are soft-deleted, which removes them from the list.
8. The **version history** is read-only: its submissions can't be voted on and aren't shown on the map, except as a preview from the detail drawer.

**Submissions**
9. A submission's geometry starts at the snapped origin and ends at the snapped destination.
10. A submission can only be saved if the path computation succeeded (every leg has a path, §7.3). The client sends only the origin, the dots and the destination; it never supplies the final geometry. The **server computes it**.
11. Submissions are immutable after creation, except for soft-delete by the author or an admin [S], and the state changes made when a review round closes (rule 7).
12. Operating times are both optional. If both are present and `end < start`, the route runs overnight. This is valid. **Times are not clamped.**
13. `fareCents` is optional. If present: `0 < fareCents ≤ 50000` (R500 sanity cap) [S]. Setting a fare also sets `fareReportedAt`.
14. The fare is always displayed with its date ("R18 · reported Mar 2026").

**Votes**
15. One vote per user per submission (unique constraint). Users may change or withdraw their vote.
16. Users cannot vote on their own submissions [S].
17. Soft-deleted submissions and version-history submissions are excluded from scores and status.

**Status** (computed per Route; *net* = upvotes − downvotes over all of a submission's votes; *round score* as in rule 7) [S, all thresholds]
- **Contested:** a review round is open, and the top two round scores among the current submission and its pending updates are both ≥ 3 and within 2 of each other. This takes precedence over the two below.
- **New:** the current submission's net score is below 3.
- **Confirmed:** the current submission's net score is 3 or more.

---

## 6. Map and viewing

- The base map is **MapLibre GL JS** with vector tiles from **MapTiler** (free tier) [S]. The OSM attribution must stay visible (ODbL requirement).
- The map shows **every Route, drawn with its current submission**. Pending updates and the version history appear only in the detail drawer, where each can be previewed on the map.
- Routes are fetched for the current viewport (bounding-box query), and routes are hidden below zoom 11 [S] so the map stays readable.
- **Highlighting (Uber style):** thick route lines with a darker casing. When a route is selected, all other routes dim and the selected one is drawn on top.
- **Clicking a route** opens a **bottom drawer** with: origin → destination, operating times (or "unknown"), fare with its reported date, status, net votes, vote buttons, a report button, and a **"Suggest a route update"** button.
  - While a review round is open, the drawer shows when it closes and lets the user **toggle between the current submission and each pending update**. The selected one is previewed on the map, with its own vote buttons.
  - The **version history** lists former current versions (date and author), each of which can be previewed on the map.
- Rank markers appear from zoom 13 [S]. Tapping a rank lists the routes whose current submission starts or ends there.
- The map can't be panned beyond the covered region (MapLibre `maxBounds`: the coverage bbox (§10) plus a **0.1°** margin [S]).

---

## 7. Route submission flow

### 7.1 Interaction
1. A registered user taps the **"+" button** in a corner of the map.
2. The **drawing toolbar** slides up from the bottom. It contains add dots, origin pin, destination pin, undo, clear, cancel, and confirm (disabled at first).
3. Adding dots requires **zoom ≥ 14** [S]. At lower zoom levels the tool is disabled and a hint says "zoom in to add dots".
4. The user places **origin** and **destination** pins. Each pin becomes a roadside endpoint by default. If an existing rank is within **50 m** [S], the app offers to attach the pin to it. The user can also create a new rank at the pin (rule 4).
5. With add dots active, the user **taps the streets the taxi takes, in order**, from the origin towards the destination (§7.2). Dots may be placed before or after the pins.
6. **Live legs:** **150 ms** [S] after each change, the origin, dots and destination are sent to the server, which returns the street path for every **leg** (the stretch between two consecutive points, §7.3). Each leg is drawn as soon as its two points exist, before the destination is placed.
   - **OK leg:** drawn in the Uber style.
   - **Detour leg:** a leg much longer than the straight line between its points (§7.3) is drawn in a warning style, with a message such as "714 m of road for 484 m straight — if the taxi doesn't go that way, tap the leg to add a dot". It is a hint, not an error: it doesn't block confirm.
   - **No-path leg:** when there is no legal way between two points (for example against a one-way street), the leg is drawn as a dashed straight line and a message says "no legal way between dots N and N+1 — move a dot or add one".
7. Once both pins are placed and every leg has a path, **confirm becomes enabled**. A no-path leg keeps it disabled.
8. When the user confirms, the **details form** appears: nickname, operating times, operating note, fare. All fields are optional.
9. The user saves. The server recomputes the path from the submitted points (rule 10). The app creates a new Route with this submission as its current submission. To change an existing route, the user suggests a route update instead (§7.4).

### 7.2 Dots
- **Tap a street** to add a dot at the end of the route.
- **Tap a leg** to insert a dot into that leg, between its two points. This is how a wrong leg is fixed: the new dot pulls it onto the right street.
- **Drag a dot** to move it. **Tap a dot** to delete it.
- **Undo** reverts the last dot change (add, insert, move or delete). **Clear** removes the dots, both pins and the computed route.
- Dots are numbered on the map, in route order, so messages can name a leg ("dots 13 → 14").
- Dots can be placed anywhere; the server snaps them to the street (§7.3). At most **300 dots** per route [S].
- Typical use (M0): a dot every 250–500 m, stretching to 1.5–2.5 km on long straight roads.

### 7.3 Path computation (server, PostGIS + pgRouting)
1. **Snapping:** every point (origin, dots, destination) snaps to the nearest routable street: the 8 nearest streets by index, then the closest by metric distance. The point lands **on the street at the tap position**, not at the nearest junction, so the path starts and ends exactly at the pins. A dot that snaps to the same spot as the previous point is ignored.
2. **Legs:** the path runs through the snapped points in order (`pgr_withPointsVia`, directed, respecting one-way streets), as the shortest path for each leg. Each leg's search is limited to the box around its two points grown by **300 m** [S].
3. **Leg status:** a leg is **ok**, **detour** when its road length is more than **1.4×** the straight-line distance between its points **and** more than **100 m** longer [S], or **no path** when no legal way exists.
4. **Acceptance:** the route is valid only if every leg has a path. The full path is the legs joined in order.
5. **Routable roads:** car-accessible OSM highway types, including `service`. Exclude footways, paths, cycleways and steps.
6. **Bounds:** reject a route longer than **150 km** [S]. Target **p95 < 1 s** for a route of 30 km or less.
7. **Incremental updates [S]:** while the user edits, only the legs next to a changed dot are recomputed, so each change costs about the same however long the route is. The save request always recomputes the whole route.
8. **Coverage:** the server rejects any origin, dot, destination or rank outside the covered region (§10) with "This area isn't covered yet."

These values were **validated in the M0 spike** on 3 real routes (2026-12-09, `spike/m0/FINDINGS.md`): all 3 were correct as first entered, with server p95 140–286 ms for 4–12 km.

### 7.4 Route updates
1. A registered user selects a route and taps **"Suggest a route update"** in the detail drawer.
2. The drawing toolbar opens as in §7.1. The current route is cleared from the drawing view, so the user can define the new version from scratch: place the origin and destination pins (rank or roadside), add dots, and confirm. The pins start empty [S].
3. The details form is pre-filled from the current submission and can be changed [S].
4. Saving creates a **pending update** attached to the original Route (rule 6). It opens a review round, or joins the round that is already open (rule 7).
5. During the round, users toggle between the current submission and the pending updates in the drawer and vote for the most accurate one.
6. When the round closes, the winner becomes the route's current submission and the default everyone sees. The replaced version goes into the version history, and the losing updates are removed (rule 7).
7. Rounds close at their `roundEndsAt` time. A periodic job closes due rounds, and a due round is also closed when its route is read, so a late job never shows a stale result [S].

---

## 8. Search and filter

**Search** (a single box) covers:
- **Places:** geocoding through MapTiler [S] (not the public Nominatim service, whose usage policy rules out autocomplete). Selecting a place zooms the map to it.
- **Ranks** by name: Postgres trigram search (`pg_trgm`) [S]. Selecting a rank zooms to it and filters to routes touching it.
- **Routes** by origin/destination name (rank name or roadside street name) or nickname.

**Filters** (all optional, combinable):
- Destination rank
- **Operating now** (based on the operating times; routes with unknown hours are included but labelled)
- Maximum fare
- Status: confirmed / contested / new
- **Hide new routes**, which hides routes with low votes
- Updated in the last 30 / 90 days

**Default:** every Route's current submission, all statuses, no filters.

---

## 9. Accounts, abuse and moderation

- **Better Auth**, with only email + password enabled in v1. Social providers are added later through configuration.
- Email verification is required before launch. It may be skipped in local development [S]. Email verification and password reset are built before launch, once an email provider is chosen (§14); v1 development runs without them.
- **Display names** are public pseudonyms: 3–30 characters (letters, digits, spaces, `.` `_` `-`), no `@`, unique ignoring case [S]. The email is private and never shown to other users.
- **Rate limits [S]:** 10 submissions (new routes and route updates together) per user per day, 200 votes per user per day, 20 ranks per user per day, and per IP on auth endpoints: 5 sign-in and 5 sign-up attempts per minute, 60 other auth requests per minute.
- Any registered user can report a rank or submission. Admins review reports and soft-delete content.
- No user location is stored. Map positions are only ever ones the user explicitly placed.

---

## 10. Non-functional requirements

- **Scale:** 1,000 monthly users at launch. No premature scaling work; one API instance and one Postgres instance.
- **Devices:** mobile and desktop, latest two versions of major browsers.
- **Gestures:**
  - Outside draw mode, one finger pans and pinch zooms.
  - In draw mode on touch screens, **a tap adds a dot**, one finger drags to pan, and pinch zooms. Dragging a dot moves it.
  - In draw mode on desktop, **a click adds a dot**, dragging with the left or **middle** button pans, and the scroll wheel zooms. Dragging a dot moves it.
- **Performance:** path computation p95 < 1 s (§7.3). Viewport route fetch p95 < 500 ms [S].
- **Accessibility:** all non-drawing UI works with a keyboard, has visible focus states, and meets WCAG AA contrast. Route status is shown by line style as well as colour.
- **Data:** a South Africa OSM extract from Geofabrik, clipped to the covered region (Gauteng, bbox `27.10,-26.97,29.15,-25.06`) [S], and refreshed manually in v1. To cover more, import a larger region and widen the coverage bbox; the database and app don't change otherwise. Stored submission geometry doesn't depend on the road table, so re-importing the roads doesn't break existing routes.

---

## 11. Design direction

- **Neobrutalism:** thick black borders, hard offset shadows, flat fills, bold type, chunky controls with large tap targets.
- **Brand palette (chrome):** at most 4 colours from the South African flag [S: black, white, green #007A4D, gold #FFB612].
- **Map data colours sit outside the brand palette [S]:** one route colour (flag blue #002395), with status shown by line style: confirmed = solid and thick, contested = dashed, new = thin and translucent. The selected route is drawn in gold, on top.
- Styling uses Tailwind CSS utilities; the brand palette is defined once as Tailwind theme tokens.
- UI visuals are generated with AI tooling. This spec controls behaviour and layout rules, not pixel-level design.

---

## 12. Stack

- **Monorepo** (pnpm workspaces) [S]:
  - `apps/web`: React + TypeScript + Vite, Tailwind CSS, MapLibre GL JS, Turf.js, TanStack Query [S]
  - `apps/api`: Express + TypeScript, REST
  - `packages/shared`: zod schemas and the types shared by web and api [S]
- **Database:** PostgreSQL with **PostGIS**, **pgRouting**, `pg_trgm`.
- **ORM:** Prisma for all non-spatial data. Geometry columns are declared as `Unsupported("geometry(...)")` with GiST indexes. **All spatial reads and writes go through raw SQL in a single `geo` module** in the API.
- **Auth:** Better Auth.
- **Local development:** Docker Compose for Postgres with PostGIS and pgRouting.
- **Testing [S]:** Vitest for unit tests, Supertest for API tests, Playwright for the drawing flow from M5.
- **Hosting:** not decided (see §14). The database host **must support PostGIS and pgRouting**.

---

## 13. Risks

- **The core mechanic** (dots → street path) was validated in M0 on 3 real routes. Remaining risk: wrong or missing one-way and turn data in OSM produces detour or no-path legs. Mitigation: the leg messages point at the exact spot; watch reports of this in real use.
- **Look-alike routes:** Routes aren't unique by endpoints (rule 3), so near-identical routes can pile up. By design, users resolve this through voting, route updates and reports. Watch it in real use; a "similar route nearby" prompt could be added later.
- **Bad route updates:** an update could try to replace a good route with a worse one. Mitigation: it only wins by vote at the end of a round (rule 7), and the version history keeps every former version. Because each round starts from zero, a quiet round with a few votes could replace a well-established route; watch this, and consider a minimum number of round votes for a change [S].
- **Route territory is contested in the taxi industry, sometimes violently.** A public map of routes is not neutral. For v1: keep users pseudonymous, store no association or operator fields, and have a documented takedown process before launch.
- **Coverage edge:** the coverage bbox is a rectangle around Gauteng, so it also takes in nearby towns such as Rustenburg and Sasolburg. Routes that leave it (for example to eMalahleni, Bela-Bela or Klerksdorp) can't be entered until coverage grows.

---

## 14. Open questions (owner to decide)

1. Hosting provider (must support PostGIS and pgRouting).
2. Licence for user-contributed route data.
3. Whether a route's metadata (fare, times) should eventually live on the Route instead of on each submission.
4. Email provider (for verification and password reset, needed before launch).

---

## 15. Milestones

Work through these in order. The order was changed on 2026-12-11 so routes can be drawn (M5) before the drawer and search (M6) need data. Each one ends in something that can be demonstrated. Don't start a milestone until the previous one meets its "done when" criteria.

**Progress.** Tick a milestone here, with its date, once it meets its "done when" criteria (typecheck, lint and tests passing included), and add an *Outcome* line under it below.

- [x] M0 — Spike: route input → path (2026-12-09)
- [x] M1 — Scaffold (2026-12-10)
- [x] M2 — Public map (2026-12-10)
- [x] M3 — Accounts (2026-12-11)
- [ ] M4 — Ranks
- [ ] M5 — Drawing + submission
- [ ] M6 — Detail drawer + search/filter
- [ ] M7 — Voting, status and route updates
- [ ] M8 — Moderation
- [ ] M9 — Design pass

**M0 — Spike: route input → path**
A throwaway page with MapLibre and pgRouting over one metro's OSM extract, comparing two inputs: brush painting (covered segments, cost-weighted path) and connect-the-dots.
*Done when:* entering a real, known taxi route with a quick but honest first attempt produces the correct street path in under about 1 s, on at least 3 test routes. The chosen input and its thresholds are written into §7.
*Outcome (2026-12-09):* met with dots on 3 real routes; dots chosen over the brush. Details in `spike/m0/FINDINGS.md`.

**M1 — Scaffold**
Monorepo, Express API, React app, Docker Compose database with PostGIS/pgRouting/pg_trgm, Prisma schema for §4, road import script, lint/typecheck/test scripts, CI.
*Done when:* one command starts everything locally, CI is green, and the road import runs from a single script.
*Outcome (2026-12-10):* met. `pnpm dev` starts the database, api and web; `pnpm roads:import` imports the Johannesburg roads in about 4 minutes, with counts matching M0; CI is green on `main`. The road tables live in a separate `roads` schema so Prisma Migrate never touches them.

**M2 — Public map**
Viewport route fetch, rendering in the Uber style (each Route's current submission), rank markers, zoom thresholds, seed data.
*Done when:* seeded routes render and refetch on pan/zoom within the latency target.
*Outcome (2026-12-10):* met. `pnpm db:seed` loads the 3 real M0 routes and 4 ranks; the map draws routes from z11 and ranks from z13, and refetches only when the view leaves the padded box it last loaded. Viewport fetch with 100 synthetic routes added (`bench:viewport`, 200 requests, z11–z15): p95 44 ms (z11: 58 ms) against the 500 ms target, so no geometry simplification is needed. Tailwind CSS was added to the stack (§11, §12).

**M3 — Accounts**
Better Auth with email + password, session handling, pseudonymous display names, auth rate limits.
*Done when:* a user can sign up, log in, and log out; protected endpoints reject anonymous requests.
*Outcome (2026-12-11):* met. Better Auth (email + password) stores users, sessions and accounts in Postgres through Prisma; `GET /api/me` is the first protected endpoint, and `requireUser` guards the ones to come. Display names are citext and unique ignoring case. Sessions store no IP address or user agent. The auth rate limits hold per IP, read from the socket address so a client can't spoof it, and the CSRF origin check is on in every environment. Email (verification, password reset) is deferred until a provider is chosen. `pnpm db:seed` adds a local dev account (`dev@seed.invalid`).

**M4 — Ranks**
Create rank, proximity prompt (rule 4).
*Done when:* rule 4 behaves as specified, and new ranks appear on the map.

**M5 — Drawing + submission**
The full flow from §7, using the values validated in M0, including incremental leg updates (§7.3.7).
*Done when:* a logged-in user can place pins (rank or roadside), add, insert, move and delete dots, see each leg, confirm, fill in details and save a new route; a no-path leg blocks confirm and a detour leg shows its warning; rules 1 and 9–14 are enforced on the server; Playwright covers the happy path and the no-path path.

**M6 — Detail drawer + search/filter**
Drawer from §6, search from §8 (places, ranks and routes), and every filter except status, which needs the votes from M7.
*Done when:* every search type and those filters work against the seed data and routes drawn in M5, on mobile and desktop.

**M7 — Voting, status and route updates**
Votes, status computation, status line styles, the status filter (§8), route updates (§7.4), review rounds, version history, and the drawer toggle between submissions.
*Done when:* rules 5–8, 15–17 and the status thresholds are enforced and covered by tests; the status filter works; a round closes on time with the right winner; Playwright covers suggesting an update.

**M8 — Moderation**
Reports, admin role, soft delete, remaining rate limits.
*Done when:* reported content can be reviewed and removed, and removed content disappears from the map and scores.

**M9 — Design pass**
Apply neobrutalism across the app, responsive polish, gesture rules from §10, accessibility check.
*Done when:* the app meets §10 and §11 on a phone and a desktop browser.
