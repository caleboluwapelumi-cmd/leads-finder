/**
 * Phase 6 — "enrich gaps": second-guessing OSM's silence with Google Places.
 *
 * OSM is volunteer-maintained and its coverage of the `website` tag is patchy in
 * a specific direction: a business can be fully mapped, with a name, address and
 * phone, and simply have nobody get round to adding the site. That produces a
 * `no_site` lead that is a false positive, and acting on it means opening an
 * outreach message with "I noticed you don't have a website" to someone who
 * does. leads-claude.md calls this out as the thing to catch before the user
 * wastes a message.
 *
 * `social_only` is enriched for the same reason, one step further along: OSM
 * often records the Facebook page because that is what is printed on the door,
 * while Google has the real site the business built later.
 *
 * A found URL is never trusted on Places' say-so — it goes through the Phase 3
 * checker like any other, because "Google lists a website" and "that website
 * loads" are different claims, and the second one is the product.
 */

import { checkWebsite } from "./check-website";
import { mapWithConcurrency } from "./concurrency";
import { findPlaceForLead, PlacesError, type PlaceMatch } from "./places";
import type { LeadColumnPatch, LeadRow } from "./store";
import type { WebsiteStatus } from "./types";

/**
 * The statuses worth re-checking.
 *
 * `broken` and `parked` are deliberately excluded: those verdicts came from this
 * app actually requesting the URL and watching it fail, which is better evidence
 * than anything Places can offer. `has_site` is excluded because it is already
 * the lowest-priority bucket — spending a paid lookup to confirm a non-prospect
 * is a non-prospect is money for nothing.
 */
export const ENRICHABLE_STATUSES = ["no_site", "social_only"] as const;

const ENRICHABLE_SET = new Set<string>(ENRICHABLE_STATUSES);

export function isEnrichableGap(status: WebsiteStatus): boolean {
  return ENRICHABLE_SET.has(status);
}

/**
 * Lower than the search flow's 8. Each unit of work here can be two sequential
 * network calls (Places, then a live site check), and it runs against the user's
 * metered Places quota rather than a free API.
 */
const DEFAULT_CONCURRENCY = 6;

export type GapOutcome =
  /** Places found the business and confirms it has no working site. */
  | "confirmed"
  /** Places had a site OSM was missing — the lead's status changed. */
  | "corrected"
  /** Places does not have this business, or not confidently enough to match. */
  | "no_match"
  /** The lookup itself failed. The lead is left exactly as it was. */
  | "failed";

export type GapEnrichment = {
  leadId: string;
  leadName: string;
  outcome: GapOutcome;
  /** Status before and after, equal unless `outcome` is `corrected`. */
  previousStatus: WebsiteStatus;
  status: WebsiteStatus;
  /** Empty when there is nothing to write. */
  patch: LeadColumnPatch;
  /** Set when `outcome` is `failed`. Safe to show a user. */
  error?: string;
};

/**
 * Builds the non-website half of the patch: the data OSM structurally cannot
 * carry, plus gap-filling for fields it left empty.
 *
 * Rating and review count are always taken from Places — that is the only place
 * they come from, and they are what the quality filters in leads-claude.md need
 * in order to be more than disabled inputs.
 *
 * Phone and address are only filled when missing. OSM's are hand-entered by
 * someone local and are frequently better than Google's normalised version
 * ("Unit 4, Rear of 12 High St" vs "12 High St"); overwriting a good address
 * with a merely correct one is a downgrade the user never asked for.
 */
function contactPatch(lead: LeadRow, place: PlaceMatch): LeadColumnPatch {
  const patch: LeadColumnPatch = {
    rating: place.rating,
    review_count: place.reviewCount,
  };

  if (!lead.phone && place.phone) patch.phone = place.phone;
  if (!lead.address && place.formattedAddress) {
    patch.address = place.formattedAddress;
  }

  return patch;
}

/**
 * Re-checks one lead against Places.
 *
 * Never throws: a failure on lead 12 of 40 should not lose the other 39, so
 * every error becomes a `failed` outcome and the batch carries on.
 */
async function enrichOne(
  lead: LeadRow,
  apiKey: string,
  signal?: AbortSignal,
): Promise<GapEnrichment> {
  const base = {
    leadId: lead.id,
    leadName: lead.name,
    previousStatus: lead.website_status,
    status: lead.website_status,
  };

  let place: PlaceMatch | null;
  try {
    place = await findPlaceForLead(
      apiKey,
      {
        name: lead.name,
        address: lead.address,
        lat: lead.lat,
        lng: lead.lng,
      },
      signal,
    );
  } catch (cause) {
    return {
      ...base,
      outcome: "failed",
      patch: {},
      error:
        cause instanceof PlacesError
          ? cause.message
          : "That lookup failed. Try again in a moment.",
    };
  }

  if (!place) {
    return { ...base, outcome: "no_match", patch: {} };
  }

  const patch = contactPatch(lead, place);

  // Places agrees there is no website. The original verdict stands, and the lead
  // is now a confirmed prospect rather than an assumed one.
  if (!place.websiteUri) {
    return { ...base, outcome: "confirmed", patch };
  }

  // Places has a URL OSM did not. Whether that is good news for the business
  // depends entirely on what is actually served there.
  const check = await checkWebsite(place.websiteUri, { signal });

  patch.website_url = place.websiteUri;
  patch.website_status = check.status;
  // Always written alongside the status, never conditionally: the CHECK
  // constraint on `leads` requires the two to agree in both directions.
  patch.social_platform = check.socialPlatform;

  return {
    ...base,
    status: check.status,
    // A URL that turns out to be broken or parked leaves the lead just as
    // pitchable as it was, but the reason on screen is now true, and the user
    // has a working conversation opener instead of a wrong one.
    outcome: check.status === lead.website_status ? "confirmed" : "corrected",
    patch,
  };
}

export type EnrichGapsOptions = {
  apiKey: string;
  leads: LeadRow[];
  concurrency?: number;
  signal?: AbortSignal;
  onProgress?: (completed: number, total: number) => void;
};

export type EnrichGapsResult = {
  results: GapEnrichment[];
  counts: Record<GapOutcome, number>;
};

/**
 * Runs the gap check over a batch of leads.
 *
 * Callers are expected to have filtered to `ENRICHABLE_STATUSES` already —
 * anything else here is a paid lookup for a question nobody asked.
 */
export async function enrichLeadGaps({
  apiKey,
  leads,
  concurrency = DEFAULT_CONCURRENCY,
  signal,
  onProgress,
}: EnrichGapsOptions): Promise<EnrichGapsResult> {
  let completed = 0;

  const results = await mapWithConcurrency(leads, concurrency, async (lead) => {
    const enrichment = await enrichOne(lead, apiKey, signal);
    onProgress?.(++completed, leads.length);
    return enrichment;
  });

  const counts: Record<GapOutcome, number> = {
    confirmed: 0,
    corrected: 0,
    no_match: 0,
    failed: 0,
  };

  for (const result of results) counts[result.outcome] += 1;

  return { results, counts };
}
