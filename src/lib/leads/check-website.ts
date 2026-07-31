/**
 * Live website status checking — the actual product differentiator.
 *
 * Cheap prospecting tools trust the raw "no website" field in whatever directory
 * they scraped and are wrong a lot. This module resolves what a URL really is:
 * a working site, a dead one, a domain parking page, or a social profile
 * masquerading as a website.
 *
 * Two failure modes matter, and they are not symmetric. A false `broken` means
 * pitching a rebuild to someone whose site is fine — embarrassing, and it burns
 * the lead. A false `has_site` just means a missed prospect. So where a signal is
 * ambiguous, this leans toward "the site is fine" and says why in `reason`.
 */

import { leadsUserAgent } from "./config";
import { mapWithConcurrency } from "./concurrency";
import type {
  CheckedLead,
  LeadCandidate,
  SocialPlatform,
  WebsiteStatus,
} from "./types";

/** Per-request budget. Slow sites are common; 5s is the spec'd ceiling. */
const DEFAULT_TIMEOUT_MS = 5_000;

/**
 * How much of a page body to read before giving up on parking detection.
 * Parking pages are tiny and put their markers in the first screenful; real
 * sites can be megabytes, and we cancel the stream rather than download them.
 */
const MAX_BODY_BYTES = 64 * 1024;

/** Default parallelism for a batch. Polite to us, fast enough for ~40 leads. */
const DEFAULT_CONCURRENCY = 8;

/**
 * Domains where a "page" stands in for a website.
 *
 * Deliberately excludes hosted site builders — `godaddysites.com`,
 * `business.site`, `wixsite.com`, `square.site` and friends are real websites,
 * however basic, and their owners are a much weaker pitch than someone running
 * their whole business off a Facebook page.
 */
const SOCIAL_DOMAINS: Record<string, SocialPlatform> = {
  "facebook.com": "facebook",
  "fb.com": "facebook",
  "fb.me": "facebook",
  "instagram.com": "instagram",
  "instagr.am": "instagram",
  "linkedin.com": "linkedin",
  "lnkd.in": "linkedin",
  "x.com": "other",
  "twitter.com": "other",
  "tiktok.com": "other",
  "youtube.com": "other",
  "youtu.be": "other",
  "t.me": "other",
  "wa.me": "other",
  "linktr.ee": "other",
  "pinterest.com": "other",
  "nextdoor.com": "other",
  "vk.com": "other",
};

/**
 * Domain marketplaces and parking providers. A redirect ending up here is
 * conclusive — no body inspection needed.
 *
 * Note `parked-content.godaddy.com` rather than `godaddy.com`: GoDaddy is also a
 * legitimate host, and `godaddysites.com` is their site builder.
 */
const PARKING_HOSTS = [
  "sedo.com",
  "sedoparking.com",
  "afternic.com",
  "dan.com",
  "hugedomains.com",
  "parkingcrew.net",
  "bodis.com",
  "above.com",
  "sav.com",
  "domainmarket.com",
  "buydomains.com",
  "cashparking.com",
  "parked.com",
  "undeveloped.com",
  "brandbucket.com",
  "parked-content.godaddy.com",
  "registrar-servers.com",
];

/**
 * Text that only appears on a parking or for-sale page.
 *
 * Kept to unambiguous phrases. "coming soon" and "under construction" are
 * excluded on purpose: they are ambiguous, common on real sites mid-redesign,
 * and there is no status for them.
 */
const PARKED_BODY_MARKERS = [
  "this domain is for sale",
  "domain is for sale",
  "domain for sale",
  "buy this domain",
  "this domain has expired",
  "domain has expired",
  "inquire about this domain",
  "make an offer on this domain",
  "this web page is parked",
  "this website is parked",
  "this site is parked",
  "parked free, courtesy of",
  "domain parking",
  "the domain you are looking for is for sale",
];

