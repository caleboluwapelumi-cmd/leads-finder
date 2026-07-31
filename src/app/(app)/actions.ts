"use server";

// Only async functions may be exported from a "use server" file — every export
// becomes a callable server reference. A plain object export here is a runtime
// error that neither `next build` nor eslint catches; it only fires when the
// action is invoked. `export type` is safe, since types are erased first.

import { revalidatePath } from "next/cache";

import { enrichLeadGaps, isEnrichableGap } from "@/lib/leads/enrich-places";
import { getPlacesApiKey } from "@/lib/leads/settings";
import { isOutreachStatus } from "@/lib/leads/status";
import {
  applyLeadPatches,
  listLeadsByIds,
  updateLeadOutreachStatus,
} from "@/lib/leads/store";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type OutreachUpdateResult = { ok: true } | { ok: false; error: string };

/**
 * Moves one lead along the outreach pipeline.
 *
 * Lives at the route-group root because both /results and /leads render the same
 * dropdown against the same rows.
 *
 * Returns a result object instead of throwing, because the caller shows the
 * failure inline and rolls its optimistic update back — an unhandled throw would
 * surface as an error boundary over the whole table.
 */
export async function setOutreachStatus(
  leadId: string,
  status: string,
): Promise<OutreachUpdateResult> {
  const supabase = await createSupabaseServerClient();

  // Server Actions are reachable by direct POST, so both the session and the
  // input are verified here rather than trusted from the client.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { ok: false, error: "Your session has expired." };
  }

  if (!isOutreachStatus(status)) {
    return { ok: false, error: "That is not a valid outreach status." };
  }

  try {
    await updateLeadOutreachStatus({ userId: user.id, leadId, status });
  } catch (cause) {
    return {
      ok: false,
      error: cause instanceof Error ? cause.message : "Could not save that.",
    };
  }

  // Both views show this row.
  revalidatePath("/results");
  revalidatePath("/leads");

  return { ok: true };
}

/**
 * How many leads one "enrich gaps" click will look up.
 *
 * Three reasons for a ceiling. Each lookup spends the user's Google quota, which
 * is metered and billable. A Server Action returns a single value at the end, so
 * the whole batch is time the user spends watching a spinner with nothing to
 * read. And the action runs inside the invoking page's request, so it lives
 * under that route's `maxDuration`.
 *
 * 25 is sized against the worst case, not the typical one. Typically a lead is
 * one sub-second Places call and the batch finishes in a few seconds; the tail
 * is a lead whose Places lookup times out at 8s *and* whose discovered website
 * then has to be fetched. At concurrency 6 that tail still fits inside the 120s
 * the results and leads pages declare.
 *
 * Above this the user enriches in passes, using the status filter to work
 * through the list — which is also how they keep the Google spend visible.
 */
const MAX_ENRICH_PER_RUN = 25;

export type EnrichGapsSummary = {
  ok: true;
  /** Leads actually looked up. */
  checked: number;
  /** Places agreed with the existing verdict. */
  confirmed: number;
  /** Places knew a website OSM did not — status changed. */
  corrected: number;
  /** Not in Places, or no candidate matched confidently enough. */
  noMatch: number;
  /** The lookup errored; those leads were left untouched. */
  failed: number;
  /** Gaps left over because the batch hit `MAX_ENRICH_PER_RUN`. */
  skipped: number;
  /** One representative failure message, when `failed` is non-zero. */
  failureReason?: string;
};

export type EnrichGapsState =
  | EnrichGapsSummary
  | { ok: false; error: string };

/**
 * Re-checks `no_site` and `social_only` leads against Google Places.
 *
 * This is Phase 6's false-positive catcher: OSM's `website` tag is patchily
 * maintained, so "no website" sometimes just means "nobody added one to the
 * map", and finding that out before sending the outreach message is the point.
 *
 * A Server Action rather than a streaming Route Handler — unlike the search
 * flow, which needed one to report progress across 40 live site checks. The gap
 * set is a fraction of a result page, so the wait is short enough for a pending
 * state, and this keeps to the "Server Actions for mutations" convention.
 *
 * `leadIds` says *which* leads to work on and nothing more: the rows are re-read
 * server-side, scoped to the session's user, and re-filtered to the enrichable
 * statuses. A caller cannot widen the batch, aim it at someone else's leads, or
 * smuggle in the lead data itself.
 */
export async function enrichGaps(leadIds: unknown): Promise<EnrichGapsState> {
  const supabase = await createSupabaseServerClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { ok: false, error: "Your session has expired." };
  }

  if (
    !Array.isArray(leadIds) ||
    leadIds.some((id) => typeof id !== "string" || id.length === 0)
  ) {
    return { ok: false, error: "That request was malformed." };
  }

  // Read before the ids are used, so a saved-but-undecryptable key fails here
  // with an explanation rather than as a 403 from Google mid-batch.
  const apiKey = await getPlacesApiKey(supabase);

  if (!apiKey) {
    return {
      ok: false,
      error:
        "No Google Places API key is available. Add one in Settings to enrich leads.",
    };
  }

  const rows = await listLeadsByIds({
    userId: user.id,
    leadIds: [...new Set(leadIds as string[])],
    client: supabase,
  });

  const gaps = rows.filter((lead) => isEnrichableGap(lead.website_status));

  if (gaps.length === 0) {
    return {
      ok: false,
      error: "None of those leads need enriching.",
    };
  }

  const batch = gaps.slice(0, MAX_ENRICH_PER_RUN);

  let enrichment;
  try {
    enrichment = await enrichLeadGaps({ apiKey, leads: batch });
  } catch (cause) {
    return {
      ok: false,
      error:
        cause instanceof Error
          ? cause.message
          : "That enrichment could not be completed.",
    };
  }

  const byId = new Map(batch.map((lead) => [lead.id, lead]));

  try {
    await applyLeadPatches({
      userId: user.id,
      patches: enrichment.results.flatMap((result) => {
        const lead = byId.get(result.leadId);
        return lead ? [{ lead, patch: result.patch }] : [];
      }),
      client: supabase,
    });
  } catch (cause) {
    return {
      ok: false,
      error:
        cause instanceof Error
          ? cause.message
          : "The lookups worked, but the results could not be saved.",
    };
  }

  revalidatePath("/results");
  revalidatePath("/leads");

  return {
    ok: true,
    checked: batch.length,
    confirmed: enrichment.counts.confirmed,
    corrected: enrichment.counts.corrected,
    noMatch: enrichment.counts.no_match,
    failed: enrichment.counts.failed,
    skipped: gaps.length - batch.length,
    failureReason: enrichment.results.find((result) => result.error)?.error,
  };
}
