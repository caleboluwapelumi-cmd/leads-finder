/**
 * URL parameter handling shared by /results and /leads.
 *
 * Both views are driven entirely by the query string, so a filtered table is a
 * real URL — shareable, bookmarkable, and back-button friendly.
 */

import { isWebsiteStatus } from "@/lib/leads/status";
import type { WebsiteStatus } from "@/lib/leads/types";

export type RawParams = Record<string, string | string[] | undefined>;

/** `searchParams` values can arrive repeated; take the first. */
export function firstValue(
  value: string | string[] | undefined,
): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export function parseNumber(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Accepts `?status=no_site,broken` and `?status=no_site&status=broken`.
 * Unknown values are dropped rather than trusted.
 */
export function parseStatuses(
  value: string | string[] | undefined,
): WebsiteStatus[] {
  const raw = Array.isArray(value) ? value : value ? [value] : [];
  const flattened = raw.flatMap((entry) => entry.split(","));
  return [...new Set(flattened.map((entry) => entry.trim()))].filter(
    isWebsiteStatus,
  );
}

export const SORT_OPTIONS = [
  { value: "prospects", label: "Best prospects" },
  { value: "name", label: "Name" },
] as const;

export type SortValue = (typeof SORT_OPTIONS)[number]["value"];

export function resolveSort(params: RawParams): SortValue {
  return firstValue(params.sort) === "name" ? "name" : "prospects";
}

/** Rebuilds the current URL with some params replaced; `null` removes one. */
export function buildHref(
  basePath: string,
  params: RawParams,
  overrides: Record<string, string | null>,
): string {
  const next = new URLSearchParams();

  for (const [key, value] of Object.entries(params)) {
    const single = firstValue(value);
    if (single) next.set(key, single);
  }

  for (const [key, value] of Object.entries(overrides)) {
    if (value === null) next.delete(key);
    else next.set(key, value);
  }

  const query = next.toString();
  return query ? `${basePath}?${query}` : basePath;
}
