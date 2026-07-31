/**
 * Google Places API (New) — the optional enrichment source.
 *
 * Only ever reached with a key the user pasted into Settings, and only from the
 * server. leads-claude.md is explicit that no Google Maps/Search HTML is ever
 * scraped: this is the official API, called with the caller's own quota.
 *
 * Scope is deliberately narrow. Places is not a lead *source* here — Overpass
 * is. This module exists to answer one question per lead ("does this business
 * actually have a website?") and to fill in the rating/review data OSM does not
 * carry, which is what the quality filters need to stop being decorative.
 */

const PLACES_SEARCH_TEXT_URL =
  "https://places.googleapis.com/v1/places:searchText";

/** Places is a Google-run API on Google-run infrastructure; it is fast or down. */
const REQUEST_TIMEOUT_MS = 8_000;

/**
 * Fields requested when matching a lead.
 *
 * A field mask is mandatory on Places (New) and it is also the billing dial —
 * asking for fields nobody reads costs the user money on every call. This is
 * exactly what the enrichment writes back, nothing more.
 */
const MATCH_FIELD_MASK = [
  "places.id",
  "places.displayName",
  "places.formattedAddress",
  "places.location",
  "places.websiteUri",
  "places.rating",
  "places.userRatingCount",
  "places.nationalPhoneNumber",
  "places.internationalPhoneNumber",
].join(",");

/** Cheapest possible mask, for proving a key works without billing a real lookup. */
const VALIDATION_FIELD_MASK = "places.id";

/** How many candidates to score. Beyond a handful they are all wrong anyway. */
const MAX_CANDIDATES = 5;

/**
 * Search radius around the OSM coordinates, in metres.
 *
 * Wide enough to absorb the routine disagreement between an OSM node placed on a
 * building footprint and Google's rooftop pin, narrow enough that a text query
 * for "Smith Dental" doesn't pull in the Smith Dental two suburbs over.
 */
const LOCATION_BIAS_RADIUS_M = 800;

export type PlacesErrorCode =
  /** The key is missing, malformed, restricted, or Places is not enabled on it. */
  | "invalid_key"
  /** Quota exhausted or rate limited. */
  | "quota_exceeded"
  /** Network failure or timeout reaching Google. */
  | "unavailable"
  /** Google answered, but rejected the request itself. */
  | "rejected";

export class PlacesError extends Error {
  readonly code: PlacesErrorCode;

  constructor(
    code: PlacesErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "PlacesError";
    this.code = code;
  }
}

/** A Places result, flattened to the fields this app actually uses. */
export type PlaceMatch = {
  placeId: string;
  name: string;
  formattedAddress: string | null;
  /** Absent on a business with no site — which is the answer we are after. */
  websiteUri: string | null;
  rating: number | null;
  reviewCount: number | null;
  phone: string | null;
  lat: number | null;
  lng: number | null;
};

type RawPlace = {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  websiteUri?: string;
  rating?: number;
  userRatingCount?: number;
  nationalPhoneNumber?: string;
  internationalPhoneNumber?: string;
};

/**
 * `null` where a field is absent, rather than `undefined` — these land straight
 * in Postgres columns, and `undefined` in a PostgREST payload means "leave the
 * column alone", which is a different thing from "there is no value".
 */
function toPlaceMatch(raw: RawPlace): PlaceMatch | null {
  if (!raw.id) return null;

  return {
    placeId: raw.id,
    name: raw.displayName?.text ?? "",
    formattedAddress: raw.formattedAddress ?? null,
    websiteUri: raw.websiteUri ?? null,
    rating: typeof raw.rating === "number" ? raw.rating : null,
    reviewCount:
      typeof raw.userRatingCount === "number" ? raw.userRatingCount : null,
    // International form first: it carries the country code, which is what the
    // rest of the app already gets from OSM's `phone` tag.
    phone: raw.internationalPhoneNumber ?? raw.nationalPhoneNumber ?? null,
    lat: raw.location?.latitude ?? null,
    lng: raw.location?.longitude ?? null,
  };
}

