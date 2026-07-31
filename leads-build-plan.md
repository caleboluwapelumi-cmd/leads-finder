# Build Plan — Lead Finder (Phase 1)

Sequenced so each phase produces something runnable/testable before moving on.
Claude Code should complete and verify one phase before starting the next.

---

## Phase 0 — Scaffold

- `create-next-app` with TypeScript, Tailwind, App Router
- Install: `@supabase/supabase-js`, `@supabase/ssr`
- Set up Supabase project connection (env vars in `.env.example`)
- Basic layout shell: sidebar nav (Search, Results, Settings), empty pages
- Confirm `npm run dev` runs clean, `npm run build` passes

**Verify before continuing:** app boots, Tailwind styles apply, Supabase
client connects without error.

---

## Phase 1 — Database

- Create Supabase tables per the data model in leads-claude.md
  (`searches`, `leads`, `settings`)
- Row Level Security policies scoped to `user_id` (even though single-user
  now — do it right so it's not revisited later)
- Supabase Auth: simple email/password or magic link, single user is fine

**Verify:** can sign in, tables exist, RLS doesn't block the authenticated
user from their own rows.

---

## Phase 2 — Overpass integration (core data source)

- `lib/leads/overpass.ts` — function that takes a location string + category,
  geocodes the location (Nominatim, same OSM ecosystem, free), builds an
  Overpass QL query, returns raw results
- Map Overpass tags (`amenity`, `shop`, `website`, `contact:website`, etc.)
  to the `leads` schema shape
- No UI yet — verify via a temporary test route or script that real data
  comes back for a sample query (e.g. "dentists in Austin, TX")

**Verify:** running a sample query returns real businesses with correct
name/address/phone/website fields mapped.

---

## Phase 3 — Website status checker

- `lib/leads/check-website.ts` — server-side function: given a URL, returns
  `has_site | broken | parked`
- Handle timeouts (5s), DNS failures, non-2xx responses
- Basic parked-domain detection (check body text for common parking page
  markers)
- Wire into the Overpass flow: every lead with a `website` gets checked;
  every lead without one is flagged `no_site` directly

**Verify:** test against a few known-good sites, a known-dead domain, and a
known parked domain — status comes back correct for each.

---

## Phase 4 — Search UI + results

- Search form: location + category inputs, plus min rating / min review
  count filters (disabled with a tooltip if no Places API key is set — see
  leads-claude.md "Rating filter behavior")
- Results table: name, address, phone, rating, review count, website status
  (color-coded badge), source
- Sort/filter by status (surface "no_site" and "broken" first — that's the
  point of the tool)
- Save search + leads to Supabase on completion
- Loading states for the search (this can take several seconds — show
  progress, e.g. "checking 40 websites...")

**Verify:** full flow works end-to-end from search input to saved, filterable
results in the browser.

---

## Phase 5 — CSV export

- Export current filtered result set to CSV (name, address, phone, rating,
  review count, status, source)
- Client-side generation is fine here, no server round-trip needed

**Verify:** exported CSV opens cleanly in Excel/Sheets with correct columns.

---

## Phase 6 — Google Places enrichment (optional layer)

- Settings page: field to paste a Google Places API key, stored server-side
  only (never returned to client after saving — write-only field)
- "Enrich gaps" button on results: re-checks only `no_site` leads against
  Places API to reduce false positives
- Gracefully no-op / hide this feature entirely if no key is set

**Verify:** with a test key, enrichment updates status correctly on a known
false-positive; with no key set, the feature is cleanly hidden, not broken.

---

## Phase 6.5 — Contact enrichment (email/phone for outreach)

- `lib/leads/enrich-contact.ts` — branches by lead type:
  - **No-website leads:** if a Places API key is set, call Places Details to
    fill in the most accurate phone/address available. No email lookup here
    — Places doesn't return one, and there usually isn't one to find for a
    business that has no site yet. `email_confidence` stays `none`.
  - **Has-website leads:** fetch homepage + `/contact`, `/contact-us`,
    `/about` (server-side, ~5s timeout per page, max 2 pages per lead,
    respect `robots.txt`). Extract `mailto:` links or plain email patterns.
    Set `email_confidence` to `direct`, `contact_form`, or `none` per the
    logic in leads-claude.md.
- Wire into results UI: show email (or confidence badge) as a new column,
  phone already present from Phase 2/6
- Run automatically as part of the search flow for has-website leads;
  no-website Places lookup only runs if a key is set (same graceful no-op
  pattern as Phase 6)

**Verify:** run a search with a mix of no-website and has-website leads —
has-website leads show correct email/confidence, no-website leads show
`none` without erroring, and the whole batch still completes in reasonable
time (this is on top of the Phase 3 website checks, so make sure it's
parallelized/batched too, not sequential).

---

## Phase 7 — Polish pass

- Empty states, error states (Overpass down, geocoding failed, etc.)
- Mobile responsiveness check
- Rate-limit / debounce repeated searches to avoid hammering Overpass
  (their free tier has usage expectations — be a good citizen)

---

## Explicitly out of scope for Phase 1

- Multi-user / team accounts
- Billing / credits system
- Any Google Maps scraping
- AI site generation, client previews, invoicing (later modules, separate
  build plans when we get there)
