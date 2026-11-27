# Bitácora / AIssistant — Build Log

Running record of what's built, what's next, and conventions decided *during* the
build that aren't in `SPEC.md`. Keep this next to the spec; update it each session.

**Repo:** `juanfelipefd/AIssistant` · **Live:** https://aissistant-gamma.vercel.app/

---

## Status

**Phase 0 — Scaffold: complete.**
Deployed and installable as a PWA (manifest; opens standalone). Database
pipeline wired and verified. Full schema (13 tables) migrated and verified
against the live Neon database. Single-user auth in place. Token accounting
with a hard cap, verified with a real call and a real refusal.

Before the first model call on the deployed app, Vercel needs
`ANTHROPIC_API_KEY` and `MONTHLY_BUDGET_USD` — without the budget,
`callModel()` refuses every call, by design.

**Phase 1 — Tracks, charters and relevance: complete.**
API and UI for tracks, append-only relevance, deadlines and roadmap items,
all by hand. Conversational track creation moved to Phase 3.

**Phase 2 — Memory layer: complete.** All four SPEC §7 functions in
`src/lib/memory.ts`: `saveMemory`, `searchMemory` (bilingual full-text,
blend or text-only), `saveSessionSummary`, `getTrackContext`. The memory
side of the Desk schema is migrated.

**Phase 3 — Sessions and chat: in progress.** Session 1 done: the session
lifecycle (data layer + API, no chat yet) and the rest of the Desk schema.
Nothing about the Desk schema is pending.

> **⚠ Phase 3 must read this — full-text search requires EVERY word.**
> `searchMemory` uses `websearch_to_tsquery`, which ANDs the query's words.
> A memory matches only if one stemmer (English or Spanish) matches *all*
> of them in its column. Single-word and same-language queries are fine; a
> multi-word mixed-language query (*"integrales limits"*) can miss a memory
> that plainly contains both ideas, because each column stems one of the
> words wrong. **Mitigation when the search tool is built:** instruct the
> model to issue single-concept queries, not multi-word mixed-language
> ones. Add an OR fallback only if real failures show up — not
> pre-emptively. The same applies to `getTrackContext`, whose query is the
> current roadmap item's title: a long mixed-language title can come back
> with recency only. Write titles as short concepts.

---

## Done

### Environment setup
Gentle-AI 2.7.0 with Claude Code + Pi. Engram, CodeGraph, context7, Playwright
all connected. SDD initialized; Engram is the persistence backend.

Three problems solved along the way, recorded so they don't recur:

- **Duplicate engram binaries** in PATH (`AppData\Local\engram\bin` and
  `go\bin`). Removed the Go one. Two copies can drift to different versions and
  silently use different databases.
