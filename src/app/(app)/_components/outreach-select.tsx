"use client";

import { useState, useTransition } from "react";

import {
  OUTREACH_STATUS_LABELS,
  OUTREACH_STATUS_ORDER,
} from "@/lib/leads/status";
import type { OutreachStatus } from "@/lib/leads/types";

import { setOutreachStatus } from "../actions";


/**
 * Per-lead outreach state.
 *
 * Updates optimistically and rolls back on failure — working a list of 40 leads
 * means a lot of these, and waiting on a round trip for each one would make the
 * table feel broken.
 */
export function OutreachSelect({
  leadId,
  value,
  leadName,
}: {
  leadId: string;
  value: OutreachStatus;
  leadName: string;
}) {
  const [current, setCurrent] = useState<OutreachStatus>(value);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function handleChange(next: OutreachStatus) {
    const previous = current;

    setCurrent(next);
    setError(null);

    startTransition(async () => {
      const result = await setOutreachStatus(leadId, next);
      if (!result.ok) {
        setCurrent(previous);
        setError(result.error);
      }
    });
  }

  return (
    <div className="flex items-center gap-1.5">
      <label className="sr-only" htmlFor={`outreach-${leadId}`}>
        Outreach status for {leadName}
      </label>
      <select
        id={`outreach-${leadId}`}
        value={current}
        disabled={pending}
        onChange={(event) => handleChange(event.target.value as OutreachStatus)}
        className="rounded-md border border-zinc-300 bg-white px-2 py-1 text-xs outline-none focus:border-zinc-900 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-950 dark:focus:border-zinc-100"
      >
        {OUTREACH_STATUS_ORDER.map((status) => (
          <option key={status} value={status}>
            {OUTREACH_STATUS_LABELS[status]}
          </option>
        ))}
      </select>

      {error ? (
        <span
          role="alert"
          title={error}
          className="text-xs font-medium text-red-600 dark:text-red-400"
        >
          Failed
        </span>
      ) : null}
    </div>
  );
}
