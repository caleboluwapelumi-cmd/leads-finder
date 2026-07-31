# leads-claude.md — Lead Finder

Project context for Claude Code. Read this before touching any code.

## What this is

An internal prospecting tool that finds local businesses without websites, so
TechPrime/ContentLabz can pitch them web builds. Built to look and feel like a
real product from day one, because it becomes a paid SaaS module later —
architecture should not have to be ripped out to get there.

Phase 1 (this build): single-user, personal use, free-tier data sources only.
Phase 2 (future, NOT this build): multi-tenant auth, billing, teams. Don't
build this now — just don't make decisions that block it later (see
"Future-proofing" below).

## Tech stack

- **Next.js 16** (App Router), **TypeScript**, **Tailwind CSS v4**
  - Note the v16 breaking changes: `middleware.ts` is now `proxy.ts` (exporting
    `proxy`), and `cookies()`/`headers()`/`params`/`searchParams` are async-only.
- **Supabase** — Postgres database + auth (auth is single-user for now, but
  using Supabase Auth from day one so multi-user later is a config change,
  not a rewrite)
- **Overpass API** (OpenStreetMap) — primary lead data source, free, no key
- **Google Places API** — optional enrichment, only called for gaps Overpass
  misses; requires user's own API key, stored server-side only
- Deploy target: Vercel

## Auth

Supabase Auth, email/password. Single user in Phase 1, but there is a real
`/signup` page alongside `/login` — deliberately not dashboard-only account
creation — so account resets and signing in on a second device don't require a
trip to the Supabase dashboard. No invite flow, no team/org logic; that stays
Phase 2.

Signup supports both project configurations:
- Email confirmation **on** (`mailer_autoconfirm: false`) — `signUp` returns no
  session, the form shows a "check your email" state, and `/auth/confirm`
  handles the emailed link.
- Email confirmation **off** — `signUp` returns a session and the user goes
  straight into the app.

## Core feature: Lead Finder

User searches a location + business category (e.g. "dentists in Austin, TX"),
optionally filtered by **minimum rating** and **minimum review count**.
System returns a list of matching businesses with:
- Name, address, phone, category, rating, review count
- Website status: **has website** / **no website** / **broken website**
- Source (OSM or Google Places)
- Export to CSV

Rating/review filters help surface *good* prospects, not just any business
with no website — a well-reviewed business with real customers and no site
is a stronger pitch target than a low-traffic one. Rating/review data is
Google Places-specific (Overpass/OSM doesn't reliably carry it), so these
filters only apply meaningfully when a Places API key is set — see "Rating
filter behavior" below.

### "No website" detection logic (important — get this right)

1. Query Overpass for businesses in the category + area.
2. For each result:
   - No `website` tag in OSM data → flag as **likely no website**, but don't
     stop there.
   - Has a `website` tag pointing at a **social platform** (Facebook,
     Instagram, LinkedIn, or another network) → flag **social_only** and record
     which platform. Check the domain against the known-platform list *before*
     making any request — never fetch a Facebook URL as if it were a website.
     These are strong prospects: they already want to be findable online.
     Hosted site builders (`godaddysites.com`, `wixsite.com`, `business.site`,
     `square.site`) are **not** social — they are real, if basic, websites.
   - Has any other `website` tag → do a server-side request to that URL with a
     short timeout (~5s).
     - Non-2xx/3xx response, DNS failure, or timeout → flag **broken website**
     - Redirects to a domain marketplace / parking page (check response body
       for common parking page signatures, e.g. "domain is for sale",
       GoDaddy/Sedo/Afternic parking markers) → flag **parked domain**
     - Otherwise → flag **has website**, deprioritize in results
3. If Google Places API key is present in user settings, allow an "enrich
   gaps" action that re-queries just the "likely no website" results against
   Places API to double check (OSM data has gaps, this catches false
   positives before the user wastes an outreach message).

This live-check step is the actual product differentiator — most cheap
tools just trust the raw "no website" field and are wrong a lot.

### Rating filter behavior

- If no Places API key is set: rating/review inputs are still shown in the
  UI but disabled with a tooltip explaining they need a Places API key,
  since Overpass/OSM doesn't carry this data reliably.
- If a key is set: results are fetched/enriched via Places (which already
  happens for gap-filling — see Contact enrichment) and rating/review count
  populate for filtering and display.
- Don't silently drop the filter if data is missing on a given lead — either
  the whole feature is available (key present) or it's clearly disabled (no
  key), never a partial/confusing state.

