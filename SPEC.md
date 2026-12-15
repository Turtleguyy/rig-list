# Rig List: build spec

Read BRIEF.md first: that's the _why_, and this file is the _what_. `reference/` (gitignored) holds the old tracker (`index.html`) and its `HANDOFF.md`. Use them for behavior and look, but this spec wins where they differ. Build in the slices at the bottom, one session per slice, and stop at the end of each slice so I can review and commit.

## Stack

- Next.js (App Router, latest), React, TypeScript (strict), Tailwind
- Supabase: Auth (email magic link), Postgres, Row Level Security, Realtime. Use `@supabase/ssr` for the server and client helpers.
- Claude API (`@anthropic-ai/sdk`) on the server only, with the API's web search tool for research. `ANTHROPIC_API_KEY` must never reach the browser.
- Deployed on Vercel. Schema changes go in SQL migrations under `supabase/migrations/`. Never edit the database by hand.
- Email: Supabase Auth sends through **Resend custom SMTP** on `nicoll.co` (host `smtp.resend.com`, port 465, user `resend`, password = Resend API key). Supabase's built-in sender is rate-limited to a few emails an hour and isn't usable even for two people. If the Resend domain isn't verified by the end of slice 2, ship email + password sign-in for now and switch to magic links once DNS verifies.
- Keep it simple: no state library, no ORM, no UI kit unless a slice truly needs one.

## Public repo (non-negotiable)

The GitHub repo is **public**. Nothing private ever goes in it:

- `.gitignore` covers `import/`, `reference/` and `.env*` (except `.env.example`). `.vercelignore` covers the same, so CLI deploys don't upload them either.
- No keys anywhere in tracked files. `.env.example` lists the names only.
- No family data in code, tests, migrations or seed files: names, criteria text, list context, notes and rig data from the old tracker live only in the database and in `import/`. The import script (slice 3b) reads its seed criteria and context from a gitignored file under `import/`, not from constants in the script.
- Before every commit, check the staged file list for any of the above.

## Environment variables

See `.env.example`. `NEXT_PUBLIC_*` values reach the browser; everything else is server-only and must be read only from files that import `server-only`.

- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: Supabase project URL and publishable (anon) key.
- `SUPABASE_SECRET_KEY`: service-role key, for the import script and server jobs that run without a user session. Never in the browser.
- `ANTHROPIC_API_KEY`: Claude API. Never in the browser.
- `ALLOWED_SIGNUP_EMAILS` (comma-separated), `OPEN_SIGNUP` (`true` to drop the gate).
- `RESEARCH_DAILY_LIMIT_PER_LIST` (default 40).
- The Resend API key lives only in the Supabase dashboard's SMTP settings, not in the app.

## Mobile is the product (non-negotiable)

Phones are the target and the default. Desktop is a nice-to-have that must not break the phone layout. Design every screen at **375px wide first**, then let it widen.

