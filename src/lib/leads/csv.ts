/**
 * CSV export for a lead list.
 *
 * Pure string building, no DOM — the download itself is a few lines in the
 * button component, and keeping the generation separate means the escaping
 * rules can be tested directly (`npm run smoke:csv`).
 */

import { WEBSITE_STATUS_LABELS } from "./status";
import type { LeadRow } from "./store";

/** Columns, in the order Phase 5 of the build plan specifies. */
const COLUMNS = [
  "Name",
  "Address",
  "Phone",
  "Rating",
  "Review count",
  "Website status",
  "Source",
] as const;

const SOURCE_LABELS: Record<LeadRow["source"], string> = {
  osm: "OpenStreetMap",
  google_places: "Google Places",
};

/**
 * Characters that make Excel and Sheets treat a cell as a formula rather than
 * text. This is not a hypothetical: every phone number in this data starts with
 * `+` (`+1-512-821-2394`), which Excel would otherwise try to evaluate and show
 * as `#NAME?`. Prefixing with an apostrophe is the standard fix — spreadsheets
 * read it as "this is text" and do not display it.
 */
const FORMULA_TRIGGERS = /^[=+\-@\t\r]/;

function escapeCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";

  let text = String(value);

  if (FORMULA_TRIGGERS.test(text)) {
    text = `'${text}`;
  }

  // Quote when the value contains a delimiter, a quote, or a line break;
  // internal quotes double up. RFC 4180.
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }

  return text;
}

/**
 * Renders leads as CSV.
 *
 * Rows are emitted in the order given, so the export matches exactly what the
 * table is showing — the current filter and sort included.
 */
export function leadsToCsv(leads: LeadRow[]): string {
  const lines = [COLUMNS.join(",")];

  for (const lead of leads) {
    lines.push(
      [
        escapeCell(lead.name),
        escapeCell(lead.address),
        escapeCell(lead.phone),
        escapeCell(lead.rating),
        escapeCell(lead.review_count),
        escapeCell(WEBSITE_STATUS_LABELS[lead.website_status]),
        escapeCell(SOURCE_LABELS[lead.source]),
      ].join(","),
    );
  }

  // CRLF per RFC 4180; Excel is the target and handles it most predictably.
  return lines.join("\r\n");
}

/**
 * A byte-order mark, without which Excel reads the file as the local ANSI
 * codepage and mangles any non-ASCII name — real OSM data is full of them
 * ("Northeast César E. Chávez Boulevard").
 */
export const CSV_BOM = "﻿";

/** `leads-dentists-austin-tx-2026-07-30.csv` */
export function csvFilename(parts: string[]): string {
  const slug = parts
    .map((part) =>
      part
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, ""),
    )
    .filter(Boolean)
    .join("-");

  const date = new Date().toISOString().slice(0, 10);
  return `${slug || "leads"}-${date}.csv`;
}