- **Engram MCP missing from Claude Code.** Gentle-AI's installer runs
  `engram setup claude-code --mcp-only`, but the engram CLI doesn't recognise
  `--mcp-only` — it falls back to an interactive menu, finds no TTY in a hook
  context, and fails silently. You get the CLAUDE.md protocol and none of the
  tools. Fix: run `engram setup claude-code` manually. Known open bug,
  [gentle-ai#4681](https://github.com/Gentleman-Programming/gentle-ai/issues/4681).
  **If memory tools ever go quiet, check `claude mcp list` first.**
- **jq required** by the Claude Code engram plugin on Windows. Installed via
  `winget install jqlang.jq`; the editor needed a full restart to see it on PATH.
- **"multiple active runtime sessions" on save.** Running more than one Claude
  Code instance against this project (e.g. the desktop app and the VS Code
  extension) opens one Engram session each. A save without an explicit session
  ID then matches several open sessions for the same directory and fails closed
  instead of guessing. `engram doctor --project aissistant` reports it as
  `ambiguous_active_runtime_sessions`. Workaround: pass the session ID
  explicitly — the Claude Code session ID, i.e. the transcript filename under
  `~/.claude/projects/<project>/`. **Rule: ONE Claude Code instance per project
  at a time.**
- **Leftover sessions from 2026-11-13.** `3d47b2f1`, `93919c55` and `0ff7c13b`
  have zero observations and can be deleted later with
  `engram delete session <id>` — but only when no Claude Code or Pi process is
  running, since an open instance may still be bound to one of them. Leave the
  September session `4b1e4cf8` alone: it holds 7 observations and is merely
  unclosed.

### Session 1 — Deployable skeleton
`9182b7b` · Next.js App Router, TypeScript, Tailwind, `src/`. Placeholder page,
PWA manifest via `app/manifest.ts`, `.env.example`. Deployed to Vercel.
Confirmed installable — opens standalone, no address bar.

`3c91d12`, `024d888` · Project rules relocated. See conventions below.

### Session 2 — Database pipeline
`50b77ae` · Drizzle + `@neondatabase/serverless` (`neon-http` driver).
`drizzle.config.ts`, `src/db/schema.ts`, `src/db/index.ts`, first migration.
Scripts: `db:generate`, `db:migrate`, `db:studio`.

One table only — `activity_types` — deliberately. Proving the pipeline before
putting the real schema through it means any later failure is definitely the
schema, not the plumbing.

Verified against the live Neon database via `information_schema.columns`, not
assumed. **Keep requiring this: "tell me how you verified it."**

### Session 3 — The full schema
`src/db/schema.ts`, `drizzle/0001_chemical_king_bedlam.sql` · All remaining
tables from SPEC §5 (11 new tables + the `activity_types.status` column), plus
new enums, composite FKs, CHECK constraints, a partial unique index, an
append-only trigger, and a generated tsvector column. Verified against the
live Neon database via `information_schema`/`pg_catalog` queries — see the
schema-pass Engram memory for the full query/result detail.

**`where_` → `location`.** The `memories` table's SPEC-§5 `where_` field is
the DB column `location` (self-describing, no quoting needed in Drizzle
Studio). The future `lib/memory.ts` TS interface (SPEC §7) deliberately keeps
the parameter name `where` — Drizzle maps `where` (JS-side) to `location`
(DB-side) in one line when that code gets written. This is a deliberate
TS-param-to-DB-column mapping, not an inconsistency.

**`day_of_week` is ISO 8601, not JS.** `week_template_blocks.day_of_week` is
`1 = Monday ... 7 = Sunday`, deliberately overriding JavaScript's native
`Date.getDay()` (`0 = Sunday`). `week_plans.week_start` is Monday-anchored,
and two disagreeing week conventions in one schema is exactly what produces
an off-by-one bug. Any future JS code touching `day_of_week` must convert at
exactly one boundary helper function — not built yet.

**Relevance-is-mandatory is an app-layer rule, not a DB one.** SPEC §2 says
"relevance is mandatory, no track exists without one," but a database FK
can't enforce that: a `tracks` row must exist before its first
`track_relevance` row can reference it. Known limitation of the schema
alone — the track-creation flow (not built yet) needs to insert both the
track and its opening relevance row together, e.g. in one transaction.

**Forward note for `lib/memory.ts` (SPEC Phase 2, not built yet):**
`roadmap_items.topic_key` (nullable) and `memories.topic_key` (NOT NULL) are
now composite FKs to `topic_keys(track_id, key)`, not free text. Once
`save_memory()` exists it must upsert the `topic_keys` registry row *before*
inserting into `memories` or `roadmap_items` — an insert referencing a
topic_key that isn't in the registry yet will fail the FK, by design.

**Two raw-SQL hand-writes, one gotcha found live:**
- `track_relevance`'s append-only rule is a `BEFORE UPDATE OR DELETE` trigger
  that `RAISE EXCEPTION`s — Drizzle can't express triggers, so it's raw SQL
  in the migration file. `REVOKE UPDATE/DELETE` was rejected: the Neon
  connection role owns the table, and owners bypass privilege revokes.
- `memories.search_vector` (generated tsvector over `what`/`why`/`learned`,
  GIN indexed) is also hand-written raw SQL — Drizzle's generated-column
  support is awkward for this case.
- The `sessions` partial unique index (at most one `status = 'active'` row)
  **did not** need raw SQL — `uniqueIndex(...).on(...).where(sql\`...\`)` is
  fully supported by the installed drizzle-orm 0.45.3 / drizzle-kit 0.31.11.
- Gotcha: a composite FK (`memories`/`roadmap_items` → `topic_keys`) requires
  the referenced columns to carry a real `UNIQUE` **constraint** — a
  `uniqueIndex()` alone fails with Postgres error 42830 ("no unique
  constraint matching given keys"), even though a unique index and a unique
  constraint look interchangeable everywhere else. `topic_keys` uses
  `unique(...).on(track_id, key)`, not `uniqueIndex(...)`. This was caught
  live: the first migration attempt partially applied against the real
  database before failing on this FK, and had to be cleaned up (drop the
  partially-created tables/enums/column) and re-applied inside one explicit
  transaction — the `neon-http` driver doesn't wrap multi-statement
  migrations in a transaction on its own, so a mid-migration failure leaves
  partial state instead of rolling back.
- `drizzle-kit migrate` (the CLI) failed silently under Git Bash on Windows —
  its spinner/TTY handling seems to swallow the real error. Worked around by
  driving `drizzle-orm/neon-http/migrator`'s `migrate()` function
  programmatically instead of the CLI wrapper.

### Session 4 — Auth
Single-user password auth: `POST /api/auth/login` checks `APP_PASSWORD`
(timing-safe), sets an HS256 `jose` JWT in an httpOnly `session` cookie
(90 days); `POST /api/auth/logout` clears it. `src/middleware.ts` redirects
unauthenticated requests to `/login`. API routes also guard themselves with
`requireSession()` from `src/lib/auth.ts` — see `WORKING-RULES.md`.

**Matcher exclusions are segment-anchored.** The first matcher excluded public
paths by prefix (`(?!login|api/auth|...)`), so a future `/api/authorize` would
have bypassed auth entirely. Each exclusion now ends in `(?:/|$)` or `$`, and
dots are escaped. The manifest declares no `icons`; the only icon is
`favicon.ico`, already excluded. If icons are added to `manifest.ts` later,
their paths must be added to the matcher exclusions too.

**Accepted and deferred decisions:**

- **No rate limiting on `/api/auth/login` — accepted risk, not an oversight.**
  Mitigation is password length: `APP_PASSWORD` is 32 random characters, which
  puts online brute force out of reach.
- **`middleware` → `proxy` migration deferred.** Both filenames are recognised
  in Next 16.3.6 (`MIDDLEWARE_FILENAME` and `PROXY_FILENAME` in
  `next/dist/build/utils.js`). Open question: `proxy` may run on the Node.js
  runtime only, which would make the Edge-runtime reasoning behind choosing
  `jose` obsolete. Verify against the actual docs before migrating.
- **A missing `AUTH_SECRET` fails closed.** `getSecretKey()` throws, and
  `verifySessionToken` catches it and returns false, so middleware redirects to
  `/login`. **Diagnostic: an endless redirect to `/login` AND login itself
  failing means check that `AUTH_SECRET` is set.**

### Session 5 — Token accounting
`drizzle/0002_chunky_songbird.sql`, `drizzle/0003_cache_columns_drop_tokens_used.sql`
· The meter goes in before the thing it meters: there are no model calls yet,
so every call from the first one is counted.

- **`token_usage`** — one row per model call: model, input/output tokens,
  nullable `cache_creation_input_tokens`/`cache_read_input_tokens`, purpose,
  nullable `session_id`. Stores token **counts** (facts); cost is derived at
  read time, so a pricing change never corrupts history.
- **`src/lib/ai.ts`** is the single gateway and the only importer of
  `@anthropic-ai/sdk`. `callModel()` checks month-to-date spend against
  `MONTHLY_BUDGET_USD` *before* calling, then logs the call's tokens. Cost
  comes from the `RATES` constant at the top of the file — **updated by hand
  when Anthropic changes pricing.**
- **`/usage`** — server component, one number: month-to-date (UTC) spend.

**Verified with real calls, not assumed.** One `claude-opus-5-5` call through
`callModel()` wrote a `token_usage` row matching the API's reported usage
(18 input / 4 output → $0.000152); `/usage` showed it. With
`MONTHLY_BUDGET_USD=0.0001` (below that spend) the next call threw
`BudgetExceededError` and the row count stayed at 1 — no API request made.

**Spec fix:** SPEC §9 listed the service worker in both Phase 0 and Phase 6
("offline shell") — a September drafting error. Removed from Phase 0: the
manifest alone gives installed + standalone; offline belongs to Phase 6.

**Accepted and deferred decisions:**

- **Cap is `spent >= budget` — fails closed, by design.** A budget of `0` is
  a kill switch: no model call runs. An unset or invalid `MONTHLY_BUDGET_USD`
  also refuses every call. The budget is simply what Juan is willing to spend
  per month.
- **"Month" is the UTC calendar month** (`date_trunc('month', now())` in
  Postgres). The budget is a safety net, not an accounting ledger; resetting
  five hours early on the last day of the month doesn't matter. `/usage` says
  "(UTC)" so it isn't confusing.
- **Refusal fallbacks deferred — their own slice.** With server-side
  fallbacks, a declined request is re-run on another model *inside the same
  response*, and each model's part is billed at its own rates. One
  `token_usage` row per call can't represent that; the meter needs per-model
  logging (one row per model that ran) before fallbacks are enabled.
- **Cache columns added before caching exists.** Context assembly will inject
  the same charter, handoff and memories every turn — exactly the
  repeated-prefix pattern prompt caching is for. Cache tokens are reported
  outside `input_tokens`, so without the columns the meter would silently
  undercount once caching is on. `RATES` has no cache prices yet, so
  `getMonthToDateUsage()` throws if any cache tokens appear — add cache rates
  in the same change that enables caching.
- **`sessions.tokens_used` dropped.** It predated `token_usage` and duplicated
  it. Per-session tokens are `SUM(token_usage)` for that `session_id` — one
  source of truth. SPEC §5 updated.

### Phase 1 · Session 1 — Track API
`src/lib/tracks.ts`, `src/app/api/tracks/**` · No UI. `POST/GET /api/tracks`,
`GET/PATCH /api/tracks/[id]`, `POST /api/tracks/[id]/relevance`, all behind
`requireSession()`.

- Create writes the track and its first relevance row in **one
  transaction**. Verified by forcing the second insert to fail at the database
  (weight 9, bypassing zod → `CHECK` violation `23514`): the track insert
  rolled back with it.
- No delete endpoint (`DELETE` → 405). Archiving is `PATCH {"status":"archived"}`.
- PATCH writes only `tracks`; relevance keys in its body are rejected (400).
  Relevance changes only by appending a row.
- "Current relevance" = latest `effective_from <=` today (originally the
  database's UTC `current_date`; since Phase 2 the Bogotá date — see
  "Local time" in Phase 2 session 2), newest `created_at` breaking ties, then `id` — so changing
  your mind twice in one day resolves to the later judgement, and rows tied
  on both (one transaction shares one `now()`) still resolve the same way on
  every query. Same total-order rule as roadmap positions. Future-dated rows work
  as scheduled changes ("after the exam, calculus drops to 2"). Both
  covered by `src/lib/tracks.test.ts`.
- `GET /api/tracks` excludes archived tracks unless `?include_archived=true`.
- Verification rows (`__verify__*`) were removed afterwards with the
  append-only escape hatch, in one transaction; trigger confirmed re-enabled.

### Phase 1 · Session 2 — Deadlines and roadmap items
`src/lib/deadlines.ts`, `src/lib/roadmap.ts`, `src/app/api/{tracks/[id]/deadlines,deadlines/[id],tracks/[id]/roadmap,roadmap/[id]}` · API only.
Same conventions as session 1 (`requireSession()`, zod, snake_case, thin
routes).

- **Deadlines:** create, list (by `due_date`), PATCH, and **DELETE** (204).
- **Roadmap items:** create (appended at `max + 100`), list (by position,
  skipped excluded by default), PATCH. No DELETE (405) — `skipped` is the
  soft-delete.
- **`completed_at`** is set when an item moves *into* `done` and cleared when
  it moves out. A redundant `done` keeps the original completion time
  (done as one SQL `CASE` against the pre-update status).
- **`topic_key`** must already be registered for the track — rejected
  otherwise (see conventions).
- `estimated_minutes > 0` enforced by zod and by the existing `CHECK` (both
  tested).
- SPEC §9: conversational track creation moved from Phase 1 to Phase 3 — it
  shares the chat component with session chat and the Desk.
- Verified with 10 tests plus real HTTP requests; verification rows removed
  afterwards in one transaction (escape hatch for `track_relevance`).

### Phase 1 · Session 3 — First UI (read + create)
`src/app/(app)/**` · `/tracks` (list, archived hidden behind a toggle link),
`/tracks/new` (create form), `/tracks/[id]` (read-only detail). `/` redirects
to `/tracks`.

- **Server components everywhere except the form.** Pages call `src/lib`
  functions directly through `withDb()`; the only client component is
  `track-form.tsx`, which POSTs to `/api/tracks` and shows the API's
  per-field `issues` inline. Server data the form needs (the `kind` enum) is
  passed down as props, so the client never imports server code. Verified:
  zero DB-driver / `DATABASE_URL` references in `.next/static`.
- **`(app)` route group** gives signed-in pages a shared header without
  touching `/login`. URLs are unchanged.
- **Charter markdown:** `react-markdown` (server-rendered, raw HTML not
  rendered) + `@tailwindcss/typography` (`prose`, `dark:prose-invert`).
- **Display arithmetic in `src/lib/format.ts`** (pure, safe on both sides):
  `formatMinutes`, `daysUntil` (calendar days in `APP_TIME_ZONE`; UTC until Phase 2),
  weight labels. Unit-tested.
- Relevance history shows newest first, marks the current row and labels
  future-dated rows "scheduled".
- Verified in a real browser (Playwright) at 390×844, light and dark: sign-in
  → list → form (missing weight blocked by the browser; whitespace rationale
  rejected by the API and shown inline, nothing written) → valid create
  wrote both rows → detail with charter, deadlines, roadmap, history →
  archive toggle. Verification rows removed afterwards.
- **Windows gotcha:** `curl` from Git Bash doesn't send non-ASCII as UTF-8 —
  an em dash arrived as `�`. Test data only; the browser form round-trips
  UTF-8 correctly. Use the form or a script, not bash `curl`, for non-ASCII.

### Phase 1 · Session 4 — Editing (closes Phase 1)
`/tracks/[id]/edit` (name, charter, weekly target, status — archiving is
here). On the detail page: append relevance, add/edit/delete deadlines
(delete asks for confirmation), add/edit roadmap items (status, position
as a plain number, topic_key; `skipped` is the removal), "Show skipped"
toggle so a skipped item can be restored.

- **The relevance UI teaches append-only.** The button says "Add a relevance
  entry", never "edit"; the form states that it adds to the history and that
  the current entry stays exactly as it is; the submit says "Add to
  history". The edit-track page points relevance changes back to the
  detail page. Verified: after two appends from the browser, the original
  row was byte-identical in the database (`created_at` included).
- **Shared client form helpers** in `src/app/(app)/_components/form.tsx`:
  `sendJson()` (maps the API's 400 `issues` to fields), `FieldError` /
  `FormError`, `orNull()` (blank → `null` for nullable fields), styles.
- **`useRefresh()` — refresh and close in one transition.** Found in the
  browser: after "Add item" the form closed *before* `router.refresh()`
  delivered the new row, so for a moment the item looked lost. Wrapping
  `router.refresh()` and the form's close in one `startTransition` makes them
  land in the same render; the button shows "Saving…" until the new data is
  on screen. Every in-place form uses it. Matters most on a phone connection.
- Verified in a real browser at 390×844, light and dark: relevance appends
  (incl. a future-dated "scheduled" one), deadline add/edit, delete with the
  confirm dismissed (kept) and accepted (gone), roadmap add at 0/100/200/300,
  unregistered topic_key rejected inline, position 50 reorders, skipped item
  leaves the default view and returns under "Show skipped", archiving via the
  edit page removes the track from the default list and "Show archived"
  brings it back. Verification rows (`__verify__*` only) removed afterwards;
  the real tracks were untouched.

### Phase 2, session 1 — memory primitives (no UI, no model calls)

- **Migration `0004_memories_desk_nullable_bilingual_search`** (applied):
  - Memory side of the Desk pulled forward: `memories.track_id` and
    `memories.topic_key` nullable, plus
    `CHECK ((track_id IS NULL) = (topic_key IS NULL))`
    (`memories_track_and_topic_key_together`). **Desk memories carry no topic
    key** — not a shared key namespace. An unfiled idea has no thread yet; a
    global key space would need reconciling at filing time. The composite FK
    is MATCH SIMPLE (unchecked when a column is null), so the CHECK is what
    keeps an unchecked free-text key from ever existing. `topic_keys` is
    unchanged and stays track-scoped.
  - `search_vector` (`'english'` only) replaced by `search_vector_en` and
    `search_vector_es`, each with its own GIN index. Memories are Spanish
    mixed with English technical terms, often inside one memory, and no
    single config stems both: under `'english'`, *integrales* → `integral`
    but *integral* → `integr`, so they never matched. Done while the table
    was empty — recreating a generated column over a year of memories is a
    different conversation. Hand-written SQL at the end of the generated
    migration (generated columns aren't in the Drizzle schema).
- **`src/lib/memory.ts`** — the only module touching `memories` and
  `topic_keys` (now an explicit WORKING-RULES rule; `roadmap.ts` and the test
  helper go through it).
  - `saveMemory`: one transaction (a savepoint when called inside one) —
    upsert the registry row (`ON CONFLICT … SET last_used_at = now()`), then
    insert. `where` → `location`. Rejects a track without a key, or a key
    without a track, before touching the database.
  - `searchMemory`: track-scoped (`trackId: null` searches the Desk). Two
    channels — full-text (`websearch_to_tsquery` stemmed both ways, matched
    against either column, ranked by the higher `ts_rank`) and most recent.
    **Merged by alternating one from each** (text first), deduped (a memory
    in both gets `channels: ["text", "recent"]`), capped at `limit`. No
    blended score; each result carries its `channels` and raw `rank` (null
    when only recency found it).
  - `mode`: `"blend"` (default, the above) or `"text"` (full-text only, no
    recency query at all). Two call sites, two needs: `getTrackContext` at
    session open uses the blend — recency gives continuity ("where were
    we"), text gives relevance. Phase 3's mid-session search tool uses
    `"text"` — the model asked a question, so recent-but-unrelated memories
    would only waste context and dilute the answer.
  - Full-text is AND-semantics — see the ⚠ note under Status.
- **Tests** (`memory.test.ts`, 15): 25-memory corpus across two tracks plus
  two Desk memories, overlapping vocabulary, Spanish and English. Seeded
  once; the search assertions run as subtests (seeding is ~75 round trips).
  Mutation-checked: dropping the Spanish column, the transaction, or the
  track filter each fails exactly its test.

### Phase 2, session 2 — composed memory operations

- **`saveSessionSummary({ sessionId, done, stopped, next, blockers,
  actualMinutes })`** — one transaction: lock the row (`FOR UPDATE`), refuse
  unless `status = 'active'`, then write the four handoff fields,
  `actual_minutes`, `ended_at = now()` and `status = 'closed'`. Null for an
  unknown session; `SessionNotActiveError` for a closed one — handoff and
  minutes are write-once.
  - **`actualMinutes` added to the SPEC signature.** The schema makes
    `actual_minutes` write-once at close and this function *is* the close, so
    without it no session would ever count toward the weekly budget.
- **`getTrackContext({ trackId, now? })`** — the SPEC §6 session-open
  assembly, as one plain-JSON object (strings, numbers, nulls, arrays; no
  Dates — a test asserts it survives a JSON round trip unchanged). Null for
  an unknown track. Shape (`TrackContext`): `track_id`, `as_of`,
  `handoff | null`, `roadmap { in_progress, next_todo }`, `memories`,
  `budget { week_start, week_end, time_zone, target_minutes,
  actual_minutes, remaining_minutes }`.
  - **Handoff**: the newest *closed* session of the track (`ended_at`, then
    `id`). Null before the first one.
  - **Roadmap**: every `in_progress` item, then the next 3 `todo` by
    position (`CONTEXT_NEXT_TODO_COUNT`). Its own item projection, not the
    API's (that one carries Dates).
  - **Memories**: `searchMemory` in blend mode, capped at 8
    (`CONTEXT_MEMORY_LIMIT`). The query is the current item's title — first
    in-progress, else first todo; no roadmap (a habit) means an empty query,
    so recency only.
  - **Budget**: `SUM(actual_minutes)` of the track's sessions **started**
    in the ISO week (Monday 00:00 – Sunday 23:59:59) containing `now`,
    half-open interval. `remaining_minutes = target − actual`, negative when
    over. Track-only; SPEC §6's "and overall" waits for Phase 3's assembly,
    which has every track.
  - The week is in local time — see the next bullet.
- **Local time: `APP_TIME_ZONE = "America/Bogota"`** (`src/lib/format.ts`),
  the app's one definition of "today" and "this week". Monday 00:00 local
  through Sunday 23:59:59 local.
  - **Why not UTC:** the weekly budget is a behavioral signal read nightly,
    not an accounting boundary. A UTC week flips at 19:00 Sunday local, so a
    Sunday-evening session would count toward next week while the assistant
    reports you as behind — the system contradicting your own experience.
  - **The token-budget month stays UTC** (`lib/ai.ts`): it's a cost guard,
    not something anyone reads at 21:00.
  - **Bogotá has no DST**, so a day is always 24 h and the week always
    exactly 168 h. If this ever has to handle a DST zone, that assumption
    breaks — re-check every date computation before switching. (Today's
    code happens to be DST-safe: the week bounds are local midnights
    converted with `AT TIME ZONE`, and `daysUntil` subtracts calendar dates,
    not instants. Don't rely on that staying true.)
  - **Same bug found in current relevance, and fixed.** The database
    session runs in GMT, so `current_date` is the UTC date. From 19:00 to
    midnight Bogotá it was already tomorrow: a relevance scheduled for
    tomorrow went current five hours early, and the *default*
    `effective_from` (on track creation and on appending relevance) stamped
    an evening judgement with tomorrow's date. `daysUntil` had it too
    (a deadline due tomorrow showed "today" after 19:00). All three now use
    the local date: `localDate(now)` computed in the app and passed to SQL
    as a parameter. `current_date` no longer appears in `src/`. `getTrack`,
    `listTracks`, `createTrack` and `appendRelevance` take an optional
    `now` for tests.
  - Tests at the local edges: Sunday 23:59:59 / Monday 00:00 local, a
    Sunday 21:00 session (UTC already says Monday) counted in its own week,
    a relevance for tomorrow inactive at 21:00 and active at 00:00 local,
    evening defaults to today's local date. Setting the zone back to `UTC`
    fails all four.
- `memory.ts` imports `listRoadmapItems` from `roadmap.ts`, which imports
  `topicKeyExists` from `memory.ts`. A cycle, but harmless: both are only
  used at call time, never at module load.
- **Tests**: 11 new (26 in `memory.test.ts`, 43 in the suite after the
  local-time fix). Mutation-checked:
  an inclusive or exclusive week bound, oldest-first handoff, no memory
  cap, a rewritable closed session and Dates leaking into the context each
  fail exactly their test.

### Phase 3, session 1 — session lifecycle and the rest of the Desk schema (no chat, no model calls)

- **Migration `0005_sessions_kind_desk`** (applied) completes the Desk:
  - new enum `session_kind` (`'track' | 'open'`); `sessions.kind` NOT NULL.
    Hand-edited to add it with `DEFAULT 'track'` (backfill) and then drop
    the default, so every insert must state its kind. (The table was empty;
    the backfill is for correctness, not need.)
  - `sessions.track_id` nullable, with CHECK
    `sessions_kind_matches_track`: `(kind = 'track') = (track_id IS NOT
    NULL)` — the same both-or-neither discipline as memories.
  - `sessions_one_active_idx` (unique on `status` where active) replaced by
    **`sessions_one_active_per_kind_idx`**: unique on `kind` where
    `status = 'active'`. One active track session AND one active Desk chat
    at once; never two of either. This reverses SPEC §6's earlier "the rule
    applies to track sessions only": with no rule at all, abandoned Desk
    chats would pile up. SPEC updated.
- **`src/lib/sessions.ts`** — the lifecycle. memory.ts owns the handoff
  write; this module owns open/close/abandon.
  - `openSession({ trackId | null })`: kind derived from `trackId`. Throws
    `TrackNotFoundError`, `TrackArchivedError` (paused tracks open fine),
    `ActiveSessionExistsError` (carries the active session). Returns
    `{ session, auto_abandoned }`.
  - **Stale sessions (`STALE_SESSION_HOURS = 12`)**: an active session of
    the same kind that started more than 12 h ago is abandoned in the same
    transaction and reported as `auto_abandoned`. Under 12 h it's an error,
    so resuming vs abandoning is a conscious choice. The age is computed in
    SQL (`started_at < now() - 12 h`), never from the app clock.
  - Opens of one kind are serialized with `pg_advisory_xact_lock`: with no
    active row there is nothing for `FOR UPDATE` to lock, so two
    simultaneous opens (a double-click) would both pass the check and the
    loser would hit the unique index as a raw 500 instead of a 409.
  - `closeSession(id, handoff, actualMinutes)` → `saveSessionSummary`.
  - `abandonSession(id)`: `status = 'abandoned'`, `ended_at = now()`,
    `actual_minutes = 0`, no handoff. `actual_minutes` is null while a
    session is active; it becomes a number exactly when the session ends.
  - Closing or abandoning a session that already ended throws
    `SessionNotActiveError` (now carries `status`; message no longer says
    "closed" for an abandoned one). Unknown id → null.
  - `getSession(id)` (messages by `created_at, id`), `getActiveSession(kind)`,
    `listSessions({ trackId?, limit })` (by `started_at desc, id desc`).
  - `saveSessionSummary`'s result now includes `kind`.
  - Serialized `handoff` is an object only for a closed session; `null` for
    active and abandoned ones.
- **API** (all `requireSession()`, zod `strictObject`, snake_case):
  - `POST /api/sessions` `{ track_id: uuid | null }` — `track_id` is
    required, so a Desk chat is an explicit null, never a forgotten field.
    201 `{ session, auto_abandoned }`; 400 on `track_id` for an unknown or
    archived track; 409 `{ error, active_session }`.
  - `GET /api/sessions?track_id=&limit=` (default 20, max 100).
  - `GET /api/sessions/active?kind=track|open` → the session or `null`.
  - `GET /api/sessions/[id]` → detail with messages; 404.
  - `POST /api/sessions/[id]/close` `{ done, stopped, next, blockers | null,
    actual_minutes }` — the three handoff texts must be non-empty. 404; 409
    `{ error, status }` if already ended.
  - `POST /api/sessions/[id]/abandon` — no body. 404; 409.
  - Verified: all six return 401 unauthenticated against `next dev`. Not
    exercised authenticated against the live DB — it would leave real
    session rows that can't be deleted; the lib tests cover the behavior.
- ~~Test helper `setAsideActiveSessions(tx)`~~, which set real active
  sessions aside so tests could open one. Removed in the next entry: tests
  no longer run against the real database.
- **Tests**: 11 new in `sessions.test.ts` (54 in the suite): both CHECK
  directions, one-per-kind (both kinds together allowed, a second of either
  rejected — even on another track), unknown/archived/paused tracks, 11 h
  refused, 13 h auto-abandoned (and a stale Desk chat left alone by a track
  open), close twice, abandon then close, message order, active per kind,
  list order/filter/limit. Mutation-checked: threshold 10 h or 14 h, no
  kind filter, no archived check and abandon without zero minutes each fail
  their test.

### Phase 3 — tests move to the Neon `test` branch

**Tests never touch the real database.** From Phase 3 on, the real
database holds the actual bitácora — real sessions, real handoffs, and the
memory history, which is the one asset this project cannot lose. Rolled-back
transactions made that *probably* safe; a separate database makes it
structurally safe. A slip in a test (a missed rollback, a `withDb` call, a
bad cleanup) can now only damage disposable data.

- **`DATABASE_URL_TEST`** (in `.env.local`) points at a Neon branch named
  `test`. `src/lib/test-db.ts` builds its own pool on it.
- **Fails loudly, never falls back.** `test-db.ts` throws *when it loads*
  if `DATABASE_URL_TEST` is unset, or if it names the same database as
  `DATABASE_URL` (same host and database name — different credentials or
  query params don't count as a different database). Every DB test file
  imports it, so a misconfigured suite fails before its first test. A
  suite that silently falls back to production is worse than one that
  doesn't run. Verified both ways: the 5 DB test files fail with
  `REFUSING TO RUN`, and only the pure `format` tests run.
- It also sets `process.env.DATABASE_URL` to the test URL in the test
  process, so a stray `withDb()` in a test reaches the branch too.
- **Migrations**: `npm run db:migrate:test` (`scripts/migrate.ts --test`,
  same guard). **Run it after every `db:migrate`**, or the suite runs
  against a stale schema. Verified: both databases at 6 migrations, with
  the 0005 sessions changes.
- `setAsideActiveSessions` removed: the test branch has no real sessions.
- The branch was cut from the real database, so it holds copies of the
  real tracks. Tests only add `__test__` rows and roll them back; reset the
  branch from its parent in the Neon console whenever you like.

---

## Pending schema changes

Decided, not yet migrated. Migrate when the slice that needs it is built.

- None. The Desk schema was completed in Phase 3, session 1.

---

## Conventions decided during the build

Not in `SPEC.md`; discovered while building. Follow them.

| Decision | Detail | Why |
|---|---|---|
| **Primary keys** | `uuid` + `defaultRandom()` everywhere | Consistent across the FK web; no cross-environment collisions. Consequence: random UUIDs make `ORDER BY id` meaningless — order by `created_at`. |
| **Driver (app runtime)** | `drizzle-orm/neon-serverless` (WebSocket `Pool` + `ws`), via `withDb()` in `src/db/index.ts` — **reversed** from `neon-http` in Phase 1 | The app now needs real multi-statement transactions (a track and its first relevance row are written atomically), which `neon-http` can't do. Its latency advantage is irrelevant at single-user request volume. **Per-request pool:** on serverless a WebSocket can't outlive the request that opened it (Neon driver README), so `withDb(fn)` creates the `Pool`, runs `fn`, and closes it — never a module-level client. One `withDb` per request handler; long waits (a model call) happen outside it. `ws` is a runtime dependency because Node before 22 has no global `WebSocket`. |
| **Driver (migrations)** | `drizzle-orm/neon-serverless` (`Pool` + `ws`), via `scripts/migrate.ts` | Same driver as the app. `neon-http` can't run migrations inside a real transaction, so a mid-migration failure used to leave partial schema state. Drizzle's migrator wraps the batch in one transaction once the driver supports it. `npm run db:migrate` runs this script, not the `drizzle-kit migrate` CLI (which failed silently under Git Bash on Windows). |
| **snake_case everywhere on the wire** | Every API request and response body, query param, and (from Phase 3) every model tool-call schema uses snake_case. camelCase exists only inside TypeScript (Drizzle row objects), translated at one serializer per resource. | One convention across the whole system means less translation: it matches SPEC §5 and the database, **and** the Anthropic API's own fields (`max_tokens`, `stop_reason`, `input_tokens`, `tool_use`) — tool schemas the model reads and fills will be snake_case too. Don't let Phase 3 drift into camelCase. |
| **API shape** | Input validated with zod (`strictObject` — unknown keys are a 400); errors are `{ error, issues: [{ path, message }] }` | Strict schemas are what make "PATCH cannot touch relevance" enforceable, not just a convention. Helpers: `readJson()` / `validate()` in `src/lib/http.ts`. |
| **Lists exclude soft-deleted rows by default** | `GET /api/tracks` omits archived tracks (`?include_archived=true` opts in); `GET /api/tracks/[id]/roadmap` omits skipped items (`?include_skipped=true`). Same defaults in `listTracks()` / `listRoadmapItems()`. | Choose the failure mode you'd notice. If the default included them, a consumer that forgets to filter (the Phase 5 ranking above all) would let archived tracks or skipped items silently compete for time. Excluding by default makes forgetting loud: something is visibly missing. |
| **Delete vs soft-delete** | Hard `DELETE` only where nothing references the row and no memory hangs off it — currently **deadlines** only. Tracks archive (`status = 'archived'`); roadmap items skip (`status = 'skipped'`). | FKs are `RESTRICT` and history is data. A mistyped deadline should just go away; a track or roadmap item may be referenced by sessions and memories. |
| **`topic_key` registry is never written by the roadmap API** | A roadmap item's `topic_key` (nullable) must already exist in that track's `topic_keys`; otherwise 400 on `topic_key`. Checked explicitly in `src/lib/roadmap.ts`; the composite FK is the backstop. | The registry exists so keys get reused instead of invented — it should be populated deliberately. `saveMemory()` in `src/lib/memory.ts` is what upserts it; the roadmap check calls its `topicKeyExists()`. Revisit if hand-authored roadmaps (or conversational track creation in Phase 3) need to mint keys. |
| **Roadmap positions** | New item: `position = max(position) + 100` for the track (first item 0), computed inside the INSERT over all items including skipped. PATCH may set any integer — positions are **not** unique. List orders by `position, created_at, id`. | Spacing makes inserting between two items a single update. Without a unique constraint, equal positions need a tiebreak or their order is whatever Postgres returns, which can change between queries. `id` is the last key because rows written in one transaction share `now()` and so tie on `created_at` too. Tested. |
| **Tests** | `npm test` — `node:test` via `tsx`, files `src/**/*.test.ts`. DB tests run against the **Neon `test` branch** (`DATABASE_URL_TEST`), **never the real database**, inside a transaction that is **always rolled back** (`inRolledBackTransaction` in `src/lib/test-db.ts`, with insert helpers for test fixtures). `test-db.ts` refuses to load if `DATABASE_URL_TEST` is unset or names the real database. Migrate the branch with `npm run db:migrate:test` after every `db:migrate`. | No test framework dependency. The real database holds the bitácora and the memory history — the one asset this project can't lose. Rolled-back transactions never trip the `track_relevance` append-only trigger. Needs `.env.local` (`DATABASE_URL_TEST`). |
| **Unauthenticated `/api/*`** | Middleware returns JSON `401`, not a redirect | An API client should get a status code, not an HTML login page. Pages still redirect to `/login`. Routes also call `requireSession()` themselves (see WORKING-RULES). |
| **`dotenv`** | Required as a dev dependency | drizzle-kit runs outside Next.js, so it doesn't get automatic `.env.local` loading. |
| **Project rules** | Live in `docs/WORKING-RULES.md`; `CLAUDE.md` is just `@docs/WORKING-RULES.md` | `AGENTS.md` is **regenerated by `next dev`/`next build`** — anything written there is lost. Let it revert freely; ignore its diffs. |
| **Neon** | Connection string only. No Neon CLI, MCP, skills or `neon.ts` | Drizzle already owns the database layer; a second config system is a future collision. Revisit only if schema debugging gets painful. |
| **Neon region** | `us-east-1`, to match Vercel's default function region (`iad1`) | Cross-region queries add latency on every call, and context assembly makes several per session open. |
| **`memories` full-text search on a small table** | `EXPLAIN` on the search-vector query shows a sequential scan, not an index scan, until the table has enough rows for the planner's cost math to favor the GIN indexes (now `memories_search_vector_en_idx` / `_es_idx`) | Correct planner behavior, not a broken index — a 3-row table will never justify a GIN index. Verified the index is real and gets picked by forcing it with `enable_seqscan = off`. |
| **One time zone: `America/Bogota`** | "Today" and "this week" are always `APP_TIME_ZONE` dates (`localDate()` in `src/lib/format.ts`). Never use the database's `current_date` or `date_trunc` without `AT TIME ZONE`: the DB session is GMT. Exception: the token-budget month is UTC. | Budgets and relevance are read in the evening; a UTC boundary flips at 19:00 local. See Phase 2 session 2. |
| **`track_relevance` append-only escape hatch** | `ALTER TABLE track_relevance DISABLE TRIGGER track_relevance_append_only` → delete → `ENABLE TRIGGER` | The documented repair path for the append-only trigger. Exercised end-to-end during functional testing (to clean up a test row) and confirmed working. |

---

## Next up

**Phase 3 — Sessions and chat, session 2+.** The lifecycle exists
(`src/lib/sessions.ts`); next is the chat on top of it: context assembly
calls `getTrackContext`, closing goes through `closeSession`. The search
tool uses `searchMemory` in `"text"` mode — mind the ⚠ AND-semantics note
under Status.

---

## How the sessions run

Slices sized to finish inside 1–2 hours, so nothing is left half-done overnight.
Every session ends with a verified, committed state. Verification means checking
reality — query the database, run the build — never asserting success. Claude Code
builds; review happens before each commit, and before anything structural.

Scope discipline is the main defence: implement only the current slice. If
something looks missing, ask before adding it.