/**
 * Finds a client-side redirect — `location.href = ...`, `location.replace(...)`,
 * or a `<meta http-equiv="refresh">`.
 *
 * Needed because the big parking providers (ParkingCrew, Bodis, Sedo) serve a
 * near-empty page whose entire content is a script redirecting to a lander. No
 * marker text renders server-side and `fetch` does not run scripts, so without
 * this such a domain looks like a healthy 200. Observed in the wild on
 * `hairsalon.net`:
 *
 *   <html><head><script>window.onload=function(){
 *     window.location.href="/lander"}</script></head></html>
 */
const CLIENT_REDIRECT_PATTERN =
  /(?:location\s*\.\s*(?:href|replace)\s*[=(]|content\s*=\s*["']\s*\d+\s*;\s*url\s*=)\s*["']?([^"'\s>)]+)/i;

/**
 * `/lander` is the conventional parking landing path across providers. Matched at
 * a path boundary so a real page at `/landers-end` isn't caught.
 */
const PARKED_LANDER_PATH = /^\/lander(?:[/?#]|$)/i;

/**
 * Statuses meaning "something is serving this domain, it just won't talk to a
 * server-side client". Cloudflare and friends routinely answer non-browser
 * requests with 403 or 429, and plenty of healthy small-business sites sit
 * behind them — calling those `broken` is the false positive that matters most.
 */
const BLOCKED_BUT_ALIVE_STATUSES = new Set([401, 403, 405, 429]);

/**
 * Failures worth exactly one retry.
 *
 * Both turned up as artifacts of batch load rather than real outages: a 40-lead
 * batch at concurrency 8 returned `broken` for sites that answer 200 in ~2s when
 * checked on their own (castledental.com among them). Several leads often share a
 * host too — three Castle Dental branches in one Austin search — so a busy batch
 * can trip a host's own rate limiting.
 *
 * DNS and HTTP status failures are definitive and never retried.
 */
const TRANSIENT_FAILURE_REASONS = new Set(["timeout", "connection_reset"]);

/** Small pause before the retry, so it isn't just the same burst again. */
const RETRY_DELAY_MS = 300;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export type WebsiteCheckStatus = Extract<
  WebsiteStatus,
  "has_site" | "broken" | "parked" | "social_only"
>;

export type WebsiteCheck = {
  status: WebsiteCheckStatus;
  /** Non-null exactly when `status` is `social_only`. */
  socialPlatform: SocialPlatform | null;
  /** Final HTTP status, or null if the request never got a response. */
  httpStatus: number | null;
  /** URL after redirects — where the domain actually ends up. */
  finalUrl: string | null;
  /** Short slug explaining the verdict, e.g. `dns_failure`, `social:facebook`. */
  reason: string;
};

/** Strips `www.` and lowercases, so host comparisons are apples to apples. */
function normalizeHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, "");
}

function matchesDomain(hostname: string, domain: string): boolean {
  const host = normalizeHost(hostname);
  return host === domain || host.endsWith(`.${domain}`);
}

/** Returns the platform if this host is a social network, else null. */
export function detectSocialPlatform(hostname: string): SocialPlatform | null {
  for (const [domain, platform] of Object.entries(SOCIAL_DOMAINS)) {
    if (matchesDomain(hostname, domain)) return platform;
  }
  return null;
}

/** Exported for the fixture checks in `scripts/check-website-smoke.ts`. */
export function isParkingHost(hostname: string): boolean {
  return PARKING_HOSTS.some((domain) => matchesDomain(hostname, domain));
}

/** The matched marker, or null. Exported so the marker list can be tested. */
export function findParkedMarker(body: string): string | null {
  const haystack = body.toLowerCase();
  return PARKED_BODY_MARKERS.find((marker) => haystack.includes(marker)) ?? null;
}

/**
 * Detects a body whose only real content is a redirect to a parking lander.
 *
 * Returns a reason slug, or null if this looks like an ordinary page. `baseUrl`
 * resolves relative targets like `/lander`.
 */
export function findParkedRedirect(
  body: string,
  baseUrl: string,
): string | null {
  const target = CLIENT_REDIRECT_PATTERN.exec(body)?.[1];
  if (!target) return null;

  let resolved: URL;
  try {
    resolved = new URL(target, baseUrl);
  } catch {
    return null;
  }

  if (isParkingHost(resolved.hostname)) {
    return `parked_redirect_host:${normalizeHost(resolved.hostname)}`;
  }

  if (PARKED_LANDER_PATH.test(resolved.pathname)) {
    return `parked_lander:${resolved.pathname}`;
  }

  return null;
}

