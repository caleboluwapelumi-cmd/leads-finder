/**
 * The lead pipeline, end to end: find candidates, then settle what their
 * websites actually are.
 *
 * This is the seam Phase 4's UI calls and where later phases slot in — Places
 * gap-filling (Phase 6) and contact enrichment (Phase 6.5) become extra stages
 * here, not changes to the source modules.
 */

import { resolveWebsiteStatuses } from "./check-website";
import {
  searchOverpass,
  type OverpassSearchOptions,
  type OverpassSearchResult,
} from "./overpass";
import type { CheckedLead, WebsiteStatus } from "./types";

/** Which stage a progress callback is reporting on. */
export type SearchStage = "geocoding" | "querying" | "checking";

export type FindLeadsOptions = OverpassSearchOptions & {
  /** Parallel website checks. Defaults to the checker's own default (8). */
  checkConcurrency?: number;
  /** Per-site timeout in ms. Defaults to the checker's default (5000). */
  checkTimeoutMs?: number;
  /**
   * Progress for the Phase 4 loading state. `total` is 0 for stages that aren't
   * countable ("geocoding", "querying").
   */
  onProgress?: (stage: SearchStage, completed: number, total: number) => void;
};

export type StatusCounts = Record<WebsiteStatus, number>;

export type FindLeadsResult = Omit<OverpassSearchResult, "leads"> & {
  leads: CheckedLead[];
  statusCounts: StatusCounts;
};

function countByStatus(leads: CheckedLead[]): StatusCounts {
  const counts: StatusCounts = {
    has_site: 0,
    no_site: 0,
    broken: 0,
    parked: 0,
    social_only: 0,
  };

  for (const lead of leads) counts[lead.websiteStatus] += 1;
  return counts;
}

/**
 * Runs a full lead search.
 *
 * Results come back in source order, not ranked — sorting and filtering by
 * status is the results view's job (Phase 4), and it needs the unsorted set to
 * offer more than one ordering.
 */
export async function findLeads(
  options: FindLeadsOptions,
): Promise<FindLeadsResult> {
  const { checkConcurrency, checkTimeoutMs, onProgress, ...searchOptions } =
    options;

  onProgress?.("geocoding", 0, 0);

  // Geocoding and the Overpass query both live in here; they are reported as one
  // "querying" stage because the geocode is a sub-second detail next to a query
  // that can take 30s.
  onProgress?.("querying", 0, 0);
  const found = await searchOverpass(searchOptions);

  const leads = await resolveWebsiteStatuses(found.leads, {
    concurrency: checkConcurrency,
    timeoutMs: checkTimeoutMs,
    signal: searchOptions.signal,
    onProgress: (completed, total) => onProgress?.("checking", completed, total),
  });

  // Listed field by field rather than spread-and-override, so `leads` is the
  // checked set and not accidentally the unchecked candidates.
  return {
    place: found.place,
    category: found.category,
    areaStrategy: found.areaStrategy,
    stats: found.stats,
    leads,
    statusCounts: countByStatus(leads),
  };
}
