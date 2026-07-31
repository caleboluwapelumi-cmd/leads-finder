/**
 * Phase 3 verification — the full pipeline: Overpass search, then a live website
 * check on every lead that has a URL.
 *
 *   npm run smoke:leads
 *   npm run smoke:leads -- "Austin, TX" dentists 40
 *
 * This is what Phase 4's search action will call. Hits Overpass plus one request
 * per lead with a website, so don't loop it.
 */

import { LeadSourceError } from "../src/lib/leads/errors";
import { findLeads } from "../src/lib/leads/search";
import type { WebsiteStatus } from "../src/lib/leads/types";

const [location = "Austin, TX", category = "dentists", rawLimit] =
  process.argv.slice(2);

const limit = Number(rawLimit) || 40;

/** Prospect value order — the point of the tool is the top of this list. */
const STATUS_ORDER: WebsiteStatus[] = [
  "no_site",
  "broken",
  "parked",
  "social_only",
  "has_site",
];

function pad(value: string, width: number): string {
  const text = value.length > width ? `${value.slice(0, width - 1)}…` : value;
  return text.padEnd(width, " ");
}

async function main() {
  console.log(`\nFull pipeline: "${category}" in "${location}" (limit ${limit})\n`);

  const started = Date.now();
  let lastLine = "";

  const result = await findLeads({
    location,
    category,
    limit,
    onProgress: (stage, completed, total) => {
      const line =
        total > 0
          ? `  ${stage}: ${completed}/${total}`
          : `  ${stage}…`;
      if (line !== lastLine) {
        process.stdout.write(`${line}\n`);
        lastLine = line;
      }
    },
  });

  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  const { leads, statusCounts, stats, place, category: resolved } = result;

  console.log(`\nDone in ${elapsed}s`);
  console.log(`  place         ${place.displayName} (${result.areaStrategy})`);
  console.log(`  category      ${resolved.label} [${resolved.tags.join(", ")}]`);
  console.log(`  leads         ${stats.mapped} from ${stats.returned} elements`);

  const checked = leads.filter((lead) => lead.websiteUrl).length;
  console.log(`  checked       ${checked} live website checks`);

  console.log("\nStatus breakdown");
  for (const status of STATUS_ORDER) {
    const count = statusCounts[status];
    const bar = "█".repeat(count);
    console.log(`  ${pad(status, 12)} ${String(count).padStart(3)} ${bar}`);
  }

  const prospects = leads
    .filter((lead) => lead.websiteStatus !== "has_site")
    .sort(
      (a, b) =>
        STATUS_ORDER.indexOf(a.websiteStatus) -
        STATUS_ORDER.indexOf(b.websiteStatus),
    );

  console.log(`\nProspects (everything but has_site) — ${prospects.length}\n`);
  console.log(
    `${pad("name", 32)} ${pad("status", 12)} ${pad("platform", 10)} ${pad("phone", 17)} website`,
  );
  console.log("-".repeat(110));

  for (const lead of prospects.slice(0, 30)) {
    console.log(
      `${pad(lead.name, 32)} ${pad(lead.websiteStatus, 12)} ${pad(
        lead.socialPlatform ?? "—",
        10,
      )} ${pad(lead.phone ?? "—", 17)} ${lead.websiteUrl ?? "—"}`,
    );
  }

  if (prospects.length > 30) {
    console.log(`\n… and ${prospects.length - 30} more`);
  }

  // The CHECK constraint added in 20260730120100 enforces this in the database;
  // assert it here too so a mapping bug surfaces before an insert fails.
  const violations = leads.filter(
    (lead) =>
      (lead.socialPlatform !== null) !== (lead.websiteStatus === "social_only"),
  );

  console.log(
    violations.length === 0
      ? "\nsocial_platform / social_only invariant holds for every lead."
      : `\nINVARIANT VIOLATED on ${violations.length} lead(s) — would fail the DB CHECK.`,
  );
  if (violations.length > 0) process.exitCode = 1;

  console.log("");
}

main().catch((error: unknown) => {
  if (error instanceof LeadSourceError) {
    console.error(`\nLeadSourceError [${error.code}]: ${error.message}`);
    if (error.cause) console.error(`  cause: ${String(error.cause)}`);
  } else {
    console.error("\nUnexpected failure:", error);
  }
  process.exitCode = 1;
});
