/**
 * Phase 7 verification — the search rate limiter and the Nominatim throttle.
 *
 *   npm run smoke:rate-limit
 *
 * Pure logic, no network: `checkSearchRate` takes an injectable `now`, so the
 * window and cooldown are tested by moving the clock rather than by sleeping
 * through five real minutes.
 */

import {
  checkSearchRate,
  resetSearchRateLimits,
  throttleNominatim,
} from "../src/lib/leads/rate-limit";

let failures = 0;

function expect(label: string, actual: unknown, expected: unknown) {
  const ok = actual === expected;
  if (!ok) failures += 1;
  console.log(
    `  ${ok ? "✓" : "✗"} ${label}${
      ok
        ? ""
        : `\n      expected ${JSON.stringify(expected)}\n      got      ${JSON.stringify(actual)}`
    }`,
  );
}

const USER = "user-1";
const T0 = 1_700_000_000_000;

async function main() {
  console.log("\nDuplicate query cooldown");
  {
    resetSearchRateLimits();

    expect(
      "first run is allowed",
      checkSearchRate(USER, "Austin, TX", "dentists", T0).allowed,
      true,
    );

    const repeat = checkSearchRate(USER, "Austin, TX", "dentists", T0 + 5_000);
    expect("same query 5s later is refused", repeat.allowed, false);
    expect(
      "refusal is reported as a duplicate",
      repeat.allowed ? null : repeat.reason,
      "duplicate",
    );

    expect(
      "casing and padding do not dodge the check",
      checkSearchRate(USER, "  austin, tx  ", "DENTISTS", T0 + 6_000).allowed,
      false,
    );

    expect(
      "a different category is allowed straight away",
      checkSearchRate(USER, "Austin, TX", "plumbers", T0 + 7_000).allowed,
      true,
    );

    expect(
      "the same query is allowed again after 60s",
      checkSearchRate(USER, "Austin, TX", "dentists", T0 + 61_000).allowed,
      true,
    );
  }

  console.log("\nPer-user window allowance");
  {
    resetSearchRateLimits();

    // Eight distinct queries, one second apart — inside the allowance.
    for (let index = 0; index < 8; index += 1) {
      const verdict = checkSearchRate(
        USER,
        `Town ${index}`,
        "dentists",
        T0 + index * 1_000,
      );
      if (!verdict.allowed) {
        failures += 1;
        console.log(`  ✗ search ${index + 1} of 8 should have been allowed`);
      }
    }
    console.log("  ✓ 8 searches inside the window are allowed");

    const ninth = checkSearchRate(USER, "Town 9", "dentists", T0 + 9_000);
    expect("the 9th is refused", ninth.allowed, false);
    expect(
      "refusal is reported as too many",
      ninth.allowed ? null : ninth.reason,
      "too_many",
    );
    expect(
      "retry-after is a positive number of seconds",
      ninth.allowed ? false : ninth.retryAfterSeconds > 0,
      true,
    );

    expect(
      "a second user has their own allowance",
      checkSearchRate("user-2", "Town 9", "dentists", T0 + 9_000).allowed,
      true,
    );

    expect(
      "the allowance frees up once the window rolls past",
      checkSearchRate(USER, "Town 9", "dentists", T0 + 5 * 60_000 + 1_000)
        .allowed,
      true,
    );
  }

  console.log("\nNominatim throttle");
  {
    const startedAt: number[] = [];
    const begin = Date.now();

    // Three overlapping callers, fired together the way concurrent searches would.
    await Promise.all(
      [0, 1, 2].map(() =>
        throttleNominatim(async () => {
          startedAt.push(Date.now() - begin);
        }),
      ),
    );

    expect("all three ran", startedAt.length, 3);

    // Allow a little slack for timer resolution rather than demanding exactly
    // 1000ms — this asserts the spacing exists, not that it is to the millisecond.
    const spacedOut =
      startedAt[1] - startedAt[0] >= 950 && startedAt[2] - startedAt[1] >= 950;

    expect(
      `calls are spaced ~1s apart (saw ${startedAt.map((ms) => `${ms}ms`).join(", ")})`,
      spacedOut,
      true,
    );
  }

  console.log(
    failures === 0
      ? "\nAll rate limit checks passed.\n"
      : `\n${failures} check(s) failed.\n`,
  );

  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
