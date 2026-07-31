/**
 * Presentation metadata for the status enums.
 *
 * Lives in `lib` rather than next to a component because the ordering is a
 * product decision, not a styling one — "which leads are worth pitching" is the
 * whole point of the tool, and the results table, the CSV export (Phase 5) and
 * the smoke scripts should all agree on it.
 */

import type { OutreachStatus, WebsiteStatus } from "./types";

/**
 * Best prospects first. A business with no site at all is the strongest pitch;
 * one with a working site is the weakest and sinks to the bottom.
 */
export const WEBSITE_STATUS_ORDER: WebsiteStatus[] = [
  "no_site",
  "broken",
  "parked",
  "social_only",
  "has_site",
];

export const WEBSITE_STATUS_LABELS: Record<WebsiteStatus, string> = {
  no_site: "No website",
  broken: "Broken",
  parked: "Parked domain",
  social_only: "Social only",
  has_site: "Has website",
};

/** One-line explanation of what each verdict means, for the filter UI. */
export const WEBSITE_STATUS_HINTS: Record<WebsiteStatus, string> = {
  no_site: "No website listed anywhere in the source data",
  broken: "Website is listed but does not load",
  parked: "Domain is registered but shows a parking or for-sale page",
  social_only: "Only web presence is a social media page",
  has_site: "Working website — lowest priority",
};

export const OUTREACH_STATUS_ORDER: OutreachStatus[] = [
  "not_contacted",
  "emailed",
  "dm_sent",
  "replied",
];

export const OUTREACH_STATUS_LABELS: Record<OutreachStatus, string> = {
  not_contacted: "Not contacted",
  emailed: "Emailed",
  dm_sent: "DM sent",
  replied: "Replied",
};

const WEBSITE_STATUS_SET = new Set<string>(WEBSITE_STATUS_ORDER);
const OUTREACH_STATUS_SET = new Set<string>(OUTREACH_STATUS_ORDER);

/** Narrows untrusted input (a URL param, a form field) to a real status. */
export function isWebsiteStatus(value: unknown): value is WebsiteStatus {
  return typeof value === "string" && WEBSITE_STATUS_SET.has(value);
}

export function isOutreachStatus(value: unknown): value is OutreachStatus {
  return typeof value === "string" && OUTREACH_STATUS_SET.has(value);
}

/** Prospect value, then name — so equal-status rows have a stable order. */
export function compareByProspectValue(
  a: { website_status: WebsiteStatus; name: string },
  b: { website_status: WebsiteStatus; name: string },
): number {
  const byStatus =
    WEBSITE_STATUS_ORDER.indexOf(a.website_status) -
    WEBSITE_STATUS_ORDER.indexOf(b.website_status);

  return byStatus !== 0 ? byStatus : a.name.localeCompare(b.name);
}