/** Maps Google's HTTP status onto something the UI can say out loud. */
function toPlacesError(status: number, detail: string): PlacesError {
  if (status === 400 || status === 401 || status === 403) {
    return new PlacesError(
      "invalid_key",
      "Google rejected that API key. Check it is correct, that the Places API " +
        `(New) is enabled on the project, and that any key restrictions allow ` +
        `server-side calls. (${detail})`,
    );
  }

  if (status === 429) {
    return new PlacesError(
      "quota_exceeded",
      "The Google Places quota for that key is exhausted. Try again later or " +
        "raise the limit in the Google Cloud console.",
    );
  }

  if (status >= 500) {
    return new PlacesError(
      "unavailable",
      "Google Places is not responding right now. Try again in a moment.",
    );
  }

  return new PlacesError("rejected", `Google Places rejected the request: ${detail}`);
}

type SearchTextBody = {
  textQuery: string;
  maxResultCount: number;
  locationBias?: {
    circle: { center: { latitude: number; longitude: number }; radius: number };
  };
};

async function searchText(
  apiKey: string,
  body: SearchTextBody,
  fieldMask: string,
  signal?: AbortSignal,
): Promise<RawPlace[]> {
  const signals = [AbortSignal.timeout(REQUEST_TIMEOUT_MS)];
  if (signal) signals.push(signal);

  let response: Response;
  try {
    response = await fetch(PLACES_SEARCH_TEXT_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        // Header, not a query parameter: keys in URLs end up in access logs and
        // error reports.
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": fieldMask,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.any(signals),
      cache: "no-store",
    });
  } catch (cause) {
    throw new PlacesError(
      "unavailable",
      "Could not reach Google Places. Check the network and try again.",
      { cause },
    );
  }

  if (!response.ok) {
    // Google puts the useful part in `error.message`; the raw body is a fallback
    // for the shapes that don't match (an HTML error page from a proxy, say).
    const payload = (await response.json().catch(() => null)) as {
      error?: { message?: string; status?: string };
    } | null;

    throw toPlacesError(
      response.status,
      payload?.error?.message ?? `HTTP ${response.status}`,
    );
  }

  const payload = (await response.json().catch(() => null)) as {
    places?: RawPlace[];
  } | null;

  // Places omits `places` entirely on a zero-result search rather than sending
  // an empty array. Not an error — the business simply isn't in their index.
  return payload?.places ?? [];
}

/**
 * Proves a key is usable before it is stored.
 *
 * Uses the id-only field mask against a fixed, unambiguous query, which is the
 * cheapest call the API offers — enough to distinguish "this key works" from
 * "this key is a typo / Places isn't enabled / the restrictions block us", which
 * are otherwise only discovered later, mid-enrichment, on a page that has no
 * good way to explain them.
 *
 * @throws {PlacesError} when the key cannot be used.
 */
export async function verifyPlacesApiKey(
  apiKey: string,
  signal?: AbortSignal,
): Promise<void> {
  await searchText(
    apiKey,
    { textQuery: "Googleplex, Mountain View", maxResultCount: 1 },
    VALIDATION_FIELD_MASK,
    signal,
  );
}

export type PlaceLookupTarget = {
  name: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
};

/**
 * Finds the Places entry for a business already found in OSM.
 *
 * Returns null when nothing matches confidently. That is a real and common
 * answer — Places does not index everything, and a wrong match here is worse
 * than no match: it would overwrite a lead's status with another business's
 * website and send the user to pitch someone who already has one.
 */
export async function findPlaceForLead(
  apiKey: string,
  target: PlaceLookupTarget,
  signal?: AbortSignal,
): Promise<PlaceMatch | null> {
  const textQuery = [target.name, target.address].filter(Boolean).join(", ");
  if (!textQuery.trim()) return null;

  const body: SearchTextBody = {
    textQuery,
    maxResultCount: MAX_CANDIDATES,
  };

  if (target.lat !== null && target.lng !== null) {
    body.locationBias = {
      circle: {
        center: { latitude: target.lat, longitude: target.lng },
        radius: LOCATION_BIAS_RADIUS_M,
      },
    };
  }

  const raw = await searchText(apiKey, body, MATCH_FIELD_MASK, signal);

  const candidates = raw
    .map(toPlaceMatch)
    .filter((place): place is PlaceMatch => place !== null);

  return pickBestMatch(target, candidates);
}

