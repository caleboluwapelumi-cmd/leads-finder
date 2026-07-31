import Link from "next/link";

import { PageHeader } from "@/components/page-header";
import { hasPlacesApiKey } from "@/lib/leads/settings";
import { getLatestSearch, getSearch, listLeadsForSearch } from "@/lib/leads/store";

import { EmptyState, LeadListView } from "../_components/lead-list-view";
import {
  firstValue,
  parseNumber,
  type RawParams,
} from "../_lib/lead-list-params";

/**
 * Applies to the Server Actions invoked from this page, not to rendering it.
 *
 * `enrichGaps` runs in the request of the page that dispatched it, and a batch
 * of Places lookups plus live site checks can outlast a host's default function
 * timeout. Rendering itself is two Supabase queries.
 */
export const maxDuration = 120;

export default async function ResultsPage({
  searchParams,
}: {
  // Async in Next.js 16 — sync access to searchParams was removed.
  searchParams: Promise<RawParams>;
}) {
  const params = await searchParams;

  const searchId = firstValue(params.search);
  const search = searchId ? await getSearch(searchId) : await getLatestSearch();

  if (!search) {
    // Two different nothings: an account with no searches at all, versus a link
    // to a search that has been deleted or belongs to someone else. Saying "no
    // searches yet" for the second is just wrong.
    const missingById = Boolean(searchId);

    return (
      <>
        <PageHeader
          title="Results"
          description="Leads from your saved searches, ranked by how pitchable they are."
        />
        <EmptyState
          title={missingById ? "That search no longer exists" : "No searches yet"}
          body={
            missingById
              ? "The link may be stale, or the search may have been deleted."
              : "Run a search and the leads will show up here."
          }
          action={
            missingById
              ? { href: "/results", label: "Show the latest search" }
              : { href: "/search", label: "Go to search" }
          }
        />
      </>
    );
  }

  const minRating = parseNumber(firstValue(params.minRating));
  const minReviews = parseNumber(firstValue(params.minReviews));

  const [placesKeySet, leads] = await Promise.all([
    hasPlacesApiKey(),
    listLeadsForSearch(search.id, { minRating, minReviews }),
  ]);

  const qualityFiltered = minRating !== null || minReviews !== null;

  return (
    <>
      <PageHeader
        title="Results"
        description={`${search.query_category} in ${search.query_location}`}
      />

      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 text-sm text-zinc-600 dark:text-zinc-400">
        <p>
          {leads.length} lead{leads.length === 1 ? "" : "s"}
          {" · searched "}
          <time dateTime={search.created_at}>
            {new Date(search.created_at).toLocaleString()}
          </time>
        </p>
        <div className="flex gap-4">
          <Link href="/leads" className="font-medium hover:underline">
            All leads
          </Link>
          <Link href="/search" className="font-medium hover:underline">
            New search
          </Link>
        </div>
      </div>

      <LeadListView
        leads={leads}
        params={params}
        basePath="/results"
        placesKeySet={placesKeySet}
        exportName={[search.query_category, search.query_location]}
        emptyState={
          qualityFiltered
            ? {
                title: "No leads match those quality filters",
                body: "Rating and review data only exists on leads enriched through the Google Places API, so these filters exclude everything until that runs.",
                action: { href: "/search", label: "Try another search" },
              }
            : {
                title: "This search found nothing",
                body: "OpenStreetMap had no businesses tagged for that category in that area. Try a broader category or a larger place.",
                action: { href: "/search", label: "Try another search" },
              }
        }
      />
    </>
  );
}
