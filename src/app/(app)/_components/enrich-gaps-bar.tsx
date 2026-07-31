"use client";

import { useState, useTransition } from "react";

import { enrichGaps, type EnrichGapsSummary } from "../actions";

/**
 * The "enrich gaps" control, plus whatever the last run had to say.
 *
 * Only rendered when a Places API key is saved — the parent decides that, so
 * there is no half-enabled state to reason about here. When there is no key
 * this component does not exist on the page at all.
 *
 * `leadIds` are the gap leads *currently visible*, so the action follows the
 * status filter and the user can work through a long list deliberately instead
 * of spending their Google quota on the whole table at once.
 */
export function EnrichGapsBar({ leadIds }: { leadIds: string[] }) {
  const [summary, setSummary] = useState<EnrichGapsSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function handleClick() {
    setError(null);

    startTransition(async () => {
      const result = await enrichGaps(leadIds);

      if (result.ok) {
        setSummary(result);
      } else {
        setSummary(null);
        setError(result.error);
      }
    });
  }

  // Nothing to offer and nothing to report. Rendering null rather than being
  // conditionally mounted by the parent is deliberate: a run that corrects every
  // gap leaves `leadIds` empty on the revalidated render, and unmounting there
  // would take the report of what just happened with it.
  if (leadIds.length === 0 && !summary && !error) return null;

  return (
    <div className="rounded-md border border-zinc-200 px-3 py-2.5 dark:border-zinc-800">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-zinc-600 dark:text-zinc-400">
          {leadIds.length === 0
            ? "No leads here still need checking against Google."
            : `${leadIds.length} lead${leadIds.length === 1 ? " has" : "s have"} no website or only a social page. Re-check ${leadIds.length === 1 ? "it" : "them"} against Google before you reach out.`}
        </p>

        {leadIds.length > 0 ? (
          <button
            type="button"
            onClick={handleClick}
            disabled={pending}
            className="rounded-md border border-zinc-300 px-3 py-1.5 text-xs font-medium transition-colors hover:bg-zinc-50 disabled:opacity-60 dark:border-zinc-700 dark:hover:bg-zinc-900"
          >
            {pending ? `Checking ${leadIds.length} with Google…` : "Enrich gaps"}
          </button>
        ) : null}
      </div>

      {pending ? (
        <p
          role="status"
          className="mt-2 text-xs text-zinc-500 dark:text-zinc-400"
        >
          Each lead is looked up in Google Places, and any website it finds is
          then loaded to check it actually works. This usually takes a few
          seconds.
        </p>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="mt-2 text-xs font-medium text-red-600 dark:text-red-400"
        >
          {error}
        </p>
      ) : null}

      {summary && !pending ? <Summary summary={summary} /> : null}
    </div>
  );
}

/**
 * The result of a run, in the order the user cares about.
 *
 * `corrected` leads first and stated plainly: those are the false positives, and
 * catching them before an outreach message is the entire reason this button
 * exists. Everything else is context.
 */
function Summary({ summary }: { summary: EnrichGapsSummary }) {
  const clauses: string[] = [];

  if (summary.corrected > 0) {
    clauses.push(
      `${summary.corrected} had a website after all — status updated`,
    );
  }

  if (summary.confirmed > 0) {
    clauses.push(`${summary.confirmed} confirmed as real prospects`);
  }

  if (summary.noMatch > 0) {
    clauses.push(`${summary.noMatch} not found in Google`);
  }

  if (summary.failed > 0) {
    clauses.push(`${summary.failed} could not be checked`);
  }

  return (
    <div role="status" className="mt-2 space-y-1">
      <p className="text-xs text-zinc-700 dark:text-zinc-300">
        Checked {summary.checked}
        {clauses.length > 0 ? `: ${clauses.join(", ")}` : ""}.
      </p>

      {summary.skipped > 0 ? (
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          {summary.skipped} more left — run it again to continue. Batches are
          capped so a single click cannot run up an unexpected Google bill.
        </p>
      ) : null}

      {summary.failureReason ? (
        <p className="text-xs text-red-600 dark:text-red-400">
          {summary.failureReason}
        </p>
      ) : null}
    </div>
  );
}