### Contact enrichment (email/phone for outreach)

Goal: give every lead enough contact info to actually email or call them.
Approach differs by whether the lead has a website:

**No-website leads (primary target):**
- Phone/address already comes from Overpass/Places — no extra work needed.
- If a Google Places API key is set, call Places Details on the business to
  pull whatever contact fields Places has (phone is reliable; Places does
  not return email — no API returns email for a business that has none, so
  this step is about maximizing phone/address accuracy, not finding an
  email that doesn't exist anywhere).
- `email` stays null, `email_confidence: none` for this segment — that's
  expected, not a bug. These businesses are being pitched a first website,
  they usually don't have a public email to find.

**Has-website leads:**
- Fetch the site's homepage + common contact paths (`/contact`,
  `/contact-us`, `/about`), server-side, respecting a short timeout.
- Extract any `mailto:` link or plain-text email pattern found on those
  pages.
- Found a direct email → `email_confidence: direct`
- Page has a contact form but no visible email → `email_confidence:
  contact_form`, `email` stays null (nothing to extract)
- Nothing found / pages unreachable → `email_confidence: none`
- This is scraping a business's own public site for its own listed contact
  info — not the same category as scraping a search engine's results, and
  is standard practice for outreach tooling. Still respect `robots.txt` and
  keep to 1–2 page fetches per lead, don't crawl the whole site.

### Do NOT build

- Any scraper targeting Google Maps/Search HTML directly. This violates
  Google's Terms of Service regardless of use case or scale. Use the
  Overpass API and, optionally, the official Google Places API only.
- Auth/billing/multi-tenant logic — not this phase.

## Data model (Supabase/Postgres)

```
searches
  id, user_id, query_location, query_category, created_at

leads
  id, user_id,
  source (enum: osm, google_places), source_id (stable upstream id:
  'node/123' for OSM, place_id for Places),
  name, address, phone, category,
  website_url (nullable), website_status (enum: has_site, no_site,
  broken, parked, social_only), lat, lng,
  social_platform (enum: facebook, instagram, linkedin, other; nullable —
  set if and only if website_status is social_only, enforced by a CHECK),
  outreach_status (enum: not_contacted, emailed, dm_sent, replied;
  not null, default not_contacted),
  rating (nullable, numeric), review_count (nullable, integer),
  email (nullable), email_confidence (enum: direct, contact_form, none,
  not_checked), email_source (enum: places_api, site_scrape, null),
  created_at, updated_at
  UNIQUE (user_id, source, source_id)

search_leads                       -- join table, enables dedup
  search_id, lead_id, user_id, created_at
  PRIMARY KEY (search_id, lead_id)

settings
  user_id, google_places_api_key (encrypted at rest / server-side only,
  never sent to client), created_at, updated_at
```

`leads` deliberately has **no** `search_id`. A lead is deduped per user on
`(user_id, source, source_id)` and linked to searches through `search_leads`,
so re-running a similar search reuses the existing lead row instead of
inserting a duplicate.

## Conventions

- Server Actions for mutations, not API routes, unless something needs to be
  hit externally (webhooks, etc.)
- All external API calls (Overpass, Places, website HEAD checks) happen
  server-side only — never expose API keys or do these fetches client-side
- Tailwind only, no CSS modules, no styled-components
- Keep components small and colocated with the route that uses them unless
  shared across 2+ routes
- Use TypeScript strict mode, no `any` unless truly unavoidable (and comment
  why)
- Environment variables via `.env.local`, documented in `.env.example`

## Commands

```
npm run dev       # local dev
npm run build      # production build check before considering a task done
npm run lint        # run before considering a task done
```

## Future-proofing (don't build, but don't block)

- Keep `user_id` on every table now (even though there's one user) so
  multi-tenant is a query-scoping change, not a schema migration.
- Keep the Overpass/Places calls behind a clean `lib/leads/` interface so a
  future SaaS tier system (credits, rate limits per plan) can wrap it
  without touching the core logic.
