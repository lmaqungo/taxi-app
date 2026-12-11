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
- **Registered users:** everything above, plus create, rename and delete ranks, submit routes, suggest route updates, vote, and report content.
- **Admin [S]:** soft-delete content and handle reports.

Users are pseudonymous. Display names are public, emails never are.

---

## 3. Scope

### v1 (in scope)
- Public map with routes, search, filters, and a route detail drawer
- Email + password accounts
- Rank creation with the **Create rank** tool in the drawing toolbar (§7.5). It needs no route
- Rank editing: any registered user can rename or delete a rank from its marker (§7.6)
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
- `id`, `name`, `location` (Point), `createdById`, `createdAt`, `updatedAt`, `deletedAt`
- `name`: trimmed, inner whitespace collapsed, 3–60 characters, at least one letter, no control characters [S]. Names need not be unique.

### RankChange
A log of rank renames and deletes, because any registered user may make them (§7.6). It counts towards the daily limit (§9) and lets admins see and undo vandalism. Never shown publicly.
- `id`, `rankId`, `userId`, `kind` (`rename` or `delete`), `oldName`, `newName` (for a rename), `createdAt`

### Route
A taxi route in one direction. A Route is a container for its submissions: exactly one is **current** (the version everyone sees), others may be **pending** updates, and former current versions form its **version history**. Its endpoints are those of its current submission.
- `id`, `currentSubmissionId`, `roundStartedAt` and `roundEndsAt` (when the open review round opened and when it closes; both empty when no round is open), `createdAt`
- Display name is derived from the current submission: `"{origin} → {destination}"`. A rank endpoint uses the rank's name. A roadside endpoint uses its label (below), or by default the name of the nearest street in the road data: "Main Reef Rd roadside pickup" for an origin, "Main Reef Rd roadside drop-off" for a destination [S].

