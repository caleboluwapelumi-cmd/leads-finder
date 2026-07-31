/**
 * Phase 2 verification harness — runs a real Overpass search and prints what
 * came back, so tag-mapping changes can be eyeballed against live OSM data
 * before there is any UI to look at.
 *
 *   npm run smoke:overpass
 *   npm run smoke:overpass -- "Austin, TX" dentists
 *   npm run smoke:overpass -- "Boulder, CO" plumbers 50
 *
 * Hits the real Overpass and Nominatim endpoints, so don't loop it.
 */

import { LeadSourceError } from "../src/lib/leads/errors";
import { searchOverpass } from "../src/lib/leads/overpass";
import type { LeadCandidate } from "../src/lib/leads/types";

const [location = "Austin, TX", category = "dentists", rawLimit] =
  process.argv.slice(2);

const limit = Number(rawLimit) || 60;

function truncate(value: string | null, width: number): string {
  if (!value) return "—";
  return value.length > width ? `${value.slice(0, width - 1)}…` : value;
}

function pad(value: string, width: number): string {
  // Pad on display width after truncation, so columns stay aligned.
  return value.padEnd(width, " ");
}

function statusLabel(lead: LeadCandidate): string {
  return lead.websiteStatus ?? "unchecked";
}

function fillRate(leads: LeadCandidate[], field: keyof LeadCandidate): string {
  if (leads.length === 0) return "0%";
  const filled = leads.filter((lead) => lead[field] !== null).length;
  return `${Math.round((filled / leads.length) * 100)}% (${filled}/${leads.length})`;
}

async function main() {
  console.log(`\nSearching: "${category}" in "${location}" (limit ${limit})\n`);

  const started = Date.now();
  const result = await searchOverpass({ location, category, limit });
  const elapsed = ((Date.now() - started) / 1000).toFixed(1);

  const { place, category: resolved, stats, leads } = result;

  console.log("Geocoded");
  console.log(`  place         ${place.displayName}`);
  console.log(`  centre        ${place.lat.toFixed(4)}, ${place.lng.toFixed(4)}`);
  console.log(`  bbox          ${place.bbox.map((n) => n.toFixed(3)).join(", ")}`);
  console.log(`  area id       ${place.areaId ?? "none"}`);
  console.log(`  scoped by     ${result.areaStrategy}`);

  console.log("\nCategory");
  console.log(`  resolved      ${resolved.slug} -> "${resolved.label}"`);
  console.log(`  matched by    ${resolved.matchedBy}`);
  console.log(`  osm tags      ${resolved.tags.join(", ")}`);

  console.log("\nResults");
  console.log(`  elapsed       ${elapsed}s`);
  console.log(`  returned      ${stats.returned} elements`);
  console.log(`  unnamed       ${stats.unnamed} dropped`);
  console.log(`  merged        ${stats.merged} duplicate mappings folded in`);
  console.log(`  leads         ${stats.mapped}`);

  console.log("\nField coverage");
  console.log(`  address       ${fillRate(leads, "address")}`);
  console.log(`  phone         ${fillRate(leads, "phone")}`);
  console.log(`  website       ${fillRate(leads, "websiteUrl")}`);
  console.log(`  category      ${fillRate(leads, "category")}`);
  console.log(`  coordinates   ${fillRate(leads, "lat")}`);

  const noSite = leads.filter((lead) => lead.websiteStatus === "no_site");
  console.log(
    `\nWebsite status  no_site: ${noSite.length}  unchecked (has a URL, Phase 3 verifies): ${leads.length - noSite.length}`,
  );

  const columns: [string, number][] = [
    ["source_id", 16],
    ["name", 30],
    ["address", 34],
    ["phone", 17],
    ["category", 14],
    ["status", 10],
    ["website", 30],
  ];

  console.log(`\n${columns.map(([title, width]) => pad(title, width)).join(" ")}`);
  console.log(columns.map(([, width]) => "-".repeat(width)).join(" "));

  for (const lead of leads.slice(0, 25)) {
    const row: string[] = [
      lead.sourceId,
      lead.name,
      lead.address ?? "",
      lead.phone ?? "",
      lead.category ?? "",
      statusLabel(lead),
      lead.websiteUrl ?? "",
    ];

    console.log(
      row
        .map((cell, index) => {
          const [, width] = columns[index];
          return pad(truncate(cell || null, width), width);
        })
        .join(" "),
    );
  }

  if (leads.length > 25) {
    console.log(`\n… and ${leads.length - 25} more`);
  }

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
