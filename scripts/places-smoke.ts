/**
 * Phase 6 verification — the two halves that can be checked without a database.
 *
 *   npm run smoke:places                      # offline only
 *   PLACES_SMOKE_API_KEY=AIza... npm run smoke:places   # + live lookups
 *
 * Offline (always runs):
 *   - the secret envelope round-trips, and fails closed on tampering, a wrong
 *     key, or a ciphertext lifted from another user's row
 *   - the Places match scorer accepts the right candidate and, more importantly,
 *     rejects the plausible-looking wrong ones
 *
 * Live (only with a key): proves a real key is accepted and that a lookup for a
 * business with a known website comes back with it. This spends a few of the
 * cheapest Places calls; the id-only validation call is free.
 */

import {
  findPlaceForLead,
  pickBestMatch,
  PlacesError,
  verifyPlacesApiKey,
  type PlaceMatch,
} from "../src/lib/leads/places";
import { openSecret, sealSecret } from "../src/lib/leads/secret-box";

let failures = 0;

function check(label: string, passed: boolean, detail = "") {
  if (!passed) failures += 1;
  const mark = passed ? "✓" : "✗";
  console.log(`  ${mark} ${label}${detail ? ` — ${detail}` : ""}`);
}

// ---------------------------------------------------------------------------
// Secret envelope
// ---------------------------------------------------------------------------

function runSecretChecks() {
  console.log("\nSecret envelope");

  // Set here rather than required from the environment: this half of the script
  // tests the crypto, not the deployment.
  const original = process.env.LEADS_SECRET_KEY;
  process.env.LEADS_SECRET_KEY = "smoke-test-secret-key-that-is-long-enough-32";

  const userId = "11111111-1111-1111-1111-111111111111";
  const otherUserId = "22222222-2222-2222-2222-222222222222";
  const apiKey = "AIzaSyDUMMYKEYFORSMOKETESTINGONLY1234567";

  const sealed = sealSecret(apiKey, userId);

  check("round-trips", openSecret(sealed, userId) === apiKey);
  check(
    "ciphertext does not contain the plaintext",
    !sealed.includes(apiKey),
    sealed.slice(0, 24) + "…",
  );
  check("is versioned", sealed.startsWith("v1."));

  check(
    "two seals of the same value differ",
    sealSecret(apiKey, userId) !== sealed,
    "random IV per call",
  );

  check(
    "rejects a ciphertext bound to another user",
    openSecret(sealed, otherUserId) === null,
  );

  // Flip a bit in the middle of the base64 payload.
  const tampered =
    sealed.slice(0, 30) + (sealed[30] === "A" ? "B" : "A") + sealed.slice(31);
  check("rejects a tampered envelope", openSecret(tampered, userId) === null);

  check("rejects a non-envelope string", openSecret("garbage", userId) === null);

  process.env.LEADS_SECRET_KEY = "a-completely-different-secret-key-32-chars";
  check("rejects a wrong key", openSecret(sealed, userId) === null);

  process.env.LEADS_SECRET_KEY = original;
}

// ---------------------------------------------------------------------------
// Match scoring
//
// The failure mode that matters is a *wrong* match: it would overwrite a lead's
// status with another business's website and send the user to pitch someone who
// already has one. So most of these fixtures are near-misses that must be
// rejected, not hits that must be accepted.
// ---------------------------------------------------------------------------

function place(overrides: Partial<PlaceMatch> & { name: string }): PlaceMatch {
  return {
    placeId: "test",
    formattedAddress: null,
    websiteUri: null,
    rating: null,
    reviewCount: null,
    phone: null,
    lat: null,
    lng: null,
    ...overrides,
  };
}

/** ~11m per 0.0001 degree of latitude — enough for readable offsets. */
function offsetLat(lat: number, meters: number) {
  return lat + meters / 111_320;
}