/**
 * Reads at most `MAX_BODY_BYTES` of the response, then cancels the stream.
 *
 * Cancelling is what keeps this cheap — without it, checking 40 leads could pull
 * down tens of megabytes to look at the first few hundred bytes of each.
 */
async function readCappedText(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";

  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (total < MAX_BODY_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
  } catch {
    // A truncated body is fine — decode whatever arrived and judge on that.
  } finally {
    await reader.cancel().catch(() => {});
  }

  const buffer = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.byteLength;
  }

  // Never throws on malformed bytes; a mangled character can't change a verdict.
  return new TextDecoder("utf-8", { fatal: false }).decode(buffer);
}

/** Turns a fetch rejection into a stable, loggable reason slug. */
function describeNetworkError(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === "TimeoutError" || error.name === "AbortError") {
      return "timeout";
    }

    const code = (error.cause as { code?: string } | undefined)?.code;

    switch (code) {
      case "ENOTFOUND":
      case "EAI_AGAIN":
        return "dns_failure";
      case "ECONNREFUSED":
        return "connection_refused";
      case "ECONNRESET":
        return "connection_reset";
      case "ETIMEDOUT":
        return "timeout";
      case "CERT_HAS_EXPIRED":
      case "ERR_TLS_CERT_ALTNAME_INVALID":
      case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
      case "DEPTH_ZERO_SELF_SIGNED_CERT":
      case "SELF_SIGNED_CERT_IN_CHAIN":
        return "tls_error";
      default:
        return code ? code.toLowerCase() : "network_error";
    }
  }

  return "network_error";
}

type Attempt =
  | { ok: true; response: Response }
  | { ok: false; reason: string };

