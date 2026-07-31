/**
 * Overpass API (OpenStreetMap) — the primary lead source.
 *
 * Free, keyless, and the only sanctioned way to get this data in bulk (see
 * "Do NOT build" in leads-claude.md). Flow is: geocode the location, build an
 * Overpass QL query from the category's OSM tags, map the returned elements onto
 * the `leads` schema shape.
 *
 * Deliberately knows nothing about Supabase or React — it takes strings and
 * returns plain objects, so a future tier/credit system can wrap it without
 * touching this file.
 */

import { deriveCategory, resolveCategory, type ResolvedCategory } from "./categories";
import { leadsUserAgent, overpassEndpoints } from "./config";
import { LeadSourceError } from "./errors";
import { geocodeLocation, type GeocodedPlace } from "./geocode";
import type { LeadCandidate } from "./types";

/** Cap on elements Overpass will print. Roughly a screenful of leads x5. */
const DEFAULT_LIMIT = 200;

/** Server-side budget, declared inside the query so Overpass aborts itself. */
const QUERY_TIMEOUT_SECONDS = 60;

/** Our own budget. Must exceed QUERY_TIMEOUT_SECONDS or we abort a live query. */
const FETCH_TIMEOUT_MS = 90_000;

/** HTTP statuses worth retrying on a mirror rather than failing outright. */
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);

/**
 * Pause before the final retry pass at the primary endpoint.
 *
 * Measured behaviour: the same query against overpass-api.de came back in 2.9s,
 * 7.9s and 26.6s within a minute of each other, and returned 504 in between.
 * Those 504s are gateway timeouts under load, not a rejection of the query — so
 * one delayed retry converts a lot of hard failures into slow successes.
 *
 * This is resilience, not politeness: outbound rate limiting and debouncing
 * repeated searches is Phase 7's job.
 */
const RETRY_DELAY_MS = 2_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export type OverpassSearchOptions = {
  /** Free-text location, e.g. "Austin, TX". */
  location: string;
  /** Free-text category, e.g. "dentists". Resolved via `resolveCategory`. */
  category: string;
  /** Max elements to request from Overpass. Defaults to 200. */
  limit?: number;
  signal?: AbortSignal;
};

/**
 * How the search area was expressed to Overpass. `area` is the precise
 * administrative boundary; `bbox` is the rectangle around it, which reaches
 * slightly beyond the town line.
 */
export type AreaStrategy = "area" | "bbox";

export type OverpassSearchResult = {
  place: GeocodedPlace;
  category: ResolvedCategory;
  areaStrategy: AreaStrategy;
  leads: LeadCandidate[];
  stats: {
    /** Elements Overpass returned. */
    returned: number;
    /** Dropped for having no name — an unnamed POI is not a pitchable lead. */
    unnamed: number;
    /** Folded into another lead as the same business mapped twice. */
    merged: number;
    /** Leads actually produced. */
    mapped: number;
  };
};

type OverpassElement = {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat?: number; lon?: number };
  tags?: Record<string, string>;
};

type OverpassResponse = {
  elements?: OverpassElement[];
  remark?: string;
};

// ---------------------------------------------------------------------------
// Query building
// ---------------------------------------------------------------------------

type AreaFilter =
  | { kind: "area"; id: number }
  | { kind: "bbox"; bbox: [number, number, number, number] };

/**
 * Overpass QL has no parameter binding, so tag tokens are interpolated into the
 * query string. Everything reaching here has already been through
 * `resolveCategory` (which slugifies, or validates a literal selector), but this
 * is the point where a mistake would become query injection — so re-check rather
 * than trust the caller.
 */
function assertTagToken(token: string): string {
  if (!/^[A-Za-z0-9_:-]+$/.test(token)) {
    throw new LeadSourceError(
      "unknown_category",
      "That category contains characters that can't be used in a search.",
    );
  }
  return token;
}

function buildQuery(tags: string[], area: AreaFilter, limit: number): string {
  const preamble = area.kind === "area" ? `area(${area.id})->.searchArea;\n` : "";
  const scope =
    area.kind === "area" ? "(area.searchArea)" : `(${area.bbox.join(",")})`;

  const statements = tags
    .map((tag) => {
      const [key, value] = tag.split("=");
      // `nwr` matches nodes, ways and relations in one statement — the same
      // business can be mapped as a POI node, a building outline, or a
      // multipolygon, and we want it whichever way the local mapper chose.
      return `  nwr["${assertTagToken(key)}"="${assertTagToken(value)}"]${scope};`;
    })
    .join("\n");

  // `out tags center` gives tags plus a single representative coordinate, so
  // ways and relations come back with a usable lat/lng without downloading
  // their full geometry.
  return `[out:json][timeout:${QUERY_TIMEOUT_SECONDS}];
${preamble}(
${statements}
);
out tags center ${limit};`;
}

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

