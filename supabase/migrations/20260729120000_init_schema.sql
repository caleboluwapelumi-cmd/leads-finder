-- Lead Finder — Phase 1 schema
--
-- Tables: searches, leads, search_leads, settings
--
-- Design notes:
--   * Every table carries user_id even though Phase 1 is single-user. Multi-tenant
--     later becomes a query-scoping change, not a migration (see leads-claude.md
--     "Future-proofing").
--   * leads does NOT carry search_id. A lead is deduped per user on
--     (user_id, source, source_id) and linked to searches via search_leads, so
--     re-running a similar search reuses the existing lead row.

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------

create type website_status as enum ('has_site', 'no_site', 'broken', 'parked');
create type lead_source as enum ('osm', 'google_places');
create type email_confidence as enum ('direct', 'contact_form', 'none', 'not_checked');
create type email_source as enum ('places_api', 'site_scrape');

-- ---------------------------------------------------------------------------
-- updated_at helper
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
-- search_path pinned to satisfy Supabase's function-security linter; the body
-- touches no tables so no elevated privilege is needed here.
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- searches
-- ---------------------------------------------------------------------------

create table public.searches (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users (id) on delete cascade,
  query_location text not null,
  query_category text not null,
  created_at     timestamptz not null default now()
);

create index searches_user_id_created_at_idx
  on public.searches (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- leads
-- ---------------------------------------------------------------------------

create table public.leads (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users (id) on delete cascade,

  -- Dedup identity. source_id is the stable upstream id:
  --   osm           -> '<type>/<id>', e.g. 'node/1234567'
  --   google_places -> Places place_id
  source           lead_source not null,
  source_id        text not null,

  name             text not null,
  address          text,
  phone            text,
  category         text,

  website_url      text,
  website_status   website_status not null,

  lat              double precision,
  lng              double precision,

  rating           numeric(2, 1) check (rating >= 0 and rating <= 5),
  review_count     integer check (review_count >= 0),

  email            text,
  email_confidence email_confidence not null default 'not_checked',
  email_source     email_source,

  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  constraint leads_user_source_unique unique (user_id, source, source_id)
);

create index leads_user_id_status_idx on public.leads (user_id, website_status);

create trigger leads_set_updated_at
  before update on public.leads
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- search_leads (join table — this is what makes dedup possible)
-- ---------------------------------------------------------------------------

create table public.search_leads (
  search_id  uuid not null references public.searches (id) on delete cascade,
  lead_id    uuid not null references public.leads (id) on delete cascade,
  -- Denormalised so RLS policies stay a simple column check with no join.
  user_id    uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),

  primary key (search_id, lead_id)
);

create index search_leads_lead_id_idx on public.search_leads (lead_id);
create index search_leads_user_id_idx on public.search_leads (user_id);

-- ---------------------------------------------------------------------------
-- settings
-- ---------------------------------------------------------------------------

create table public.settings (
  user_id                uuid primary key references auth.users (id) on delete cascade,
  -- NOTE: still plaintext at this stage. leads-claude.md requires this to be
  -- encrypted at rest and never sent to the client; see the Phase 6 note in the
  -- build plan discussion before this column is actually used.
  google_places_api_key  text,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

create trigger settings_set_updated_at
  before update on public.settings
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security — every table is owner-scoped on user_id
-- ---------------------------------------------------------------------------

alter table public.searches     enable row level security;
alter table public.leads        enable row level security;
alter table public.search_leads enable row level security;
alter table public.settings     enable row level security;

create policy "searches are owner scoped"
  on public.searches for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "leads are owner scoped"
  on public.leads for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "search_leads are owner scoped"
  on public.search_leads for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "settings are owner scoped"
  on public.settings for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