function runMatchChecks() {
  console.log("\nPlaces match scoring");

  const target = {
    name: "Bright Smile Dental",
    address: "100 Main St, Austin, TX",
    lat: 30.2672,
    lng: -97.7431,
  };

  const exact = place({
    name: "Bright Smile Dental",
    lat: target.lat,
    lng: target.lng,
  });

  check(
    "exact name at the same point matches",
    pickBestMatch(target, [exact]) === exact,
  );

  check(
    "trailing-word difference still matches",
    pickBestMatch(target, [
      place({ name: "Bright Smile Dental Clinic", lat: target.lat, lng: target.lng }),
    ]) !== null,
  );

  check(
    "punctuation and accents are ignored",
    pickBestMatch(
      { ...target, name: "Café Ubuntu" },
      [place({ name: "Cafe Ubuntu!", lat: target.lat, lng: target.lng })],
    ) !== null,
  );

  check(
    "same name 2km away is rejected",
    pickBestMatch(target, [
      place({
        name: "Bright Smile Dental",
        lat: offsetLat(target.lat, 2_000),
        lng: target.lng,
      }),
    ]) === null,
    "a different branch of the same chain",
  );

  check(
    "different business next door is rejected",
    pickBestMatch(target, [
      place({
        name: "Vince's Pizza",
        lat: offsetLat(target.lat, 20),
        lng: target.lng,
      }),
    ]) === null,
    "strip-mall neighbour",
  );

  check(
    "one shared generic word is rejected",
    pickBestMatch(target, [
      place({
        name: "Austin Family Dental",
        lat: offsetLat(target.lat, 150),
        lng: target.lng,
      }),
    ]) === null,
  );

  const best = place({
    name: "Bright Smile Dental",
    lat: offsetLat(target.lat, 120),
    lng: target.lng,
  });
  check(
    "exact name beats a closer partial name",
    pickBestMatch(target, [
      place({ name: "Bright Smile Dental Care Center Group", lat: target.lat, lng: target.lng }),
      best,
    ]) === best,
    "distance only separates equal names",
  );

  check(
    "no candidates yields no match",
    pickBestMatch(target, []) === null,
  );

  // Without coordinates the distance guard cannot help, so the name bar is the
  // only thing standing between the user and a wrong match.
  check(
    "weak name with no coordinates is rejected",
    pickBestMatch(
      { name: "Bright Smile Dental", address: null, lat: null, lng: null },
      [place({ name: "Smile Studio" })],
    ) === null,
  );
}

// ---------------------------------------------------------------------------
// Live API
// ---------------------------------------------------------------------------

async function runLiveChecks(apiKey: string) {
  console.log("\nLive Google Places");

  try {
    await verifyPlacesApiKey(apiKey);
    check("key is accepted by Google", true);
  } catch (cause) {
    check(
      "key is accepted by Google",
      false,
      cause instanceof PlacesError ? `${cause.code}: ${cause.message}` : String(cause),
    );
    return;
  }

  // A landmark business Google certainly indexes, with a website it certainly
  // knows — the shape of a `no_site` lead that turns out to be a false positive.
  const found = await findPlaceForLead(apiKey, {
    name: "Franklin Barbecue",
    address: "900 E 11th St, Austin, TX",
    lat: 30.2701,
    lng: -97.7313,
  });

  check("known business is matched", found !== null, found?.name ?? "no match");
  check(
    "match carries a website",
    Boolean(found?.websiteUri),
    found?.websiteUri ?? "none",
  );
  check(
    "match carries rating data",
    typeof found?.rating === "number" && typeof found?.reviewCount === "number",
    found ? `${found.rating} from ${found.reviewCount} reviews` : "none",
  );

  const nonsense = await findPlaceForLead(apiKey, {
    name: "Zzqx Nonexistent Holdings Qqzz",
    address: "Austin, TX",
    lat: 30.2672,
    lng: -97.7431,
  });

  check(
    "invented business is not matched",
    nonsense === null,
    nonsense ? `wrongly matched ${nonsense.name}` : "",
  );
}

async function main() {
  runSecretChecks();
  runMatchChecks();

  const apiKey = process.env.PLACES_SMOKE_API_KEY?.trim();

  if (apiKey) {
    await runLiveChecks(apiKey);
  } else {
    console.log(
      "\nLive Google Places\n  – skipped (set PLACES_SMOKE_API_KEY to run)",
    );
  }

  console.log(
    failures === 0
      ? "\nAll checks passed.\n"
      : `\n${failures} check(s) failed.\n`,
  );

  if (failures > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error("\nUnexpected failure:", error);
  process.exitCode = 1;
});