async function runQuery(
  query: string,
  signal?: AbortSignal,
): Promise<OverpassElement[]> {
  const endpoints = overpassEndpoints();
  // Each endpoint once, then one more go at the primary — see RETRY_DELAY_MS.
  const attempts = [...endpoints, endpoints[0]];

  // Every attempt's reason for failing, not just the last — when a search dies
  // it matters whether both mirrors timed out or one rate-limited us.
  const failures: string[] = [];

  for (const [index, endpoint] of attempts.entries()) {
    if (index >= endpoints.length) {
      await sleep(RETRY_DELAY_MS);
      if (signal?.aborted) break;
    }

    const signals = [AbortSignal.timeout(FETCH_TIMEOUT_MS)];
    if (signal) signals.push(signal);

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": leadsUserAgent(),
          Accept: "application/json",
        },
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.any(signals),
        cache: "no-store",
      });

      // A 400 means the query itself is malformed. Every mirror will reject it
      // identically, so retrying is pointless and hides a real bug.
      if (response.status === 400) {
        throw new LeadSourceError(
          "overpass_rejected",
          "The search query was rejected by Overpass. This is a bug — please report the category used.",
        );
      }

      if (!response.ok) {
        failures.push(`${endpoint} returned ${response.status}`);
        if (!RETRYABLE_STATUSES.has(response.status)) break;
        continue;
      }

      const json = (await response.json()) as OverpassResponse;

      // Overrun queries come back as HTTP 200 with an explanatory `remark` and
      // a partial (or empty) element list — treating that as success would
      // silently under-report leads.
      if (json.remark && /error|timed out|out of memory/i.test(json.remark)) {
        throw new LeadSourceError(
          "overpass_rejected",
          `Overpass could not finish this search: ${json.remark}`,
        );
      }

      return json.elements ?? [];
    } catch (cause) {
      if (cause instanceof LeadSourceError) throw cause;
      // A caller-cancelled search is not an endpoint failure — don't burn the
      // mirror retrying something nobody is waiting for.
      if (signal?.aborted) throw cause;
      const reason = cause instanceof Error ? cause.message : String(cause);
      failures.push(`${endpoint}: ${reason}`);
    }
  }

  throw new LeadSourceError(
    "overpass_unavailable",
    "The OpenStreetMap data service is busy or unreachable. Wait a minute and try again.",
    { cause: failures.join("; ") },
  );
}

// ---------------------------------------------------------------------------
// Tag mapping
// ---------------------------------------------------------------------------

const NAME_KEYS = ["name", "name:en", "official_name", "brand"];
const PHONE_KEYS = [
  "phone",
  "contact:phone",
  "telephone",
  "contact:mobile",
  "phone:mobile",
];
// Only keys that mean "this business's own website". Deliberately excludes
// `contact:facebook` and friends: a business whose only web presence is a social
// page is a prime lead, not a lead with a website.
const WEBSITE_KEYS = ["website", "contact:website", "url", "contact:url"];

/** OSM multi-values are semicolon-separated; take the first and tidy it. */
function firstTagValue(
  tags: Record<string, string>,
  keys: string[],
): string | null {
  for (const key of keys) {
    const value = tags[key]?.split(";")[0]?.trim();
    if (value) return value;
  }
  return null;
}

/**
 * Normalises an OSM website value into an absolute URL, or null if it isn't one.
 *
 * OSM website tags are hand-typed and frequently missing a scheme
 * ("example.com") or holding something that isn't a website at all
 * ("see facebook", a phone number).
 */
