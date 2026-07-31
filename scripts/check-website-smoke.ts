/**
 * Phase 3 verification — runs the website checker against URLs whose real status
 * is known, and flags any verdict that doesn't match the expectation.
 *
 *   npm run smoke:website
 *   npm run smoke:website -- https://example.com
 *
 * With no arguments it runs the fixture list below. With arguments it just checks
 * the URLs given, with no expectations.
 *
 * The fixtures hit live sites, so an occasional mismatch is the internet being
 * the internet — read the reason column before assuming the checker is wrong.
 */

import {
  checkWebsite,
  detectSocialPlatform,
  findParkedMarker,
  findParkedRedirect,
  isParkingHost,
  type WebsiteCheckStatus,
} from "../src/lib/leads/check-website";

type Fixture = {
  url: string;
  expect: WebsiteCheckStatus;
  note: string;
};

const FIXTURES: Fixture[] = [
  // --- Known good -----------------------------------------------------------
  { url: "https://example.com", expect: "has_site", note: "IANA reserved, always up" },
  { url: "https://www.wikipedia.org", expect: "has_site", note: "large real site" },
  { url: "https://saltandstraw.com", expect: "has_site", note: "real small business" },

  // --- Scheme repair --------------------------------------------------------
  {
    url: "http://github.com",
    expect: "has_site",
    note: "http:// input, https in reality",
  },

  // --- Parked ---------------------------------------------------------------
  {
    url: "https://hairsalon.net",
    expect: "parked",
    note: "JS-only redirect to /lander (may change owner someday)",
  },

  // --- Known dead -----------------------------------------------------------
  {
    url: "https://this-domain-really-does-not-exist-4a7b2c.com",
    expect: "broken",
    note: "NXDOMAIN -> dns_failure",
  },
  {
    // Same >=400 code path as a 5xx, so one status is enough coverage.
    url: "https://github.com/this-account-does-not-exist-9x8y7z/nope",
    expect: "broken",
    note: "hard 404 from a reliable host",
  },
  {
    url: "not-a-url",
    expect: "broken",
    note: "unparseable -> invalid_url",
  },

  // --- Social only (must never issue a request) -----------------------------
  {
    url: "https://www.facebook.com/somebusinesspage",
    expect: "social_only",
    note: "facebook",
  },
  {
    url: "https://instagram.com/somecafe",
    expect: "social_only",
    note: "instagram",
  },
  {
    url: "https://www.linkedin.com/company/someco",
    expect: "social_only",
    note: "linkedin",
  },
  {
    url: "https://x.com/someshop",
    expect: "social_only",
    note: "other platform",
  },
  {
    url: "https://linktr.ee/somesalon",
    expect: "social_only",
    note: "link-in-bio counts as social",
  },

];

/**
 * Deterministic checks on the classification helpers.
 *
 * These carry the cases that are impractical to pin to a live URL: a hosted site
 * builder must never be read as social, and the parking signatures must match
 * real provider markup. No network, so these never flake.
 */