### Submission
One user's proposed version of a Route: either the submission that created it, or a route update. Votes attach to submissions.
- `id`, `routeId`, `authorId`
- `state`: `current`, `pending` (a route update in an open review round) or `history` (a former current version)
- `origin`, `destination` (Point): where the route starts and ends, snapped to the street. They are the route's first and last dots (§7.2)
- `originRankId`, `destinationRankId` (optional): set when that endpoint is a rank (its dot was placed by tapping the rank's marker, §7.2), empty for a roadside endpoint
- `originLabel`, `destinationLabel` (optional, short free text, 1–60 characters [S]): the user's name for a roadside endpoint, replacing the default street name (§7.2). Empty when that endpoint is a rank
- `originStreet`, `destinationStreet` (optional): the nearest named street at a roadside endpoint, recorded when the submission is saved. They give the default label (§4 Route) and let search find routes by street (§8), and they stay the same when the roads are re-imported. Empty when that endpoint is a rank, or when no named street is near
- `replacedAt` (set when the submission moves to history)
- `geometry` (LineString): the computed street path, ordered from origin to destination
- `dots` (MultiPoint, in order, may be empty): the dots between the first and the last, as tapped. Kept so the path can be recomputed if the road data changes [S]
- `nickname` (optional, short free text of at most 60 characters [S], e.g. "via Main Reef Rd")
- `operatingStart`, `operatingEnd` (optional local times, SAST)
- `operatingNote` (optional free text of at most 200 characters [S], e.g. "weekdays only")
- Free-text fields are trimmed, with inner whitespace collapsed and no control characters [S].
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
1. Every submission has an origin and a destination. Each one is either a **roadside point** or attached to a **rank**. Ranks are optional. The origin and destination are at least **50 m** apart [S], and if both are ranks they are different ranks. An endpoint is a rank when the route's first or last dot was placed by tapping that rank's marker (§7.2); otherwise it is roadside.
2. A Route is **one-directional**. A→B and B→A are different Routes.
3. Routes are **not unique by their endpoints**. Several Routes may share endpoints or streets. The app doesn't merge or block look-alike routes: users sort them out through voting, route updates and reports, as a crowdsourced map.
4. When a user creates a rank within **150 m** [S] of an existing rank, the UI first offers the existing rank. Creating a duplicate anyway is allowed but needs an explicit confirmation. Any registered user can rename or delete a rank (§7.6). A rank that any submission (not soft-deleted) starts or ends at can't be deleted; it can still be renamed.

**Route updates and versions**
5. A Route always has exactly **one current submission**. The map shows the current submission by default.
6. A **route update** is a new submission attached to an existing Route, in the `pending` state. It may change anything about the route, including its endpoints (for example, extending it).
7. **Review rounds:** the first pending update on a Route opens a review round that closes **14 days** later [S]. Updates submitted while a round is open join that round. **Every round starts from zero:** a submission's *round score* counts only the votes cast or changed during the round (`updatedAt ≥ roundStartedAt`), so the current submission gets no head start from its earlier votes. A user who voted on the current submission before the round votes again to have that vote count in the round. When the round closes, the submission with the highest round score, among the current submission and the pending updates, becomes current. A tie for the top, between any of them (two updates included) and including a round nobody voted in, keeps the current submission [S]. A replaced current submission moves to the version history, and the losing updates are soft-deleted, which removes them from the list.
8. The **version history** is read-only: its submissions can't be voted on and aren't shown on the map, except as a preview from the detail drawer.

**Submissions**
9. A submission's geometry starts at the snapped origin and ends at the snapped destination.
10. A submission can only be saved if the path computation succeeded (every leg has a path, §7.3). The client sends only the origin, the dots and the destination; it never supplies the final geometry. The **server computes it**.
11. Submissions are immutable after creation, except for soft-delete by the author or an admin [S], and the state changes made when a review round closes (rule 7).
12. Operating times are both optional. If both are present and `end < start`, the route runs overnight. This is valid. **Times are not clamped.**
13. `fareCents` is optional. If present: `0 < fareCents ≤ 50000` (R500 sanity cap) [S]. Setting a fare also sets `fareReportedAt`. A route update whose fare equals the current submission's keeps that submission's `fareReportedAt`, so an unchanged fare doesn't look newly reported; a new or changed fare is dated when it is saved (owner, 2026-12-11).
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
- **Hovering a route** with a mouse [S] draws it on top with a white outline (with a thin black edge, so it shows on the light base map) and a tag with its name, held a short leader line away from the route at the point nearest the pointer. Where routes overlap, all of them are outlined and the tag lists up to 3 names, then "+N more". Touch screens have no hover.
- **Tapping where several routes overlap** [S] first lists them ("Routes here"); choosing one opens its drawer. Tapping the empty map, Escape or the close button closes the drawer.
- **Clicking a route** opens a **bottom drawer** with: origin → destination, operating times (or "unknown"), fare with its reported date, status, net votes, vote buttons, a report button, and a **"Suggest a route update"** button.
  - While a review round is open, the drawer shows when it closes and lets the user **toggle between the current submission and each pending update**. The selected one is previewed on the map, with its own vote buttons.
  - The **version history** lists former current versions (date and author), each of which can be previewed on the map.
- Rank markers appear from zoom 13 [S]. Tapping a rank when no drawing tool is active opens the **rank dialog**: its name, rename and delete for registered users (§7.6), and the routes whose current submission starts or ends there; choosing one opens its drawer.
- The map can't be panned beyond the covered region (MapLibre `maxBounds`: the coverage bbox (§10) plus a **0.1°** margin [S]).

---

## 7. Route submission flow

### 7.1 Interaction
1. A registered user taps the **"+" button** in a corner of the map.
2. The **drawing toolbar** slides up from the bottom. It contains create rank (§7.5), add dots, undo, clear, cancel, and confirm (disabled at first). There are no separate origin or destination tools: the first dot is the origin and the last dot is the destination.
3. Adding dots and placing a rank require **zoom ≥ 14** [S]. At lower zoom levels those tools are disabled and a hint asks the user to zoom in.
4. Each end of the route is a rank or the roadside. To start or end at a rank, the user taps the rank's marker in add-dots mode (§7.2). An end that isn't a rank is roadside, labelled by default from the nearest street (§4); the user can tap that end to relabel it.
5. With add dots active, the user **taps the streets the taxi takes, in order**, from the origin to the destination (§7.2).
6. **Live legs:** **150 ms** [S] after each change, the dots are sent to the server, which returns the street path for every **leg** (the stretch between two consecutive dots, §7.3). Each leg is drawn as soon as its two dots exist.
   - **OK leg:** drawn in the Uber style.
   - **Detour leg:** a leg much longer than the straight line between its points (§7.3) is drawn in a warning style, with a message such as "714 m of road for 484 m straight — if the taxi doesn't go that way, tap the leg to add a dot". It is a hint, not an error: it doesn't block confirm.
   - **No-path leg:** when there is no legal way between two points (for example against a one-way street), the leg is drawn as a dashed straight line and a message says "no legal way between dots N and N+1 — move a dot or add one".
7. Once there are at least two dots and every leg has a path, **confirm becomes enabled**. A no-path leg keeps it disabled.
8. When the user confirms, the **details form** appears: nickname, operating times, operating note, fare. All fields are optional.
9. The user saves. The server recomputes the path from the submitted points (rule 10). The app creates a new Route with this submission as its current submission. To change an existing route, the user suggests a route update instead (§7.4).

### 7.2 Dots
- **Tap a street** to add a dot at the end of the route.
- **Tap a rank marker** to add a dot at that rank. As the first or last dot, it makes that end of the route the rank (rule 1); in between, it is an ordinary dot.
- **Tap a leg** to insert a dot into that leg, between its two points. This is how a wrong leg is fixed: the new dot pulls it onto the right street.
- **Drag a dot** to move it. **Tap a dot** to delete it.
- The first and last dots are drawn as **A** (origin) and **B** (destination). **Tapping a roadside end** offers to relabel it or delete it.
- **Undo** reverts the last dot change (add, insert, move, delete or relabel). **Clear** removes the dots, their labels and the computed route.
- Dots are numbered on the map, in route order, so messages can name a leg ("dots 13 → 14").
- Dots can be placed anywhere; the server snaps them to the street (§7.3). At most **300 dots** per route, the first and last included [S].
- Typical use (M0): a dot every 250–500 m, stretching to 1.5–2.5 km on long straight roads.

### 7.3 Path computation (server, PostGIS + pgRouting)
1. **Snapping:** every dot, including a dot at a rank, snaps to the nearest routable street: the 8 nearest streets by index, then the closest by metric distance. The point lands **on the street at the tap position**, not at the nearest junction, so the path starts and ends exactly at the first and last dots. A dot that snaps to the same spot as the previous dot is ignored.
2. **Legs:** the path runs through the snapped points in order (`pgr_withPointsVia`, directed, respecting one-way streets), as the shortest path for each leg. Each leg's search is limited to the box around its two points grown by **300 m** [S].
3. **Leg status:** a leg is **ok**, **detour** when its road length is more than **1.4×** the straight-line distance between its points **and** more than **100 m** longer [S], or **no path** when no legal way exists.
4. **Acceptance:** the route is valid only if every leg has a path. The full path is the legs joined in order.
5. **Routable roads:** car-accessible OSM highway types, including `service`. Exclude footways, paths, cycleways and steps.
6. **Bounds:** reject a route longer than **150 km** [S]. Target **p95 < 1 s** for a route of 30 km or less.
7. **Incremental updates [S]:** while the user edits, only the legs next to a changed dot are recomputed, so each change costs about the same however long the route is. The save request always recomputes the whole route.
8. **Coverage:** the server rejects any dot or rank outside the covered region (§10) with "This area isn't covered yet."

These values were **validated in the M0 spike** on 3 real routes (2026-12-09, `spike/m0/FINDINGS.md`): all 3 were correct as first entered, with server p95 140–286 ms for 4–12 km.

### 7.4 Route updates
1. A registered user selects a route and taps **"Suggest a route update"** in the detail drawer.
2. The drawing toolbar opens as in §7.1. The current route is cleared from the drawing view, so the user can define the new version from scratch: add dots (starting or ending at a rank by tapping its marker) and confirm. The drawing starts empty [S].
3. The details form is pre-filled from the current submission and can be changed [S]. An unchanged fare keeps its reported date (rule 13).
4. Saving creates a **pending update** attached to the original Route (rule 6). It opens a review round, or joins the round that is already open (rule 7).
5. During the round, users toggle between the current submission and the pending updates in the drawer and vote for the most accurate one.
6. When the round closes, the winner becomes the route's current submission and the default everyone sees. The replaced version goes into the version history, and the losing updates are removed (rule 7).
7. Rounds close at their `roundEndsAt` time. A periodic job closes due rounds every minute [S], and a due round is also closed when its route is read (the map's viewport fetch and the detail drawer), so a late job never shows a stale result [S].

### 7.5 Creating a rank
A rank is a contribution of its own: a user can add one without drawing a route.
1. In the drawing toolbar (§7.1), the user selects **Create rank** and taps the map where taxis load (zoom ≥ 14).
2. If ranks exist within **150 m** (rule 4), they are listed first, with their distances. Choosing one ends the flow without creating anything. Creating a new rank anyway needs an explicit confirmation.
3. The user names the rank (§4) and saves. The rank appears on the map at once. Cancelling the toolbar afterwards keeps the rank.
4. The server checks the name, the coverage (§7.3.8), the daily limit (§9) and rule 4 again.

### 7.6 Editing a rank
1. With no drawing tool active (on the map, or with the toolbar open and nothing selected), the user taps a rank marker. The rank dialog opens (§6). With Create rank active, a tap places a new rank instead; in add-dots mode it adds a dot at the rank (§7.2).
2. A signed-out user sees the name only. A registered user can **rename** the rank (same name rules, §4) or **delete** it after confirming. Deleting is a soft delete: the rank leaves the map.
3. A rank that any submission starts or ends at can't be deleted (rule 4): the dialog says how many routes use it.
4. Every rename and delete is logged as a RankChange (§4) and counts towards the daily limit (§9).

---

## 8. Search and filter

**Search** (a single box) covers:
- **Places:** geocoding through MapTiler [S] (not the public Nominatim service, whose usage policy rules out autocomplete). Selecting a place zooms the map to it.
- **Ranks** by name: Postgres trigram search (`pg_trgm`) [S]. Selecting a rank zooms to it and filters to routes touching it.
- **Routes** by origin/destination name (rank name, roadside label or roadside street name) or nickname. Selecting a route frames it and opens its drawer.
- Search starts at **2 characters**, **250 ms** after typing stops, and shows at most **5** places, **5** ranks and **5** routes [S]. Every word of the query must appear in the name, or the name must be similar to the query (trigram word similarity, for typos).

**Filters** (all optional, combinable). They apply in the browser to the routes already loaded for the map, so changing one is instant:
- Destination rank
- **Operating now** (based on the operating times, in SAST). It needs both times; start equal to end means all day [S]. Routes with unknown hours are included, and a line under the search box counts how many are running and how many have unknown hours
- Maximum fare. Routes without a reported fare are left out [S]
- Status: confirmed / contested / new
- **Hide new routes**, which hides routes with low votes: a quick toggle under the search box. It is the same setting as unticking "new" in the status filter, so the two always agree (owner, 2026-12-11)
- Updated in the last 30 / 90 days. "Updated" is when the current version became current: when it was created, or when it won a review round [S]

**Default:** every Route's current submission, all statuses, no filters.

---

## 9. Accounts, abuse and moderation

- **Better Auth**, with only email + password enabled in v1. Social providers are added later through configuration.
- Email verification is required before launch. It may be skipped in local development [S]. Email verification and password reset are built before launch, once an email provider is chosen (§14); v1 development runs without them.
- **Display names** are public pseudonyms: 3–30 characters (letters, digits, spaces, `.` `_` `-`), no `@`, unique ignoring case [S]. The email is private and never shown to other users.
- **Rate limits [S]:** 10 submissions (new routes and route updates together) per user per day, 200 votes per user per day, 20 ranks per user per day, 5 rank changes (renames and deletes together) per user per day, and per IP on auth endpoints: 5 sign-in and 5 sign-up attempts per minute, 60 other auth requests per minute.
- Any registered user can report a rank or submission. Admins review reports and soft-delete content, and use the RankChange log to undo rank vandalism.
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
- **Map data colours sit outside the brand palette [S]:** one route colour (flag blue #002395), with status shown by line style: confirmed = solid and thick, contested = dashed, new = thin and translucent. The selected route is drawn in gold on a black casing, on top, and the other routes dim. A hovered route gets a white outline with a thin black edge [S]. While drawing, a detour leg is orange (#F28C28) and a no-path leg is a dashed red (#D62828) straight line.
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
5. Map and geocoding provider plan. MapTiler's Free plan (checked 2026-12-11) covers development: 5,000 map loads and 1,000 search sessions a month, after which the service pauses until the next month (the base map goes blank), and it is described as for non-commercial use with the MapTiler logo shown. At 1,000 monthly users (§10) map loads alone could pass 5,000. The cheapest paid plan (Flex, $30/month) has 25,000 map loads and 3,000 search sessions, with a spending limit for extra use. Decide before launch.

---

## 15. Milestones

Work through these in order. The order was changed on 2026-12-11 so routes can be drawn (M5) before the drawer and search (M6) need data. Each one ends in something that can be demonstrated. Don't start a milestone until the previous one meets its "done when" criteria.

**Progress.** Tick a milestone here, with its date, once it meets its "done when" criteria (typecheck, lint and tests passing included), and add an *Outcome* line under it below.

- [x] M0 — Spike: route input → path (2026-12-09)
- [x] M1 — Scaffold (2026-12-10)
- [x] M2 — Public map (2026-12-10)
- [x] M3 — Accounts (2026-12-11)
- [x] M4 — Ranks (2026-12-11)
- [x] M5 — Drawing + submission (2026-12-11)
- [x] M6 — Detail drawer + search/filter (2026-12-11)
- [x] M7 — Voting, status and route updates (2026-12-11)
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
The Create rank tool (§7.5) and its proximity prompt (rule 4), and renaming and deleting ranks from their markers (§7.6). The "+" button and the drawing toolbar ship here with Create rank only; M5 adds add dots, undo, legs, confirm and save.
*Done when:* rule 4 behaves as specified, and new ranks appear on the map.
*Outcome (2026-12-11):* met. Signed-in users tap "+" to open the drawing toolbar, which has the Create rank tool (from z14) and Cancel; M5 adds the drawing tools. A tap places the new rank. If ranks exist within 150 m they are offered first ("That's the one" shows that rank and creates nothing), and a duplicate needs a ticked confirmation; the server enforces this too (`POST /api/ranks` returns 409 with the nearby ranks unless `confirmDuplicate` is set). `GET /api/ranks/nearby` measures distances in metres. Ranks outside the coverage bbox are refused, and the limit of 20 ranks per user per day applies from M4. The api's own write endpoints now refuse requests from other origins (CSRF). The new rank appears on the map straight away. Tapping a rank marker with no tool active opens the rank dialog, where any registered user can rename the rank or delete it (a soft delete, refused while a route uses the rank); every change is logged in `rank_change` and limited to 5 per user per day. A first build created ranks from route origin/destination pins; the owner replaced it on 2026-12-11 with the separate Create rank tool (§7.5) and endpoints taken from the first and last dots (§7.1, §7.2).

**M5 — Drawing + submission**
The full flow from §7, using the values validated in M0, including incremental leg updates (§7.3.7), and the endpoint labels (a migration).
*Done when:* a logged-in user can add, insert, move and delete dots, start or end a route at a rank by tapping its marker or at the roadside, relabel a roadside end, see each leg, confirm, fill in details and save a new route; a no-path leg blocks confirm and a detour leg shows its warning; rules 1 and 9–14 are enforced on the server; Playwright covers the happy path and the no-path path.
*Outcome (2026-12-11):* met. The toolbar has Create rank, Add dots, Undo, Clear, Cancel and Confirm. Taps go to a dot (delete it; an end opens its dialog to relabel or delete), a rank marker (a dot at the rank), a leg (insert a dot) or the map (add a dot), and dots can be dragged. Each end defaults to "{nearest named street} roadside pickup/drop-off". `POST /api/legs` returns the legs of the runs the client is missing: the client caches legs by their two points, so one dot change costs one run of at most three points, about 30 ms whatever the route length. If the client goes away, the query is cancelled in the database too. Queue and compute time are reported apart in a `Server-Timing` header. `POST /api/routes` recomputes the whole route and refuses no-path legs, routes over 150 km and uncovered dots. It takes rank-dot positions from the ranks themselves and enforces the limit of 10 submissions per user per day. The `endpoint_labels` migration adds the labels and CHECKs for rule 1 (ends at least 50 m apart) and the label rules. `bench:path` replays the M0 routes r1–r3: match 1.00 / 1.00 each, whole-route p95 103–160 ms. Playwright runs both flows on CI over a blank map style (no MapTiler key).

**M6 — Detail drawer + search/filter**
Drawer from §6, search from §8 (places, ranks and routes), and every filter except status and hide new routes, which need the votes from M7 (moved there on 2026-12-11).
*Done when:* every search type and those filters work against the seed data and routes drawn in M5, on mobile and desktop.
*Outcome (2026-12-11):* met. Clicking or tapping a route opens a bottom drawer (full width on phones, centred on desktop) with its name, nickname, hours, fare and when it was updated; the route turns gold on a black casing and the others dim. Where routes overlap, a "Routes here" list comes first. With a mouse, hovering a route outlines it in white and shows its name in a tag beside it. The search box finds places (MapTiler geocoding, called from the browser), ranks and routes (trigram matching in `GET /api/search`); a rank sets a "Routes at …" filter and a route opens its drawer. `GET /api/routes/:routeId` serves the drawer, and the rank dialog lists the routes that start or end there. The filters run in the browser over the routes already loaded. The `submission_streets` migration stores the nearest named street at each roadside end when a route is saved, and `pnpm db:seed` fills it for older routes. Viewport fetch with the larger properties: p95 55 ms. Playwright covers the drawer, hover, all three searches and the filters on a desktop and a phone viewport, with geocoding stubbed.

**M7 — Voting, status and route updates**
Votes, status computation, status line styles, the status filter and hide new routes (§8), route updates (§7.4), review rounds, version history, and the drawer toggle between submissions.
*Done when:* rules 5–8, 15–17 and the status thresholds are enforced and covered by tests; the status filter and hide new routes work; a round closes on time with the right winner; Playwright covers suggesting an update.
*Outcome (2026-12-11):* met. Signed-in users vote up or down on the current version and on pending updates (`PUT`/`DELETE /api/submissions/:id/vote`); pressing a vote again withdraws it. Votes on your own version (403), on former versions (409) and on deleted ones (404) are refused, and the limit of 200 votes per user per day applies from M7. Status is computed from the votes with pure functions in `@taxi/shared` (`routeStatus`, `roundWinner`), served with every route on the map, and drawn by line style: confirmed solid and thick, contested dashed, new thin and translucent. The filter panel has a status filter, and "Hide new routes" under the search box drives its "new" box. "Suggest a route update" in the drawer opens the toolbar with an empty drawing and the details pre-filled; saving (`POST /api/routes/:id/updates`) adds a pending update and opens a 14-day review round, or joins the open one. The drawer shows when the review ends and toggles between the current version and each update, previewing the chosen one on the map with its own votes; the version history lists former versions (date and author) to preview, read-only. Rounds close with an injected clock in the tests: the update with the highest round score wins, a tie keeps the current version, the replaced version moves to the history and losing updates are soft-deleted. A job in the api closes due rounds every minute, and the viewport and drawer reads close a due round first. The `vote_daily` migration indexes votes for the daily limit. Viewport fetch with the scores: p95 72 ms. Playwright covers suggesting an update, the toggle, a second user's vote and hide new routes.

**M8 — Moderation**
Reports, admin role, soft delete, remaining rate limits.
*Done when:* reported content can be reviewed and removed, and removed content disappears from the map and scores.

**M9 — Design pass**
Apply neobrutalism across the app, responsive polish, gesture rules from §10, accessibility check.
*Done when:* the app meets §10 and §11 on a phone and a desktop browser.
