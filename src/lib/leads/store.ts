/**
 * Reads and writes for searches and leads.
 *
 * All of this relies on RLS for scoping — every policy is `FOR ALL` on `user_id`,
 * so a read can simply not mention the user. Writes still pass `user_id`
 * explicitly because the column is `not null` and the `with check` half of the
 * policy compares against it.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { createSupabaseServerClient } from "@/lib/supabase/server";

import type {
  CheckedLead,
  EmailConfidence,
  LeadSource,
  OutreachStatus,
  SocialPlatform,
  WebsiteStatus,
} from "./types";

/**
 * A Supabase client carrying a user's session.
 *
 * Every function here accepts one optionally and falls back to building a
 * per-request cookie-backed client. Passing one in covers the two cases where
 * `cookies()` is not available or not trustworthy: work that continues after a
 * streaming response has started (the search endpoint), and callers outside a
 * request altogether (`scripts/store-smoke.ts`).
 */
export type LeadsClient = SupabaseClient;

async function resolveClient(client?: LeadsClient): Promise<LeadsClient> {
  return client ?? (await createSupabaseServerClient());
}

/** A `public.leads` row, as the results view consumes it. */
export type LeadRow = {
  id: string;
  source: LeadSource;
  source_id: string;
  name: string;
  address: string | null;
  phone: string | null;
  category: string | null;
  website_url: string | null;
  website_status: WebsiteStatus;
  social_platform: SocialPlatform | null;
  lat: number | null;
  lng: number | null;
  rating: number | null;
  review_count: number | null;
  email: string | null;
  email_confidence: EmailConfidence;
  outreach_status: OutreachStatus;
};

export type SearchRow = {
  id: string;
  query_location: string;
  query_category: string;
  created_at: string;
};

const LEAD_COLUMNS =
  "id, source, source_id, name, address, phone, category, website_url, " +
  "website_status, social_platform, lat, lng, rating, review_count, email, " +
  "email_confidence, outreach_status";

/**
 * Persists a completed search: one `searches` row, the deduped `leads`, and the
 * `search_leads` links between them.
 *
 * Leads are upserted on `(user_id, source, source_id)`, so re-running a similar
 * search updates the existing row instead of creating a duplicate. The payload
 * deliberately omits `email*` and `outreach_status`: PostgREST's upsert only
 * touches the columns it is given, so anything the user or a later enrichment
 * phase has set survives a re-search. Overwriting someone's "emailed" back to
 * "not_contacted" because they searched again would be a data-loss bug.
 */
export async function saveSearchResults({
  supabase,
  userId,
  location,
  category,
  leads,
}: {
  /**
   * Required here, unlike elsewhere: this runs inside the streaming search
   * response, after the first bytes have gone out. The caller creates the client
   * while the request context is unambiguously live.
   */
  supabase: LeadsClient;
  userId: string;
  location: string;
  category: string;
  leads: CheckedLead[];
}): Promise<{ searchId: string; savedLeads: number }> {
  const { data: search, error: searchError } = await supabase
    .from("searches")
    .insert({
      user_id: userId,
      query_location: location,
      query_category: category,
    })
    .select("id")
    .single();

  if (searchError || !search) {
    throw new Error(`Could not save the search: ${searchError?.message}`);
  }

  if (leads.length === 0) {
    return { searchId: search.id, savedLeads: 0 };
  }

  const { data: savedLeads, error: leadsError } = await supabase
    .from("leads")
    .upsert(
      leads.map((lead) => ({
        user_id: userId,
        source: lead.source,
        source_id: lead.sourceId,
        name: lead.name,
        address: lead.address,
        phone: lead.phone,
        category: lead.category,
        website_url: lead.websiteUrl,
        website_status: lead.websiteStatus,
        // Always sent, never omitted: a lead can move between statuses between
        // searches, and the CHECK constraint requires this to track it.
        social_platform: lead.socialPlatform,
        lat: lead.lat,
        lng: lead.lng,
        rating: lead.rating,
        review_count: lead.reviewCount,
      })),
      { onConflict: "user_id,source,source_id" },
    )
    .select("id");

  if (leadsError || !savedLeads) {
    throw new Error(`Could not save leads: ${leadsError?.message}`);
  }

  const { error: linkError } = await supabase.from("search_leads").upsert(
    savedLeads.map((lead) => ({
      search_id: search.id,
      lead_id: lead.id,
      user_id: userId,
    })),
    { onConflict: "search_id,lead_id", ignoreDuplicates: true },
  );

  if (linkError) {
    throw new Error(`Could not link leads to the search: ${linkError.message}`);
  }

  return { searchId: search.id, savedLeads: savedLeads.length };
}

export async function listRecentSearches(
  limit = 10,
  client?: LeadsClient,
): Promise<SearchRow[]> {
  const supabase = await resolveClient(client);

  const { data } = await supabase
    .from("searches")
    .select("id, query_location, query_category, created_at")
    .order("created_at", { ascending: false })
    .limit(limit);

  return data ?? [];
}

/** The search to show when the results page wasn't given a specific one. */
export async function getLatestSearch(): Promise<SearchRow | null> {
  const [latest] = await listRecentSearches(1);
  return latest ?? null;
}

export async function getSearch(
  searchId: string,
  client?: LeadsClient,
): Promise<SearchRow | null> {
  const supabase = await resolveClient(client);

  const { data } = await supabase
    .from("searches")
    .select("id, query_location, query_category, created_at")
    .eq("id", searchId)
    .maybeSingle();

  return data ?? null;
}

export type LeadFilters = {
  minRating?: number | null;
  minReviews?: number | null;
};