function runOfflineChecks(): number {
  let failures = 0;

  const check = (label: string, actual: unknown, expected: unknown) => {
    const ok = actual === expected;
    if (!ok) failures += 1;
    console.log(
      `  ${ok ? "✓" : "✗"} ${pad(label, 58)} ${ok ? "" : `expected ${String(expected)}, got ${String(actual)}`}`,
    );
  };

  console.log("\nSocial platform detection");
  check("facebook.com/page", detectSocialPlatform("facebook.com"), "facebook");
  check("www.facebook.com", detectSocialPlatform("www.facebook.com"), "facebook");
  check("m.facebook.com (subdomain)", detectSocialPlatform("m.facebook.com"), "facebook");
  check("instagr.am (shortener)", detectSocialPlatform("instagr.am"), "instagram");
  check("lnkd.in (shortener)", detectSocialPlatform("lnkd.in"), "linkedin");
  check("tiktok.com -> other", detectSocialPlatform("tiktok.com"), "other");

  console.log("\n  Site builders and lookalikes are NOT social");
  check("godaddysites.com", detectSocialPlatform("www.godaddysites.com"), null);
  check("wixsite.com", detectSocialPlatform("mysalon.wixsite.com"), null);
  check("business.site", detectSocialPlatform("mycafe.business.site"), null);
  check("square.site", detectSocialPlatform("shop.square.site"), null);
  check("notfacebook.com", detectSocialPlatform("notfacebook.com"), null);

  console.log("\nParking host detection");
  check("sedoparking.com", isParkingHost("sedoparking.com"), true);
  check("ns1.above.com", isParkingHost("ns1.above.com"), true);
  check("godaddysites.com is not parking", isParkingHost("www.godaddysites.com"), false);
  check("github.com is not parking", isParkingHost("github.com"), false);

  console.log("\nParked body markers");
  check(
    "sedo for-sale text",
    findParkedMarker("<h1>This domain is for sale</h1>"),
    "this domain is for sale",
  );
  check(
    "buy-this-domain lander",
    findParkedMarker("<p>Buy this domain today</p>"),
    "buy this domain",
  );
  check("ordinary page", findParkedMarker("<h1>Welcome to Bob's Salon</h1>"), null);
  check(
    "'coming soon' is not parked",
    findParkedMarker("<h1>Coming soon! Under construction.</h1>"),
    null,
  );

  console.log("\nParked client-side redirects");
  check(
    "parkingcrew JS lander (real markup)",
    findParkedRedirect(
      `<!DOCTYPE html><html><head><script>window.onload=function(){window.location.href="/lander"}</script></head></html>`,
      "https://hairsalon.net/",
    ),
    "parked_lander:/lander",
  );
  check(
    "location.replace to lander",
    findParkedRedirect(
      `<script>location.replace("/lander?domain=x")</script>`,
      "https://example.com/",
    ),
    "parked_lander:/lander",
  );
  check(
    "meta refresh to parking host",
    findParkedRedirect(
      `<meta http-equiv="refresh" content="0;url=https://www.hugedomains.com/x">`,
      "https://example.com/",
    ),
    "parked_redirect_host:hugedomains.com",
  );
  check(
    "ordinary JS redirect is not parked",
    findParkedRedirect(
      `<script>location.href="/welcome"</script>`,
      "https://example.com/",
    ),
    null,
  );
  check(
    "path boundary respected",
    findParkedRedirect(
      `<script>location.href="/landers-end-gift-shop"</script>`,
      "https://example.com/",
    ),
    null,
  );

  return failures;
}

function pad(value: string, width: number): string {
  const text = value.length > width ? `${value.slice(0, width - 1)}…` : value;
  return text.padEnd(width, " ");
}

async function main() {
  const urls = process.argv.slice(2);
  const cases: Fixture[] = urls.length
    ? urls.map((url) => ({ url, expect: "has_site", note: "ad-hoc" }))
    : FIXTURES;
  const checkingExpectations = urls.length === 0;

  console.log(`\nChecking ${cases.length} URL(s)\n`);
  console.log(
    `${pad("", 3)} ${pad("url", 46)} ${pad("verdict", 12)} ${pad("http", 5)} ${pad("reason", 30)} note`,
  );
  console.log("-".repeat(120));

  let mismatches = 0;
  const started = Date.now();

  for (const fixture of cases) {
    const check = await checkWebsite(fixture.url);
    const matched = check.status === fixture.expect;
    if (checkingExpectations && !matched) mismatches += 1;

    const flag = !checkingExpectations ? "  ·" : matched ? "  ✓" : "  ✗";

    console.log(
      `${flag} ${pad(fixture.url, 46)} ${pad(check.status, 12)} ${pad(
        check.httpStatus ? String(check.httpStatus) : "—",
        5,
      )} ${pad(check.reason, 30)} ${fixture.note}`,
    );

    if (checkingExpectations && !matched) {
      console.log(`      expected ${fixture.expect}, got ${check.status}`);
    }
  }

  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`\nLive checks done in ${elapsed}s`);

  if (!checkingExpectations) {
    console.log("");
    return;
  }

  const offlineFailures = runOfflineChecks();

  console.log(
    mismatches === 0
      ? `\nLive: all ${cases.length} verdicts matched.`
      : `\nLive: ${mismatches} of ${cases.length} did not match — see rows marked ✗.`,
  );
  console.log(
    offlineFailures === 0
      ? "Offline: all classification checks passed."
      : `Offline: ${offlineFailures} classification check(s) failed.`,
  );

  if (mismatches > 0 || offlineFailures > 0) process.exitCode = 1;

  console.log("");
}

main().catch((error: unknown) => {
  console.error("\nUnexpected failure:", error);
  process.exitCode = 1;
});