function normalizeWebsite(raw: string | null): string | null {
  if (!raw) return null;

  const trimmed = raw.trim();
  if (!trimmed || /^(mailto|tel|fax):/i.test(trimmed)) return null;

  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  try {
    const url = new URL(withScheme);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    // Anything without a dotted hostname is a typo, not a domain.
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function buildAddress(tags: Record<string, string>): string | null {
  const street = tags["addr:street"];
  const houseNumber = tags["addr:housenumber"];

  const line =
    [houseNumber, street].filter(Boolean).join(" ") ||
    tags["addr:full"] ||
    tags["addr:place"] ||
    null;

  const unit = tags["addr:unit"];
  const city = tags["addr:city"] ?? tags["addr:suburb"] ?? tags["addr:town"];
  const region =
    tags["addr:state"] ?? tags["addr:province"] ?? tags["addr:county"];
  const postcode = tags["addr:postcode"];

  const parts = [
    line,
    // Only meaningful alongside a street line. On its own, `addr:unit=8` renders
    // as the address "Unit 8", which reads like a bug rather than a partial
    // record — and some OSM entries carry nothing but a unit.
    line && unit ? `Unit ${unit}` : null,
    city,
    [region, postcode].filter(Boolean).join(" ") || null,
  ].filter(Boolean);

  return parts.length > 0 ? parts.join(", ") : null;
}

function coordinatesOf(element: OverpassElement): {
  lat: number | null;
  lng: number | null;
} {
  // Nodes carry lat/lon directly; ways and relations get `center` from the
  // `out ... center` modifier.
  const lat = element.lat ?? element.center?.lat;
  const lng = element.lon ?? element.center?.lon;

  return {
    lat: typeof lat === "number" ? lat : null,
    lng: typeof lng === "number" ? lng : null,
  };
}

/** Returns null for elements that can't become a usable lead. */
function mapElement(element: OverpassElement): LeadCandidate | null {
  const tags = element.tags;
  if (!tags) return null;

  const name = firstTagValue(tags, NAME_KEYS);
  if (!name) return null;

  const websiteUrl = normalizeWebsite(firstTagValue(tags, WEBSITE_KEYS));
  const { lat, lng } = coordinatesOf(element);

  return {
    source: "osm",
    sourceId: `${element.type}/${element.id}`,
    name,
    address: buildAddress(tags),
    phone: firstTagValue(tags, PHONE_KEYS),
    category: deriveCategory(tags),
    websiteUrl,
    // No website tag is a verdict we can reach without a network call. A URL
    // that exists still has to survive the Phase 3 live check before it counts
    // as `has_site`, so its status stays unknown here.
    websiteStatus: websiteUrl ? null : "no_site",
    lat,
    lng,
    // OSM doesn't reliably carry either — Phase 6 Places enrichment fills them.
    rating: null,
    reviewCount: null,
  };
}

/**
 * Same-business key: normalised name plus a ~100m coordinate cell.
 *
 * One business is often mapped twice — a POI node *and* the building way around
 * it — which would otherwise become two leads with different `source_id`s and
 * two outreach messages to the same dentist. Grid cells mean two points either
 * side of a boundary can still escape, so this is best-effort, not exact.
 */
function dedupKey(lead: LeadCandidate): string {
  const name = lead.name.toLowerCase().replace(/[^a-z0-9]/g, "");
  const cell =
    lead.lat !== null && lead.lng !== null
      ? `${lead.lat.toFixed(3)},${lead.lng.toFixed(3)}`
      : "no-coords";
  return `${name}@${cell}`;
}

/** Keeps `kept`'s identity, backfilling any field it is missing from `extra`. */
function mergeLeads(kept: LeadCandidate, extra: LeadCandidate): LeadCandidate {
  const websiteUrl = kept.websiteUrl ?? extra.websiteUrl;

  return {
    ...kept,
    address: kept.address ?? extra.address,
    phone: kept.phone ?? extra.phone,
    category: kept.category ?? extra.category,
    websiteUrl,
    websiteStatus: websiteUrl ? null : "no_site",
    lat: kept.lat ?? extra.lat,
    lng: kept.lng ?? extra.lng,
  };
}

function mapElements(elements: OverpassElement[]) {
  const byKey = new Map<string, LeadCandidate>();
  let unnamed = 0;
  let merged = 0;

  for (const element of elements) {
    const lead = mapElement(element);
    if (!lead) {
      unnamed += 1;
      continue;
    }

    const key = dedupKey(lead);
    const existing = byKey.get(key);

    if (existing) {
      // Overpass prints nodes before ways before relations, so the incumbent is
      // the more precisely mapped object — keep its id and enrich it.
      byKey.set(key, mergeLeads(existing, lead));
      merged += 1;
    } else {
      byKey.set(key, lead);
    }
  }

  return { leads: [...byKey.values()], unnamed, merged };
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

/**
 * Finds businesses of a given category in a given place.
 *
 * Prefers OSM's administrative boundary for the location and falls back to its
 * bounding box, because Overpass only derives areas for boundary and place
 * polygons — and an area that doesn't exist returns zero elements, which is
 * indistinguishable from a genuinely empty search.
 *
 * @throws {LeadSourceError} for an unresolvable category or location, or when
 * Overpass is unavailable.
 */
export async function searchOverpass(
  options: OverpassSearchOptions,
): Promise<OverpassSearchResult> {
  const { location, category, limit = DEFAULT_LIMIT, signal } = options;

  const resolved = resolveCategory(category);
  const place = await geocodeLocation(location, { signal });

  let areaStrategy: AreaStrategy = place.areaId === null ? "bbox" : "area";

  const query = (area: AreaFilter) => buildQuery(resolved.tags, area, limit);

  let elements =
    place.areaId === null
      ? await runQuery(query({ kind: "bbox", bbox: place.bbox }), signal)
      : await runQuery(query({ kind: "area", id: place.areaId }), signal);

  if (areaStrategy === "area" && elements.length === 0) {
    // Either no area exists for this boundary, or the town really has none of
    // these businesses. One extra request settles it, and the bbox result is a
    // superset — so a wasted retry costs a request, while skipping it would
    // cost the whole search.
    areaStrategy = "bbox";
    elements = await runQuery(query({ kind: "bbox", bbox: place.bbox }), signal);
  }

  const { leads, unnamed, merged } = mapElements(elements);

  return {
    place,
    category: resolved,
    areaStrategy,
    leads,
    stats: {
      returned: elements.length,
      unnamed,
      merged,
      mapped: leads.length,
    },
  };
}
