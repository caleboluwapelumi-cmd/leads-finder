/**
 * Phase 5 verification — the CSV escaping rules.
 *
 *   npm run smoke:csv
 *
 * These are the cases that quietly corrupt a spreadsheet rather than throwing:
 * a comma inside a business name, a quote inside an address, and phone numbers
 * that Excel reads as formulas because they start with `+`.
 */

import { CSV_BOM, csvFilename, leadsToCsv } from "../src/lib/leads/csv";
import type { LeadRow } from "../src/lib/leads/store";

let failures = 0;

function expect(label: string, actual: unknown, expected: unknown) {
  const ok = actual === expected;
  if (!ok) failures += 1;
  console.log(
    `  ${ok ? "✓" : "✗"} ${label}${
      ok ? "" : `\n      expected ${JSON.stringify(expected)}\n      got      ${JSON.stringify(actual)}`
    }`,
  );
}

function lead(overrides: Partial<LeadRow>): LeadRow {
  return {
    id: "00000000-0000-0000-0000-000000000000",
    source: "osm",
    source_id: "node/1",
    name: "Test Business",
    address: "1 Test Street",
    phone: null,
    category: "Dentist",
    website_url: null,
    website_status: "no_site",
    social_platform: null,
    lat: null,
    lng: null,
    rating: null,
    review_count: null,
    email: null,
    email_confidence: "not_checked",
    outreach_status: "not_contacted",
    ...overrides,
  };
}

function rows(csv: string): string[] {
  return csv.split("\r\n");
}

function main() {
  console.log("\nHeader and columns");
  const basic = leadsToCsv([lead({})]);
  expect(
    "header matches the build plan's seven columns",
    rows(basic)[0],
    "Name,Address,Phone,Rating,Review count,Website status,Source",
  );
  expect(
    "status renders as a human label",
    rows(basic)[1].includes("No website"),
    true,
  );
  expect("source renders as a label", rows(basic)[1].includes("OpenStreetMap"), true);
  expect("uses CRLF line endings (RFC 4180)", basic.includes("\r\n"), true);

  console.log("\nEscaping");
  expect(
    "a comma in a name is quoted",
    rows(leadsToCsv([lead({ name: "Smith, Jones & Co" })]))[1].startsWith(
      '"Smith, Jones & Co"',
    ),
    true,
  );
  expect(
    "an embedded quote is doubled",
    rows(leadsToCsv([lead({ name: 'The "Best" Dentist' })]))[1].startsWith(
      '"The ""Best"" Dentist"',
    ),
    true,
  );
  expect(
    "a newline in an address is quoted",
    rows(leadsToCsv([lead({ address: "1 Test St\nSuite 2" })]))[1].includes('"1 Test St'),
    true,
  );
  expect(
    "null fields become empty cells, not the string 'null'",
    rows(leadsToCsv([lead({ address: null, phone: null })]))[1],
    "Test Business,,,,,No website,OpenStreetMap",
  );

  console.log("\nSpreadsheet formula safety");
  // Real data: every phone number from Overpass looks like this.
  const phone = rows(leadsToCsv([lead({ phone: "+1-512-821-2394" })]))[1];
  expect(
    "a leading + is neutralised so Excel keeps it as text",
    phone.includes("'+1-512-821-2394"),
    true,
  );
  // No comma or quote in this value, so it needs the apostrophe but not
  // wrapping — quoting only kicks in for delimiters, per RFC 4180.
  expect(
    "a leading = is neutralised",
    rows(leadsToCsv([lead({ name: "=cmd|'/c calc'!A1" })]))[1].startsWith(
      "'=cmd|'/c calc'!A1",
    ),
    true,
  );
  expect(
    "a formula trigger that also needs quoting gets both",
    rows(leadsToCsv([lead({ name: "=SUM(A1,B2)" })]))[1].startsWith("\"'=SUM(A1,B2)\""),
    true,
  );
  expect(
    "an ordinary name is left alone",
    rows(leadsToCsv([lead({ name: "Aloha Dental" })]))[1].startsWith("Aloha Dental"),
    true,
  );

  console.log("\nEncoding and filename");
  expect("BOM is a single U+FEFF", CSV_BOM, "﻿");
  expect(
    "non-ASCII survives (real Austin street name)",
    leadsToCsv([lead({ address: "1815 Northeast César E. Chávez Blvd" })]).includes(
      "César E. Chávez",
    ),
    true,
  );
  expect(
    "filename is slugified and dated",
    /^dentists-austin-tx-\d{4}-\d{2}-\d{2}\.csv$/.test(
      csvFilename(["dentists", "Austin, TX"]),
    ),
    true,
  );
  expect(
    "filename falls back when parts are empty",
    /^leads-\d{4}-\d{2}-\d{2}\.csv$/.test(csvFilename([""])),
    true,
  );

  console.log("\nOrdering");
  const ordered = leadsToCsv([
    lead({ name: "First" }),
    lead({ name: "Second" }),
    lead({ name: "Third" }),
  ]);
  expect("row order is preserved", rows(ordered).slice(1).map((r) => r.split(",")[0]).join(), "First,Second,Third");
  expect("one header plus one row per lead", rows(ordered).length, 4);

  console.log(
    failures === 0 ? "\nAll CSV checks passed.\n" : `\n${failures} CSV check(s) failed.\n`,
  );
  if (failures > 0) process.exitCode = 1;
}

main();
