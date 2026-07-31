import { PageHeader } from "@/components/page-header";
import { hasPlacesApiKey } from "@/lib/leads/settings";
import { listAllLeads, listRecentSearches } from "@/lib/leads/store";

import { LeadListView } from "../_components/lead-list-view";
import {
  firstValue,
  parseNumber,
  type RawParams,
} from "../_lib/lead-list-params";

/**
 * Every lead across every search, deduped.
 *
 * /results answers "what did that search turn up"; this answers "who have I got,
 * and who have I not contacted yet" — the view you actually work from.
 */
/** For the `enrichGaps` action dispatched from here — see /results for why. */
export const maxDuration = 120;

export default async function LeadsPage({
  searchParams,
}: {
  // Async in Next.js 16 — sync access to searchParams was removed.
  searchParams: Promise<RawParams>;
}) {
  const params = await searchParams;

  const minRating = parseNumber(firstValue(params.minRating));
  const minReviews = parseNumber(firstValue(params.minReviews));

  const [placesKeySet, leads, searches] = await Promise.all([
    hasPlacesApiKey(),
    listAllLeads({ minRating, minReviews }),
    listRecentSearches(100),
  ]);

  const qualityFiltered = minRating !== null || minReviews !== null;

  return (
    <>
      <PageHeader
        title="All leads"
        description="Every business you have collected, across all searches."
      />

      {leads.length > 0 ? (
        <p className="mb-6 text-sm text-zinc-600 dark:text-zinc-400">
          {leads.length} lead{leads.length === 1 ? "" : "s"} from {searches.length}{" "}
          search{searches.length === 1 ? "" : "es"}
        </p>
      ) : null}

      <LeadListView
        leads={leads}
        params={params}
        basePath="/leads"
        placesKeySet={placesKeySet}
        exportName={["all-leads"]}
        emptyState={
          qualityFiltered
            ? {
                title: "No leads match those quality filters",
                body: "Rating and review data only exists on leads enriched through the Google Places API, so these filters exclude everything until that runs.",
                action: { href: "/leads", label: "Clear filters" },
              }
            : {
                title: "No leads yet",
                body: "Run a search and every business it finds will collect here.",
                action: { href: "/search", label: "Go to search" },
              }
        }
      />
    </>
  );
}