/**
 * Leads belonging to one search.
 *
 * Two queries rather than a PostgREST embedded select: the join table only
 * carries ids, and filtering an embedded resource is far less obvious to read
 * than an `in` list. Result sets here are tens to low hundreds of rows.
 *
 * Note there is no website-status filter. The results page needs a per-status
 * count to label its filter chips, so it fetches the whole set once and filters
 * in memory rather than issuing a query per status.
 */
export async function listLeadsForSearch(
  searchId: string,
  filters: LeadFilters = {},
  client?: LeadsClient,
): Promise<LeadRow[]> {
  const supabase = await resolveClient(client);

  const { data: links } = await supabase
    .from("search_leads")
    .select("lead_id")
    .eq("search_id", searchId);

  const leadIds = (links ?? []).map((link) => link.lead_id as string);
  if (leadIds.length === 0) return [];

  let query = supabase.from("leads").select(LEAD_COLUMNS).in("id", leadIds);

  // Rating and review count only exist once Places enrichment (Phase 6) has run,
  // so these predicates also exclude leads with no rating data at all. That is
  // the intended reading of the filter — "at least 4 stars" cannot include a
  // business whose rating is unknown.
  if (typeof filters.minRating === "number") {
    query = query.gte("rating", filters.minRating);
  }

  if (typeof filters.minReviews === "number") {
    query = query.gte("review_count", filters.minReviews);
  }

  const { data } = await query;

  return (data ?? []) as unknown as LeadRow[];
}

/**
 * Every lead the user has ever collected, across all searches.
 *
 * Backs the /leads dashboard. Deduping happens at write time on
 * `(user_id, source, source_id)`, so a business found by three different
 * searches is one row here, not three.
 *
 * The cap is a guard rather than pagination: this is a single-user tool and a
 * few hundred rows render fine, but an unbounded select would eventually be a
 * surprise. Add real paging if that limit is ever reached in practice.
 */
export async function listAllLeads(
  filters: LeadFilters = {},
  client?: LeadsClient,
): Promise<LeadRow[]> {
  const supabase = await resolveClient(client);

  let query = supabase
    .from("leads")
    .select(LEAD_COLUMNS)
    .order("created_at", { ascending: false })
    .limit(2000);

  if (typeof filters.minRating === "number") {
    query = query.gte("rating", filters.minRating);
  }

  if (typeof filters.minReviews === "number") {
    query = query.gte("review_count", filters.minReviews);
  }

  const { data } = await query;

  return (data ?? []) as unknown as LeadRow[];
}

/**
 * Fetches specific leads by id, scoped to their owner.
 *
 * The Phase 6 enrichment action is handed a list of ids by the browser, so the
 * rows behind them are re-read here rather than trusted from the client — the
 * ids say *which* leads to work on, and everything else comes from the database.
 */
export async function listLeadsByIds({
  userId,
  leadIds,
  client,
}: {
  userId: string;
  leadIds: string[];
  client?: LeadsClient;
}): Promise<LeadRow[]> {
  if (leadIds.length === 0) return [];

  const supabase = await resolveClient(client);

  const { data } = await supabase
    .from("leads")
    .select(LEAD_COLUMNS)
    .eq("user_id", userId)
    .in("id", leadIds);

  return (data ?? []) as unknown as LeadRow[];
}

/** A partial column update for one lead. Absent keys are left untouched. */
export type LeadColumnPatch = {
  website_url?: string | null;
  website_status?: WebsiteStatus;
  social_platform?: SocialPlatform | null;
  rating?: number | null;
  review_count?: number | null;
  phone?: string | null;
  address?: string | null;
};

/**
 * Writes a batch of per-lead patches.
 *
 * One upsert rather than a loop of updates: enrichment can touch fifty rows, and
 * fifty sequential PostgREST round trips would add seconds to an action that is
 * already waiting on Google. Conflicting on the primary key makes each entry an
 * update of the row it names.
 *
 * Every payload therefore has to carry the not-null identity columns as well as
 * the patch — on the update path they are written back unchanged, and their
 * presence is what stops a stray id turning into a half-empty new row. `userId`
 * is set from the session, never from the caller's data, so a patch cannot be
 * aimed at somebody else's lead even before RLS gets a say.
 */
export async function applyLeadPatches({
  userId,
  patches,
  client,
}: {
  userId: string;
  patches: { lead: LeadRow; patch: LeadColumnPatch }[];
  client?: LeadsClient;
}): Promise<number> {
  const writable = patches.filter(
    ({ patch }) => Object.keys(patch).length > 0,
  );

  if (writable.length === 0) return 0;

  const supabase = await resolveClient(client);

  const { error } = await supabase.from("leads").upsert(
    writable.map(({ lead, patch }) => ({
      id: lead.id,
      user_id: userId,
      source: lead.source,
      source_id: lead.source_id,
      name: lead.name,
      website_status: lead.website_status,
      ...patch,
    })),
    { onConflict: "id" },
  );

  if (error) {
    throw new Error(`Could not save enrichment results: ${error.message}`);
  }

  return writable.length;
}

/**
 * Moves one lead along the outreach pipeline.
 *
 * Scoped by `user_id` as well as `id`. RLS already prevents touching another
 * user's row, but this is a mutation reachable by direct POST, so it does not
 * lean on RLS alone.
 */
export async function updateLeadOutreachStatus({
  userId,
  leadId,
  status,
  client,
}: {
  userId: string;
  leadId: string;
  status: OutreachStatus;
  client?: LeadsClient;
}): Promise<void> {
  const supabase = await resolveClient(client);

  const { error } = await supabase
    .from("leads")
    .update({ outreach_status: status })
    .eq("id", leadId)
    .eq("user_id", userId);

  if (error) {
    throw new Error(`Could not update outreach status: ${error.message}`);
  }
}