- **Test on real phones:** iOS Safari first, plus a quick Android Chrome check. Device emulation in a desktop browser is not a substitute before calling a slice done.
- **Tap targets ≥ 44×44 px**, with enough spacing that a thumb doesn't hit the neighbor. Primary actions sit within thumb reach (quick-add "+" bottom-right, sheets slide up from the bottom).
- **Nothing depends on hover.** Anything the old tracker put in a tooltip becomes tappable.
- **Inputs:** font-size ≥ 16px (stops iOS from zooming on focus), the right keyboards (`inputmode="decimal"` for APR and price, `type="url"` for links), and no layout jump when the keyboard opens.
- **Safe areas:** respect the notch and home indicator (`viewport-fit=cover` + `env(safe-area-inset-*)`), especially for the sticky "+" button and bottom sheets.
- **No horizontal scrolling, ever.** Long URLs and spec values wrap. Tables become stacked rows.
- **Fast on a bad connection:** test the main flows with network throttling ("Slow 3G" / "Fast 4G"). Skeletons show while data loads, and nothing blocks on the network that doesn't have to.
- **Add to Home Screen:** a web app manifest and icons, so it opens full-screen like an app on the lot.
- **Works with no signal (slice 5b):** a small service worker caches the app shell so the app opens offline. It also caches the last-loaded list data (rigs, groups, criteria, details, notes, measurements, and the user's loan prefs) and renders it **read-only** with an "Offline — showing saved copy" banner. Edits and Quick add are disabled while offline, except the Measure sheet, whose drafts queue locally as described in screen 7. When the connection returns, the banner goes away and the list refreshes.
- Respect `prefers-reduced-motion`. Light and dark mode both follow the system.
- **Desktop (nice-to-have):** a centered column with a max width, or two card columns on wide screens. Nothing more.

## Data model

All tables have `id uuid default gen_random_uuid()` and `created_at`, unless noted.

- `profiles`: `id` = `auth.users.id`, `display_name`. Created by a trigger on sign-up.
- `lists`: `name`, `created_by`, `default_loan jsonb` (`{down: 30000, apr: 8.5, termYears: 10, payoffYears: 5}`), `context text` (free text about who's shopping and how they'll live, e.g. "Family of 3 living full-time; both parents work from the rig." The AI reads it for every rig.)
- `list_criteria`: `list_id`, `name` (short, e.g. "Kid's room"), `description` (what counts, e.g. "A real bedroom with a door, not a loft or curtained bunk"), `kind` (`'must' | 'nice'`), `position`. **Shared and editable by every member**, like groups. Nothing about our family is hard-coded anywhere; it all lives here and in `lists.context`.
- `list_members`: `list_id`, `user_id`, `role` (`'owner' | 'editor'`; keep the column, only these two roles for now). PK `(list_id, user_id)`.
- `list_invites`: `list_id`, `token` (unique, random), `role` (default `'editor'`), `created_by`, `expires_at`, `revoked_at`
- `groups`: `list_id`, `name`, `position int`. Shared by the whole list.
- `rigs`: `list_id`, `name_raw` (exactly what the user typed), `year`, `make`, `model`, `type`, `price numeric` (null = "Ask"), `location`, `seller`, `listing_urls text[]`, `tour_urls text[]` (links we sent, shown as pink "Watch tour" / "Tour 2"), `found_tour_urls text[]` (links the AI found, shown as lime "Found tour"), `length_ft`, `dry_weight_lb`, `gvwr_lb`, `pin_weight_lb`, `sleeps`, `truck_class` (`'half' | '3/4' | '1-ton' | '1-ton dually'`), `photo_path` (Supabase Storage path), `photo_source_url`, `master`, `verdict` (one or two hand-curated sentences, shown under the title; the first sentence shows and the rest folds under "more"), `tone` (`'win' | 'maybe' | 'no'`, the colored dot next to the verdict), `status` (`New | Contacted | Seen | Favorite | Pass | Sold`), `research_status` (`pending | running | done | failed`), `research_error`, `researched_at`, `created_by`, `updated_at`
- `rig_field_meta`: `rig_id`, `field` (a rigs column name), `origin` (`'ai' | 'user'`), `source_url`, `verified bool`, `verified_by`. PK `(rig_id, field)`. Tracks where each card-face value came from.
- `rig_details`: `rig_id`, `section` (e.g. "Truck & payload", "A/C", "Full specs", "For sale"), `label`, `value`, `source_url`, `origin`, `verified`, `position`. The info dump, kept structured.
- `rig_criteria`: `rig_id`, `criterion_id`, `result` (`'yes' | 'partial' | 'no' | 'unknown'`), `note` (short, e.g. "Rear bunk room w/ door, ~6'5" × 8'"), `source_url`, `origin`, `verified`. PK `(rig_id, criterion_id)`, cascading when a criterion is deleted.
- `rig_measurements`: `rig_id`, `area` (e.g. "Bunk room", "Loft", "Dinette", "Hallway (slides in)"), `dimension` (`'width' | 'length' | 'height' | 'depth' | 'headroom' | 'other'`), `value_in numeric` (always stored in inches), `note`, `source` (`'tape' | 'spec'`), `origin` (`'ai' | 'user'`), `verified bool`, `taken_by`, `taken_at`. Tape rows are always `origin = 'user'`, `verified = true`. Spec rows follow the same rules as other AI values.
- `measurement_drafts`: `rig_id`, `author_id`, `raw_text`, `status` (`'pending' | 'parsed' | 'saved' | 'failed'`), `parsed jsonb`, `created_at`. The raw dictation is saved first, so nothing is ever lost to bad signal.
- `rig_groups`: `rig_id`, `group_id`, `list_id`. PK `(rig_id, group_id)` **plus `unique (rig_id)`**, so one group per rig for now. Dropping that unique constraint allows multiple groups later. **Same-list guarantee:** add `unique (id, list_id)` to `rigs` and `groups`, and make `rig_groups` reference `(rig_id, list_id)` → `rigs(id, list_id)` and `(group_id, list_id)` → `groups(id, list_id)`, so a rig can never be filed under another list's group.
- `rig_notes`: `rig_id`, `author_id`, `body`, `updated_at`. **One note per person per rig:** `unique (rig_id, author_id)`. Imported notes have a null `author_id`, which the unique constraint allows.
- `user_list_prefs`: `user_id`, `list_id`, `down`, `apr`, `term_years`, `payoff_years` (0 = none). PK `(user_id, list_id)`. Seeded from `lists.default_loan`, with a "reset to list defaults" button.

### Access (RLS on every table)

- Helper SQL functions: `is_list_member(list_id)` and `is_list_owner(list_id)`, `security definer`, `stable`, using `auth.uid()`.
- Members can select and insert/update/delete rigs, groups, criteria, rig criteria results, details, notes and field meta in their lists. Notes are editable only by their author.
- Only owners manage invites and members.
- `user_list_prefs` is visible only to its own user.
- Invites are accepted through an RPC, `accept_invite(token)` (`security definer`). It checks the token isn't expired or revoked, then inserts the membership. Invite rows are never selectable by non-owners.
- **Required test:** a script that signs in as two users and proves user B cannot read or write user A's list until B accepts an invite, and can afterwards.

## Screens

1. **Sign in**: email, magic link. Then: if the user has no list, create "Our rigs" and make them owner. If they arrived via `/invite/[token]`, accept the invite after sign-in and land on that list.
   - **Sign-up gate (for now):** a new account can only be created through an invite link, or with an email listed in the `ALLOWED_SIGNUP_EMAILS` env var. Anyone else sees "Rig List is invite-only for now." Everything else is already multi-tenant, so opening it up later means flipping `OPEN_SIGNUP=true`, not a rewrite.
   - **Enforced on the server, not just in the form:** a magic-link request creates the account by default, so hiding the form isn't enough. Use Supabase's **"before user created" auth hook** (a Postgres function), which rejects the sign-up unless one of these holds: the email is on the allow-list, the open-signup flag is on, or the sign-up metadata carries an `invite_token` that is valid (exists, not expired, not revoked). The sign-in page on `/invite/[token]` passes the token in `options.data.invite_token`. The allow-list and the open-signup flag reach the hook through a small server-only config table (or Vault), set from the env vars at deploy time, since Postgres can't read Vercel env vars. Existing users signing in are never blocked.
   - **Tests (slice 2):** an invitee whose email isn't on the allow-list can sign up through a valid invite. An expired or revoked token is refused, and so is a random email with no token.
2. **List**: a single view, with no tabs and no filter pills.
   - **Summary header** at the top, as a compact stat row: total rigs, active (not Pass/Sold), lowest active price, count per group, favorites. It updates live.
   - **Loan controls** sit directly under the header (see 6), because they change every card.
   - Then every group in `position` order, then "Everything else", then a collapsed **"Passed & sold"** section at the bottom. That section replaces the status filter, so nothing disappears and nothing clutters the list.
   - Each section is collapsible and remembers whether it's open (localStorage is fine).
   - **Quick search** under the band: filters the list as you type, across every section (Passed & sold too), and says how many match ("3 of 130 rigs"). It matches what you'd know a rig by: name, year/make/model, type, location, seller, status, group, verdict, highlights and notes. Every word must match, in any order; case, accents and punctuation don't matter, and part of a word counts ("414" finds "414LJMJ"). While searching, sections with a match are open and the rest hide; clearing (× or Escape) puts the sections back as they were. The compact bar has a search button, and "/" goes to search on a keyboard.
   - Fixed sort: cheapest first within each section, with Favorites at the top of their section and rigs with no price last. No sort control.
3. **Rig card** (dense, phone-first, one column on phones):
   - **Banner photo** at the top of the card when `photo_path` is set (~180px tall, cropped to fill, lazy-loaded, with a skeleton while it loads). Tapping it opens `photo_source_url`. If the image fails to load, the banner disappears without leaving a gap. AI-found photos carry the same small "unverified" tag, plus a "Wrong photo · remove" action.
   - Title links to `https://www.tiktok.com/discover/<make-model-slug>` (lowercase, non-alphanumerics → `-`, strip anything in parentheses).
   - Price block: asking price, monthly payment, total interest, and the early-payoff line, followed by an assumptions line ("$30k down · 8.5% · 10 yr").
   - **Criteria row** (on the card face, right under the verdict): one compact line per list criterion, in `position` order, with a colored mark (✔ yes / ~ partial / ✖ no / ? unknown), the criterion's name and its short note. A `must` marked ✖ is visually loud. That's the "can it do both?" answer at a glance. Same unverified/confirm behavior as other AI values.
   - Spec grid: length, dry weight, loaded est. (dry + 1,500 lb), sleeps, master, truck.
   - Collapsible sections from `rig_details`, grouped by `section`. The summary row shows the first value so you often don't need to open it.
   - AI-sourced values get a subtle "unverified" marker (dotted underline + a small tag). Tap one to see its source link, then **Confirm** or **Edit**. Editing sets `origin = 'user'`.
   - Controls: status select, group select ("No group" + groups), Listing ↗, the tour buttons (pink for ours, lime for AI-found; one button per URL).
   - **📏 Measure** button with the other controls (see screen 7).
   - A collapsible **Measurements** section. Its summary row previews the 2–3 most useful values and a count ("Measured: bunk room 6′5″ × 8′, desk 72″ · 7 total"). When a tape value and a spec value exist for the same area and dimension, show both ("77″ tape · 80″ spec"). No other measurement UI on the card face.
   - **Deleting is deliberate, never accidental.** (The old tracker lost 5 rigs to one tap.) Pass/Sold moves a rig to the "Passed & sold" section, which is the normal way to drop one. Any member may delete a rig (RLS allows it), but only from a tucked-away control (not on the card face) behind a confirm dialog that names the rig, so a stray tap can never remove one.
   - Notes: each member's note with their name. Your own note autosaves on blur.
   - While `research_status` is `pending` or `running`: show a skeleton with "Researching…". On `failed`: show the error and a Retry button.
   - **Stale jobs:** a job still `running` more than 6 minutes after it started is treated as failed ("Research timed out"), and the card shows Retry. Enforce this on the server, not only in the UI: the research route marks such rows `failed` before starting a new run, and the list query treats them as failed when it reads them. Store `research_started_at` on `rigs` for this.
   - **No** stars, **no** price badges.
4. **Quick add**: a sticky "+" button opens a sheet with a full rig name (required), an optional tour link and an optional price. Save inserts the row immediately with `research_status = 'pending'`, closes the sheet and kicks off research. The card appears right away.
   - **Duplicate check first:** if the name matches an existing rig (same year/make/model, case-insensitive), or the tour link is already on one, don't create a new rig. Open the existing card instead and add the new tour link to it, if it's new. If the link is already there, say so.
5. **List settings**: rename the list, add/rename/reorder/delete groups (up/down buttons are fine, no drag needed), edit **"What matters to us"** (the `context` text plus criteria: add/edit/reorder/delete, must vs. nice). Owners also create and revoke invite links (with a copy button).
   - A new list with no criteria shows a friendly prompt on the list page ("Tell the AI what matters to you: who's living in it, must-haves, deal-breakers") that links to this screen.
6. **Loan controls**: down (dropdown: $0, $10k–$40k in $5k steps, $50k, $60k, $75k, $100k), APR (number), term (3, 5, 7, 10, 12, 15, 20 yr), pay off in (none, or any year shorter than the term). Saved to `user_list_prefs`.

7. **Measure sheet** (bottom sheet, built for one hand inside a rig):
   - One large textarea, autofocused, that works with keyboard dictation: "bunk room 77 by 96, loft headroom 34, dinette 72 wide." **Save** writes a `measurement_drafts` row immediately (queued locally if offline), then calls `POST /api/measure/parse`.
   - The parse route uses `claude-haiku-5-5`, no web search, and returns rows matching a zod schema (`area`, `dimension`, `value_in`, `note`). It understands 77, 77″, 6′5″, "6 5", "six five" and "by" (two rows: width × length). Show the rows as an editable confirm list with feet/inches display. **Confirm** writes `rig_measurements`. If parsing fails or you're offline, the draft waits and the card shows "N measurements to review."
   - Manual fallback in the same sheet: quick-pick areas (Main bedroom, Second bedroom / bunk room, Loft headroom, Ceiling, Dinette/desk, Closet, Shower, Hallway with slides in, Fridge opening, + Custom) with a number field (`inputmode="decimal"`) that accepts feet + inches.
   - Units are imperial only for now. `lib/units.ts` holds parse and format helpers, unit-tested (77 → 6′5″, "6'5\"" → 77, "6 5" → 77, "72.5" → 6′0.5″).

## Loan math (`lib/loan.ts`, pure functions, unit-tested)

- principal = price − down. If ≤ 0: "pay cash, no loan".
- monthly = P·r / (1 − (1+r)^−n), where r = APR/12/100 and n = years × 12. **If APR = 0, monthly = P/n** (don't divide by zero).
- interest = monthly·n − P, computed with the unrounded monthly and rounded at the end.
- Early payoff in Y years: pay the Y-year amortized payment instead. Show that payment, the extra per month, and the interest saved.
- Test cases (down $30k, 8.5%, 10 yr, pay off in 5):
  - $66,995 → $459/mo, $18,047 interest; payoff: $759/mo (+$300), saves $9,502
  - $74,995 → $558/mo, $21,950 interest; payoff: $923/mo (+$365), saves $11,556
  - $23,339 → cash, no loan
  - $66,995 at 0% → $308/mo, $0 interest; payoff $617/mo, saves $0

## AI research (`app/api/research/route.ts`)

- `POST { rigId }`. Check that the caller is a member of the rig's list, using the user's session, before doing anything.
- **Don't hold the phone's connection open:** the route checks access and the budget, sets the status, then returns `202` right away and does the work in `after()` (from `next/server`), with `maxDuration = 300`. The job must finish even if the user locks their phone or walks out of signal.
- Set `research_status = 'running'` and `research_started_at = now()`, then call Claude (model `claude-sonnet-5-5`) with web search enabled and a cap on the number of searches (start at 8).
- **Research in parts (speed pass):** one long call took about 4½ minutes and showed nothing until the end. A run is now two Claude calls at once (model `claude-sonnet-5-5`, web search and fetch, 6 searches and 7 page reads split between them, and each page read capped in size): **specs** (card specs, criteria answers, the Full specs / Truck & payload / A/C lines, the maker's page) and **listings** (price, location, seller, listings it actually opened, and the price line under For sale). Each part writes as soon as it lands, through `apply_research_part()` (each part replaces only its own detail sections), so the card fills in while the rest still works. Then the **verdict** step (same model, no web) judges the rig from everything stored, as the re-check does: it keeps the specs part's sourced answers and fills the ones they couldn't settle (price ones, say), and writes `verdict` and `tone`. Its write ends the run. If the specs lookup fails, the run fails. If the price lookup fails, the run ends failed, with what was found kept and Retry on the card. Finding no price isn't a failure: the card shows "Ask", as before.
- **Progress:** while a run works, `rigs.research_progress` holds each step's state (working, found, failed, waiting) and one line on what it's doing now ("Reading grandesignrv.com…"), written at most every few seconds. The card shows them under "Researching…". A live update that changes only this line is patched into the card, without re-reading the list.
- Prompt rules (keep them in `lib/research/prompt.ts`; most come from what we learned running the old tracker, see `reference/HANDOFF.md`):
  - Research the exact year, make and model in `name_raw` (and the tour video if given). Prefer manufacturer spec pages and real dealer listings. **Every value needs a `source_url`. Unknown means null. Never guess.**
  - Return up to 5 current for-sale listings. Price: prefer a posted street price. If the only posted price is on a unit that already sold, use it and say so in the Price line. Custom builds get an explicit ESTIMATE label.
  - Tours: research no longer looks for tour videos (dropped in the speed pass: about a fifth of a run's cost, for a "Found tour" on few rigs). Tours we send, and ones found before, stay on the card. See "Find a tour" under Later.
  - The prompt is assembled per list: the generic rules here, plus that list's `context` and its criteria (name, description, must/nice) **loaded from the database at run time**. Return one result (yes/partial/no/unknown + a short note + a source) per criterion id, then write `verdict` and `tone` weighing the musts first, and say plainly when a rig fails a must.
  - Fill the same generic detail lines the old cards used, as `rig_details` sections: Price, Beds, Baths, Rooms, W/D, Climate, Size, Tanks, Power, Watch-outs (under "Full specs"), plus "Truck & payload" (loaded pin ≈ 20–22% of GVWR vs. truck payload) and "A/C" (standard / factory max / add-on).
- Ask for JSON that matches a schema (card fields, `criteria[]`, `details[]`, `listings[]`) and validate it with zod. If it's invalid, mark the job failed and store the error. Never write partial junk.
- Writing results: **never overwrite a field whose `rig_field_meta.origin` is `'user'`.** AI values are written with `origin = 'ai'` and `verified = false`.
- **Photo (no AI, after the JSON is validated):** if the rig has no `photo_path`, take the best source page the research used (the manufacturer's product page first, then a dealer listing), fetch it server-side, and read its `og:image` (fall back to `twitter:image`). Download the image (cap ~5 MB, image content types only), resize it to ~1200px wide JPEG, and store it in a private Supabase Storage bucket `rig-photos` at `<list_id>/<rig_id>.jpg`, served through signed URLs. Set `photo_path` and `photo_source_url`, and record `origin = 'ai'` in `rig_field_meta`. Any failure here is silent and never fails the research job.
- Set `research_status = 'done'` and `researched_at`. The client sees the update through Supabase Realtime on `rigs`.
- **Risk to check first:** whether a research run fits inside Vercel's function time limit for my plan (Hobby allows up to 300 s with Fluid compute; an 8-search Sonnet run should fit, but measure it). If not, move this into a Supabase Edge Function that the client calls in the same way. Also check that web search is enabled for my Anthropic Console org. Note: Vercel Hobby is for non-commercial use only, so moving to Vercel Pro is a prerequisite for paid plans.
- Log token usage per run to the console, so I can see the cost per rig.
- **Research budget per list:** a `research_runs` table (`list_id`, `rig_id`, `started_at`, `input_tokens`, `output_tokens`, `searches`). The route refuses with a friendly message past `RESEARCH_DAILY_LIMIT_PER_LIST` (env var, default 40), counting runs in the last 24 h. This is cheap insurance now, and a requirement before open sign-up.

## Weak-signal behavior

- Edits update the screen instantly. If a save fails, the change stays visible with a "Not saved · Retry" chip. Never fail silently.
- (Stretch) Queue failed writes in localStorage and replay them when the connection comes back.
- Offline viewing: see "Works with no signal" under "Mobile is the product" (slice 5b).

## Slices

1. **Scaffold**: Next.js + TS + Tailwind in this folder (keep BRIEF.md, SPEC.md, `reference/` and `import/` where they are), `.gitignore` and `.vercelignore` covering `import/`, `reference/` and `.env*` _before_ the first commit, `.env.example`, Supabase client helpers, env vars, a **public GitHub repo**, and a deployed hello-world on Vercel. Before the first commit, check the staged files for keys, `import/` or `reference/` files and family data, and list them for review. _Check: the URL loads on my phone._
2. **Schema + auth**: migrations for all tables (including `list_criteria` and `rig_criteria`), RLS, the helper functions, the profile trigger, the server-enforced sign-up gate with the invite exception, Resend SMTP (or the email + password fallback), magic-link sign-in, first-list bootstrap. _Check: the two-user RLS test script passes, and so do the sign-up gate tests (invitee allowed, bad token and unknown email refused)._
3. **Rigs + groups + criteria**: summary header, quick add (without research yet), card layout including the criteria row, status, group select, the "Passed & sold" section, list settings for groups and "What matters to us". _Check: open it on my iPhone, walk through add, edit and grouping one-handed, and confirm no horizontal scroll and no zoom-on-focus._
   3b. **Import the old tracker**: see the section below. _Check:_ the row counts match.
4. **Loan math + prefs**: `lib/loan.ts` with tests, loan controls, the assumptions line. _Check: the test cases above pass._
5. **Research**: the API route (returns immediately and works in `after()`), schema validation, field meta, the unverified/verify UI, the banner photo step, realtime updates, the 6-minute stale-job rule. _Check: research "2026 Grand Design Solitude 414LJMJ" and compare 5 fields by hand against the manufacturer page._
   5b. **Measurements + offline**: tables, the measure sheet (dictation box, parse route, confirm list, manual fallback), the Measurements section with tape vs. spec, offline-safe drafts, plus the service worker (app shell) and the cached read-only list with the "Offline — showing saved copy" banner. _Check: load the list, turn on airplane mode, force-quit and reopen the app: the saved list shows with the banner. Then dictate 5 measurements still in airplane mode, turn it off, and confirm all 5 parse and save. `lib/units.ts` tests pass._ If time is short, ship the manual fallback first and add parsing after.
6. **Invites + realtime**: invite links, the accept flow, live updates when the other person edits. _Check: time a fresh phone from opening the link to seeing the list (target < 60 s)._
7. **Phone pass + deploy**: run the whole "Mobile is the product" checklist on a real iPhone and an Android phone (including throttled network and Add to Home Screen), plus empty states, loading states, the not-saved chip, `/code-review`, then deploy.

### Import the old tracker (slice 3b, after slice 3, before research)

We exported the old tracker to `import/db-export.json` (129 rigs, 19 cities, as of Dec 6) plus `import/photos/`. **The whole `import/` folder is in `.gitignore`; never commit it.** **Get a fresh export before running the import,** since the live page has changed since Dec 6.

- `scripts/import-old.ts`: reads the JSON and writes to one list with the Supabase service key (server-side script only, never shipped to the browser). Safe to re-run: upsert on the old doc id, stored in `rigs.legacy_id`.
- Mapping: `shortlist` → the "Top list" group; `shortlist2 && !shortlist` → the "Two bedrooms" group. Create those two groups in that order. `details[]` lines ("Label: text") → `rig_details` under "Full specs"; `truck` → "Truck & payload"; `ac` → "A/C"; `slidesIn` → "Travel days · slides in"; `tour`/`tour2` → `tour_urls`; `tourFound`/`tourFound2` → `found_tour_urls`; `url`/`url2` → `listing_urls`; `master`, `verdict`, `tone`, `status` → same-named columns. Seed the list's `context` and criteria from a gitignored `import/seed.json` (written by hand from the criteria section of `reference/HANDOFF.md`): two musts, a kid's-room criterion (real bedroom with a door) and "Shared office" (a work space for two adults, ideally not shared with the kid's room). The seed file marks which criterion is the kid's room and which old `details` label holds the kid-room line. Then `kidRoom` → the kid's-room result (true = yes, false = no) with `kidSpace` as the note, and the old `details` line starting "Office:" → "Shared office" note with result `unknown` (we confirm those by hand). The old kid-room and "Office:" detail lines still go to Full specs as well. `notes` → one `rig_notes` row marked `imported = true` (add that column, with `author_id` nullable for imported rows), shown as "From the old tracker".
- Values imported from the old tracker count as `origin = 'user', verified = true`. We curated them, so research must never overwrite them.
- Photos: upload the 8 files in `import/photos/` to `rig-photos/<list_id>/<rig_id>.jpg`. Set `photo_path`, plus `photo_source_url` from `photoLink`, with `origin = 'user'`.
- Dropped on purpose: `loftStar`, `top`, `destination`, `noBoth`, `prevGroup`, `prevShortlist`, `cityId`, `nextYear*`, `photoNote`, and `lat`/`lng`/`milesFrom*` (those come back with Cities).
- _Check:_ row counts match (129 rigs, 29 in Top list, 16 in Two bedrooms, 106 imported notes in the Dec 6 export; recount for the fresh one), and spot-check 5 cards side by side with the old page.
- `import/` contains our family's private notes. Slice 1 adds `import/`, `reference/` and `.env*` to `.gitignore` before the first commit. The repo is **public** (see "Public repo"), so the seed criteria and context go in a gitignored file under `import/`, never in the script itself.

### Not building (on purpose)

- The Dual suites tab, status/type filter pills, a sort menu, stars and price badges. The old tracker had them and we never used them.

### Later

- **Cities**: a per-list table of candidate base cities (rent, jobs, nature, church, ocean distance, and a fit score), where you add a city by name and AI fills in the numbers (unverified until confirmed, same as rigs). The base city then drives first-year cost (rig cash + truck + tow fuel + 12 months of site rent) on each card. The base city is a **personal** setting (`user_list_prefs.base_city_id`) in the same control row as the loan numbers, and the card prints it with the other assumptions ("… · based in Boise"). Also useful as context for an "ask AI" feature. Seed it from the 19 cities in `import/db-export.json`.
- Before open sign-up: decide how third-party photos are shown publicly (credit + link back, or link to the source instead of re-hosting).
- **Open to everyone:** flip `OPEN_SIGNUP` (the real email sender, Resend, is already in place from slice 2), a list switcher for people in several lists, "delete my account and data," a short privacy page, and a first-run flow that asks "what matters to you?" before the first rig.
- **Paid plans (decided direction, details TBD):** a **free tier** with a small number of AI-researched rigs, then a one-time **6-month hunt pass** (RV shopping lasts months, not years) with a generous research allowance. No subscription for now; revisit only if the product grows into life after the purchase. `research_runs` already meters the cost driver per list, so set the free allowance and the pass price from real usage data. Stripe Checkout + a `plans`/`entitlements` table checked by the research route. Don't build any of this before open sign-up. Move to Vercel Pro before charging anyone (Hobby is non-commercial).

- **"Find a tour" button** on a card: runs a tour lookup for that one rig on demand (`claude-sonnet-5-5` with web search: TikTok first, then YouTube; ignore the TikTok account "The RV Hunter | RV Sales", it overlays fake prices; return the video page itself, never a channel or search page), and adds what it finds to `found_tour_urls` as a lime "Found tour". Research used to do this on every rig; it was dropped in the speed pass for cost and speed. The old prompt is in git history (`lib/research/prompt.ts`, `TOUR_SYSTEM`). Counts against the list's daily AI budget like a re-check.

### After Saturday (Tuesday slice)

- Notes → highlights: a few seconds after a note stops changing, `claude-haiku-5-5` extracts short facts into a `rig_highlights` table (`note_id`, `text`, `pinned`, `dismissed`), shown on the card and linked back to the note.
- **Measurements feed criteria**: the re-check reads tape measurements, so a criterion like "Kid's room" can cite them ("~ partial: 6′5″ wide by tape").
- **Re-check against criteria**: when criteria change, a "Re-check rigs" button (one rig or the whole list) re-evaluates only the criteria results, verdict and tone from the details already stored, using `claude-haiku-5-5` with no web search (cheap). It never overwrites results with `origin = 'user'`, and new or changed criteria show "?" until re-checked.
- PostHog: `signed_up`, `invite_created`, `invite_accepted`, `rig_added`, `research_done`/`research_failed`, `note_saved`.
