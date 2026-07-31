/**
 * A failure in one of the upstream lead sources (geocoding, Overpass, Places).
 *
 * `message` is written to be safe to show a user verbatim — the Phase 7 error
 * states surface these directly, and `code` is what the UI branches on.
 */
export type LeadSourceErrorCode =
  /** The category input could not be turned into any OSM tag filter. */
  | "unknown_category"
  /** Nominatim was unreachable, rate-limited, or returned garbage. */
  | "geocode_unavailable"
  /** Nominatim worked but knows no such place. */
  | "location_not_found"
  /** Every Overpass endpoint was unreachable, rate-limited or timed out. */
  | "overpass_unavailable"
  /** Overpass answered, but rejected the query itself. */
  | "overpass_rejected";

export class LeadSourceError extends Error {
  readonly code: LeadSourceErrorCode;

  constructor(
    code: LeadSourceErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "LeadSourceError";
    this.code = code;
  }
}
