/**
 * Domain types for the lead pipeline.
 *
 * The string unions mirror the Postgres enums in
 * `supabase/migrations/20260729120000_init_schema.sql` exactly — if one changes,
 * change both.
 */

export type WebsiteStatus =
  | "has_site"
  | "no_site"
  | "broken"
  | "parked"
  /** Only web presence is a social page — a prospect, not a site. */
  | "social_only";

/** Set if and only if `websiteStatus` is `social_only` (enforced by a CHECK). */
export type SocialPlatform = "facebook" | "instagram" | "linkedin" | "other";

export type OutreachStatus = "not_contacted" | "emailed" | "dm_sent" | "replied";

export type LeadSource = "osm" | "google_places";

export type EmailConfidence = "direct" | "contact_form" | "none" | "not_checked";

export type EmailSource = "places_api" | "site_scrape";

/**
 * A lead as a data source can produce it — camelCase mirror of the
 * `public.leads` columns a source is able to fill on its own.
 *
 * Deliberately stops short of the email columns: those are only ever set by the
 * Phase 6.5 contact enrichment step, so a source has nothing to say about them.
 */
export type LeadCandidate = {
  source: LeadSource;
  /** Stable upstream id: `'<type>/<id>'` for OSM, `place_id` for Places. */
  sourceId: string;
  name: string;
  address: string | null;
  phone: string | null;
  category: string | null;
  websiteUrl: string | null;
  /**
   * `'no_site'` when the source carries no website at all — that verdict needs
   * no network call, so it is safe to make here.
   *
   * `null` means "there is a `websiteUrl`, but whether it actually resolves is
   * still unknown". The Phase 3 checker turns that into `has_site`, `broken` or
   * `parked`; nothing should be written to `leads.website_status` while it is
   * still null.
   */
  websiteStatus: Extract<WebsiteStatus, "no_site"> | null;
  lat: number | null;
  lng: number | null;
  /**
   * OSM carries neither of these reliably, so the Overpass source always leaves
   * them null — see "Rating filter behavior" in leads-claude.md. Populated by
   * Google Places enrichment in Phase 6.
   */
  rating: number | null;
  reviewCount: number | null;
};

/**
 * A lead whose website has been through the Phase 3 check, so its status is
 * settled and it is safe to write to `leads`.
 */
export type CheckedLead = Omit<LeadCandidate, "websiteStatus"> & {
  websiteStatus: WebsiteStatus;
  /** Non-null exactly when `websiteStatus` is `social_only`. */
  socialPlatform: SocialPlatform | null;
};
