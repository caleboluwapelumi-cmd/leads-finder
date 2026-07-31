-- Adds social_platform and outreach_status to public.leads.
--
-- RUN 20260730120000 FIRST, as a separate statement — the CHECK constraint below
-- references the 'social_only' enum value added there, and Postgres rejects using
-- a new enum value in the transaction that added it. See that file's header.
--
-- Written to be re-runnable: the type creations are guarded, the columns use
-- IF NOT EXISTS, and the constraint is dropped before being re-added. Hand-run
-- migrations get partially applied and re-pasted, and that should not error.

-- ---------------------------------------------------------------------------
-- social_platform — which platform a social_only lead lives on
-- ---------------------------------------------------------------------------

do $$
begin
  create type social_platform as enum ('facebook', 'instagram', 'linkedin', 'other');
exception
  when duplicate_object then null;
end
$$;

-- ---------------------------------------------------------------------------
-- outreach_status — how far outreach to this lead has got
--
-- NOTE: created here, not altered. The Phase 1 schema had no outreach tracking
-- of any kind, so there was no existing type to ADD VALUE to.
--
-- Deliberately narrow. A Postgres enum value cannot be dropped without
-- recreating the type and rewriting every dependent column, so values are only
-- worth adding once the workflow that needs them actually exists. 'called',
-- 'won' and 'lost' are the obvious future additions and are a one-line
-- ALTER TYPE when wanted.
-- ---------------------------------------------------------------------------

do $$
begin
  create type outreach_status as enum ('not_contacted', 'emailed', 'dm_sent', 'replied');
exception
  when duplicate_object then null;
end
$$;

-- ---------------------------------------------------------------------------
-- Columns
-- ---------------------------------------------------------------------------

alter table public.leads
  add column if not exists social_platform social_platform,
  add column if not exists outreach_status outreach_status not null default 'not_contacted';

-- social_platform is meaningful only for social_only leads, and every social_only
-- lead can name one ('other' is the catch-all), so the two travel together in
-- both directions. Existing rows satisfy this trivially: they all have a null
-- social_platform, and none can be 'social_only' since that value is brand new.
alter table public.leads
  drop constraint if exists leads_social_platform_matches_status;

alter table public.leads
  add constraint leads_social_platform_matches_status
  check ((social_platform is not null) = (website_status = 'social_only'));

-- Outreach state is the natural way to work a lead list ("show me everyone I
-- haven't contacted"), so it gets the same user-scoped index treatment as status.
create index if not exists leads_user_id_outreach_status_idx
  on public.leads (user_id, outreach_status);

-- No RLS changes needed: the existing "leads are owner scoped" policy is
-- FOR ALL on user_id, so it already covers these columns.
