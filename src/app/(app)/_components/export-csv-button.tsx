"use client";

import { useState } from "react";

import { CSV_BOM, csvFilename, leadsToCsv } from "@/lib/leads/csv";
import type { LeadRow } from "@/lib/leads/store";

/**
 * Downloads the currently visible leads as CSV.
 *
 * Generated in the browser rather than server-side: the rows are already here,
 * and a round trip would only risk the file disagreeing with the table.
 */
export function ExportCsvButton({
  leads,
  filenameParts,
}: {
  /** Exactly the rows on screen — same filter, same order. */
  leads: LeadRow[];
  filenameParts: string[];
}) {
  const [error, setError] = useState<string | null>(null);

  function handleExport() {
    try {
      setError(null);

      const blob = new Blob([CSV_BOM + leadsToCsv(leads)], {
        type: "text/csv;charset=utf-8;",
      });

      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = csvFilename(filenameParts);

      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      // Freeing it immediately can cancel the download in some browsers.
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError("Could not build the file.");
    }
  }

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={handleExport}
        disabled={leads.length === 0}
        className="inline-flex items-center gap-1.5 rounded-md border border-zinc-300 px-2.5 py-1 text-xs font-medium transition-colors hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-900"
      >
        <svg
          aria-hidden
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="size-3.5"
        >
          <path d="M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2" />
        </svg>
        Export CSV
        <span className="text-zinc-500 dark:text-zinc-400">({leads.length})</span>
      </button>

      {error ? (
        <span role="alert" className="text-xs text-red-600 dark:text-red-400">
          {error}
        </span>
      ) : null}
    </div>
  );
}