// ---------------------------------------------------------------------------
// Matching
//
// Places ranks by its own relevance, which is tuned for a human typing into a
// search box and is happy to return *something* for a query with no real match.
// Everything below exists to second-guess that: a returned result is a candidate,
// not an answer.
// ---------------------------------------------------------------------------

/**
 * Beyond this, a same-named result is a different branch of the same chain, not
 * the business OSM has at these coordinates.
 */
const MAX_MATCH_DISTANCE_M = 300;

/** Inside this, a weaker name match is still believable — see `pickBestMatch`. */
const CLOSE_ENOUGH_DISTANCE_M = 75;

const STRONG_NAME_SIMILARITY = 0.6;
const NEARBY_NAME_SIMILARITY = 0.35;

/**
 * Words that carry no identifying signal, so "Smith Dental Clinic" and "Smith
 * Dental" don't get penalised for disagreeing about a suffix.
 */
const NAME_STOPWORDS = new Set([
  "the",
  "and",
  "of",
  "at",
  "for",
  "ltd",
  "limited",
  "llc",
  "inc",
  "incorporated",
  "co",
  "company",
  "corp",
  "plc",
  "gmbh",
  "bv",
  "pty",
]);

/**
 * Casefolds and strips diacritics and punctuation, so "Café Ubuntu" and "Cafe
 * Ubuntu" are the same name. Real OSM data disagrees with Google about accents
 * and ampersands constantly.
 */
function normalizeName(value: string): string[] {
  return value
    .normalize("NFD")
    // Combining diacritical marks, left behind by NFD decomposition. Written as
    // escapes because the literal characters are invisible in a source file.
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((token) => token.length > 0 && !NAME_STOPWORDS.has(token));
}

/**
 * Sørensen–Dice over token sets: `2 * shared / (|a| + |b|)`, in `0..1`.
 *
 * Token-set rather than character-level, because the differences that matter
 * here are whole words ("Dental" vs "Dental Surgery"), and character similarity
 * scores unrelated businesses with common letters far too generously.
 */
export function nameSimilarity(a: string, b: string): number {
  const left = new Set(normalizeName(a));
  const right = new Set(normalizeName(b));

  if (left.size === 0 || right.size === 0) return 0;

  let shared = 0;
  for (const token of left) {
    if (right.has(token)) shared += 1;
  }

  return (2 * shared) / (left.size + right.size);
}

const EARTH_RADIUS_M = 6_371_000;

/** Great-circle distance in metres. */
export function distanceMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;

  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;

  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Picks the candidate that is confidently the same business, or null.
 *
 * Two independent signals, and the bar on one drops only when the other is
 * strong: a name match alone is not enough (chains), and proximity alone is not
 * enough (a strip mall is a dozen businesses inside 50 metres).
 *
 * Exported for `scripts/places-smoke.ts`, which exercises the thresholds against
 * fixtures rather than the live API.
 */
export function pickBestMatch(
  target: PlaceLookupTarget,
  candidates: PlaceMatch[],
): PlaceMatch | null {
  const hasTargetCoords = target.lat !== null && target.lng !== null;

  let best: { place: PlaceMatch; score: number } | null = null;

  for (const place of candidates) {
    const similarity = nameSimilarity(target.name, place.name);

    let distance: number | null = null;
    if (hasTargetCoords && place.lat !== null && place.lng !== null) {
      distance = distanceMeters(
        { lat: target.lat as number, lng: target.lng as number },
        { lat: place.lat, lng: place.lng },
      );

      if (distance > MAX_MATCH_DISTANCE_M) continue;
    }

    const nearby = distance !== null && distance <= CLOSE_ENOUGH_DISTANCE_M;
    const threshold = nearby ? NEARBY_NAME_SIMILARITY : STRONG_NAME_SIMILARITY;

    if (similarity < threshold) continue;

    // Rank on name first; distance only separates otherwise-equal names. A
    // slightly closer pin does not make "Bob's Diner" a better match for
    // "Bob's Barbers" than the exact-name result 100m further out.
    const score = similarity - (distance ?? MAX_MATCH_DISTANCE_M) / 100_000;

    if (!best || score > best.score) {
      best = { place, score };
    }
  }

  return best?.place ?? null;
}
