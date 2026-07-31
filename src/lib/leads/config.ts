/**
 * Shared HTTP config for the OSM-family APIs.
 *
 * Both Nominatim and Overpass run on donated infrastructure and their usage
 * policies ask callers to identify themselves with a real User-Agent, so they
 * can throttle a specific misbehaving client instead of blocking a whole IP
 * range. Set `LEADS_USER_AGENT` to something with a contact address in it
 * before running anything at volume.
 */

const DEFAULT_USER_AGENT = "leads-finder/0.1 (internal prospecting tool)";

const DEFAULT_NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";

/**
 * Tried in order. The main instance is the one with the usage policy, so it
 * goes first; the mirror only gets hit when the main one is rate-limiting or
 * down. This is failover for a single busy moment; keeping our own call volume
 * reasonable in the first place is `rate-limit.ts`.
 */
const DEFAULT_OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

export function leadsUserAgent(): string {
  return process.env.LEADS_USER_AGENT?.trim() || DEFAULT_USER_AGENT;
}

export function nominatimUrl(): string {
  return process.env.NOMINATIM_API_URL?.trim() || DEFAULT_NOMINATIM_URL;
}

export function overpassEndpoints(): string[] {
  const configured = process.env.OVERPASS_API_URL?.trim();
  return configured ? [configured] : [...DEFAULT_OVERPASS_ENDPOINTS];
}