async function requestSite(
  url: URL,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Attempt> {
  const signals = [AbortSignal.timeout(timeoutMs)];
  if (signal) signals.push(signal);

  try {
    // GET rather than HEAD: parking detection needs a body, so a HEAD-first
    // flow would mean two round-trips for every healthy site. The response
    // stream is cancelled after MAX_BODY_BYTES, so this stays about as cheap as
    // a HEAD while also answering the parked question.
    const response = await fetch(url, {
      method: "GET",
      redirect: "follow",
      headers: {
        "User-Agent": leadsUserAgent(),
        Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
      },
      signal: AbortSignal.any(signals),
      cache: "no-store",
    });

    return { ok: true, response };
  } catch (cause) {
    return { ok: false, reason: describeNetworkError(cause) };
  }
}

export type CheckWebsiteOptions = {
  signal?: AbortSignal;
  timeoutMs?: number;
};

/**
 * Resolves what a single URL actually is.
 *
 * Social URLs short-circuit before any network call: a Facebook page is not a
 * website, the platforms block server-side fetches anyway, and requesting them
 * would be pointless traffic.
 */
export async function checkWebsite(
  rawUrl: string,
  options: CheckWebsiteOptions = {},
): Promise<WebsiteCheck> {
  const { signal, timeoutMs = DEFAULT_TIMEOUT_MS } = options;

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return {
      status: "broken",
      socialPlatform: null,
      httpStatus: null,
      finalUrl: null,
      reason: "invalid_url",
    };
  }

  // Before any request — see the function doc.
  const platform = detectSocialPlatform(url.hostname);
  if (platform) {
    return {
      status: "social_only",
      socialPlatform: platform,
      httpStatus: null,
      finalUrl: url.toString(),
      reason: `social:${platform}`,
    };
  }

  let attempt = await requestSite(url, timeoutMs, signal);

  // One retry for load artifacts — see TRANSIENT_FAILURE_REASONS.
  if (!attempt.ok && TRANSIENT_FAILURE_REASONS.has(attempt.reason)) {
    await sleep(RETRY_DELAY_MS);
    if (!signal?.aborted) {
      attempt = await requestSite(url, timeoutMs, signal);
    }
  }

  // OSM is full of hand-typed `http://` URLs for sites that are now HTTPS-only
  // and no longer answer on port 80. Retrying over HTTPS costs one request and
  // prevents a batch of false `broken` verdicts.
  if (!attempt.ok && url.protocol === "http:" && attempt.reason !== "timeout") {
    const httpsUrl = new URL(url);
    httpsUrl.protocol = "https:";
    const retry = await requestSite(httpsUrl, timeoutMs, signal);
    if (retry.ok) {
      url = httpsUrl;
      attempt = retry;
    }
  }

  if (!attempt.ok) {
    return {
      status: "broken",
      socialPlatform: null,
      httpStatus: null,
      finalUrl: url.toString(),
      reason: attempt.reason,
    };
  }

  const { response } = attempt;
  const finalUrl = response.url || url.toString();
  const finalHost = (() => {
    try {
      return new URL(finalUrl).hostname;
    } catch {
      return url.hostname;
    }
  })();

  // A domain that redirects to a social profile is the same prospect as one whose
  // OSM tag pointed there directly.
  const redirectedToSocial = detectSocialPlatform(finalHost);
  if (redirectedToSocial) {
    void response.body?.cancel();
    return {
      status: "social_only",
      socialPlatform: redirectedToSocial,
      httpStatus: response.status,
      finalUrl,
      reason: `redirects_to_social:${redirectedToSocial}`,
    };
  }

  if (isParkingHost(finalHost)) {
    void response.body?.cancel();
    return {
      status: "parked",
      socialPlatform: null,
      httpStatus: response.status,
      finalUrl,
      reason: `parking_host:${normalizeHost(finalHost)}`,
    };
  }

  if (BLOCKED_BUT_ALIVE_STATUSES.has(response.status)) {
    void response.body?.cancel();
    return {
      status: "has_site",
      socialPlatform: null,
      httpStatus: response.status,
      finalUrl,
      reason: `blocked_but_alive:${response.status}`,
    };
  }

  // Anything outside 2xx/3xx with nothing serving behind it is a dead site.
  if (response.status >= 400) {
    void response.body?.cancel();
    return {
      status: "broken",
      socialPlatform: null,
      httpStatus: response.status,
      finalUrl,
      reason: `http_${response.status}`,
    };
  }

  const body = await readCappedText(response);

  const marker = findParkedMarker(body);
  if (marker) {
    return {
      status: "parked",
      socialPlatform: null,
      httpStatus: response.status,
      finalUrl,
      reason: `parked_marker:${marker}`,
    };
  }

  const parkedRedirect = findParkedRedirect(body, finalUrl);
  if (parkedRedirect) {
    return {
      status: "parked",
      socialPlatform: null,
      httpStatus: response.status,
      finalUrl,
      reason: parkedRedirect,
    };
  }

  return {
    status: "has_site",
    socialPlatform: null,
    httpStatus: response.status,
    finalUrl,
    reason: `http_${response.status}`,
  };
}

export type ResolveWebsiteStatusOptions = CheckWebsiteOptions & {
  concurrency?: number;
  /** Called after each lead resolves — for progress UI in Phase 4. */
  onProgress?: (completed: number, total: number) => void;
};

/**
 * Settles `websiteStatus` for a batch of leads.
 *
 * Leads with no URL are flagged `no_site` without a request — there is nothing
 * to check. Everything else gets a live check.
 */
export async function resolveWebsiteStatuses(
  leads: LeadCandidate[],
  options: ResolveWebsiteStatusOptions = {},
): Promise<CheckedLead[]> {
  const {
    concurrency = DEFAULT_CONCURRENCY,
    onProgress,
    ...checkOptions
  } = options;

  let completed = 0;

  return mapWithConcurrency(leads, concurrency, async (lead) => {
    if (!lead.websiteUrl) {
      onProgress?.(++completed, leads.length);
      return { ...lead, websiteStatus: "no_site", socialPlatform: null };
    }

    const check = await checkWebsite(lead.websiteUrl, checkOptions);
    onProgress?.(++completed, leads.length);

    return {
      ...lead,
      websiteStatus: check.status,
      socialPlatform: check.socialPlatform,
    };
  });
}
