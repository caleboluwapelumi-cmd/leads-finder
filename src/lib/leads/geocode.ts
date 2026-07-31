/**
 * Location string -> coordinates, via Nominatim (the OpenStreetMap geocoder).
 *
 * Nominatim rather than Google Geocoding because it is free, keyless, and — more
 * usefully — returns the *same* OSM object ids that Overpass indexes, so a city
 * lookup here can be handed to Overpass as a precise administrative boundary
 * instead of a rectangle.
 */

import { leadsUserAgent, nominatimUrl } from "./config";
import { LeadSourceError } from "./errors";
import { throttleNominatim } from "./rate-limit";

/**
 * Ambiguous queries are slow here — "Portland, OR" measured ~7s against the
 * public instance, because Nominatim has to rank every Portland on earth. A 10s
 * ceiling failed those intermittently, so leave real headroom: this is one
 * request in front of an Overpass query that itself takes 10-30s.
 */
const GEOCODE_TIMEOUT_MS = 20_000;

export type GeocodedPlace = {
  /** Nominatim's full label, e.g. "Austin, Travis County, Texas, United States". */
  displayName: string;
  lat: number;
  lng: number;
  /** `[south, west, north, east]` — already in the order Overpass wants. */
  bbox: [number, number, number, number];
  /**
   * Overpass area id for this place, or null if the match is a point (a node has
   * no extent, so there is no area to query).
   *
   * Overpass keeps a derived "areas" dataset built from boundary and place
   * polygons, keyed by an offset OSM id. Not every way/relation has one, so a
   * non-null id here is a candidate, not a guarantee — see the fallback in
   * `overpass.ts`.
   */
  areaId: number | null;
};

type NominatimResult = {
  osm_type?: string;
  osm_id?: number;
  lat?: string;
  lon?: string;
  display_name?: string;
  boundingbox?: [string, string, string, string];
};

/** Overpass's id offsets for its derived areas dataset. */
const AREA_ID_OFFSET: Record<string, number> = {
  relation: 3_600_000_000,
  way: 2_400_000_000,
};

function toAreaId(result: NominatimResult): number | null {
  const offset = result.osm_type ? AREA_ID_OFFSET[result.osm_type] : undefined;
  if (offset === undefined || typeof result.osm_id !== "number") return null;
  return offset + result.osm_id;
}

function toBbox(
  result: NominatimResult,
  lat: number,
  lng: number,
): [number, number, number, number] {
  // Nominatim returns [south, north, west, east] as strings; Overpass bbox
  // filters take (south, west, north, east). Note the reordering.
  const parsed = result.boundingbox?.map(Number);
  if (parsed?.length === 4 && parsed.every(Number.isFinite)) {
    const [south, north, west, east] = parsed;
    return [south, west, north, east];
  }

  // No bounding box (rare — happens on some point results). Fall back to a
  // ~5km box around the point so the caller always has a usable extent.
  const pad = 0.05;
  return [lat - pad, lng - pad, lat + pad, lng + pad];
}

/**
 * Geocodes a free-text location.
 *
 * @throws {LeadSourceError} `location_not_found` when Nominatim knows no such
 * place, or `geocode_unavailable` when Nominatim itself fails.
 */
export async function geocodeLocation(
  location: string,
  options: { signal?: AbortSignal } = {},
): Promise<GeocodedPlace> {
  const query = location.trim();
  if (!query) {
    throw new LeadSourceError(
      "location_not_found",
      "Enter a location, for example “Austin, TX”.",
    );
  }

  const url = new URL(nominatimUrl());
  url.searchParams.set("q", query);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "1");

  let response: Response;
  try {
    // Nominatim allows one request per second per client, so overlapping
    // searches queue here. The timeout is started inside the callback, once this
    // call is actually at the front — otherwise time spent waiting for the
    // queue would eat into the request's own budget.
    response = await throttleNominatim(() => {
      const signals = [AbortSignal.timeout(GEOCODE_TIMEOUT_MS)];
      if (options.signal) signals.push(options.signal);

      return fetch(url, {
        headers: { "User-Agent": leadsUserAgent(), Accept: "application/json" },
        signal: AbortSignal.any(signals),
        cache: "no-store",
      });
    });
  } catch (cause) {
    throw new LeadSourceError(
      "geocode_unavailable",
      "Could not reach the location lookup service. Try again in a moment.",
      { cause },
    );
  }

  if (!response.ok) {
    throw new LeadSourceError(
      "geocode_unavailable",
      `The location lookup service returned an error (${response.status}). Try again in a moment.`,
    );
  }

  let results: unknown;
  try {
    results = await response.json();
  } catch (cause) {
    throw new LeadSourceError(
      "geocode_unavailable",
      "The location lookup service returned an unreadable response.",
      { cause },
    );
  }

  const first = Array.isArray(results) ? (results[0] as NominatimResult | undefined) : undefined;
  const lat = Number(first?.lat);
  const lng = Number(first?.lon);

  if (!first || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw new LeadSourceError(
      "location_not_found",
      `Could not find “${query}”. Try adding a state or country, e.g. “Austin, TX”.`,
    );
  }

  return {
    displayName: first.display_name ?? query,
    lat,
    lng,
    bbox: toBbox(first, lat, lng),
    areaId: toAreaId(first),
  };
}
