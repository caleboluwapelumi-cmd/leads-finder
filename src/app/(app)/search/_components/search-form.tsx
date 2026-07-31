"use client";

import { useRouter } from "next/navigation";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";

import { ALERT_CLASS, FIELD_CLASS, SUBMIT_CLASS } from "@/components/form-styles";
import type { SearchStage } from "@/lib/leads/search";
import {
  STAGE_LABELS,
  type SearchStreamEvent,
} from "@/lib/leads/search-events";

const PLACES_KEY_TOOLTIP =
  "Needs a Google Places API key. OpenStreetMap does not carry ratings or " +
  "review counts, so these filters have no data to work with until a key is " +
  "saved in Settings.";

type Phase =
  | { kind: "idle" }
  | { kind: "running"; stage: SearchStage; completed: number; total: number }
  | { kind: "error"; message: string }
  /** Refused by the server's rate limiter; `until` is an epoch ms deadline. */
  | { kind: "cooldown"; message: string; until: number };

export function SearchForm({
  categories,
  placesKeySet,
}: {
  categories: { slug: string; label: string }[];
  placesKeySet: boolean;
}) {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const abortRef = useRef<AbortController | null>(null);
  const remaining = useCooldownSeconds(
    phase.kind === "cooldown" ? phase.until : null,
  );

  const running = phase.kind === "running";
  const cooling = phase.kind === "cooldown" && remaining > 0;

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running || cooling) return;

    const form = new FormData(event.currentTarget);
    const location = String(form.get("location") ?? "").trim();
    const category = String(form.get("category") ?? "").trim();
    const minRating = String(form.get("minRating") ?? "").trim();
    const minReviews = String(form.get("minReviews") ?? "").trim();

    const controller = new AbortController();
    abortRef.current = controller;
    setPhase({ kind: "running", stage: "geocoding", completed: 0, total: 0 });

    try {
      const response = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ location, category }),
        signal: controller.signal,
      });

      // Refused by the rate limiter before the stream opened. `Retry-After` is
      // the server's own deadline, so the countdown cannot drift out of step
      // with what the next request will actually be allowed to do.
      if (response.status === 429) {
        const body = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        const seconds = Number(response.headers.get("Retry-After"));

        setPhase({
          kind: "cooldown",
          message: body?.error ?? "Too many searches. Try again shortly.",
          until:
            Date.now() +
            (Number.isFinite(seconds) && seconds > 0 ? seconds : 60) * 1000,
        });
        return;
      }

      // proxy.ts redirects an expired session to /login, which arrives here as
      // an HTML body rather than our stream.
      const contentType = response.headers.get("content-type") ?? "";
      if (!contentType.includes("ndjson")) {
        const message = response.ok
          ? "Your session has expired. Please sign in again."
          : ((await response.json().catch(() => null))?.error ??
            "That search could not be started.");
        setPhase({ kind: "error", message });
        return;
      }

      if (!response.body) {
        setPhase({ kind: "error", message: "No response from the server." });
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      // Read NDJSON: split on newlines, keep any partial trailing line.
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (!line.trim()) continue;

          let event: SearchStreamEvent;
          try {
            event = JSON.parse(line) as SearchStreamEvent;
          } catch {
            continue;
          }

          if (event.type === "progress") {
            setPhase({
              kind: "running",
              stage: event.stage,
              completed: event.completed,
              total: event.total,
            });
          } else if (event.type === "error") {
            setPhase({ kind: "error", message: event.message });
            return;
          } else if (event.type === "done") {
            const params = new URLSearchParams({ search: event.searchId });
            if (placesKeySet && minRating) params.set("minRating", minRating);
            if (placesKeySet && minReviews) params.set("minReviews", minReviews);
            router.push(`/results?${params.toString()}`);
            return;
          }
        }
      }

      // Stream ended without a done or error event.
      setPhase({
        kind: "error",
        message: "The search ended unexpectedly. Please try again.",
      });
    } catch (cause) {
      if (controller.signal.aborted) {
        setPhase({ kind: "idle" });
        return;
      }
      setPhase({
        kind: "error",
        message:
          cause instanceof Error
            ? cause.message
            : "That search could not be completed.",
      });
    } finally {
      abortRef.current = null;
    }
  }

  return (
    <div className="space-y-6">
      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="location" className="block text-sm font-medium">
              Location
            </label>
            <input
              id="location"
              name="location"
              required
              disabled={running}
              className={FIELD_CLASS}
              placeholder="Austin, TX"
            />
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              A town, city or region. Add a state or country if the name is
              ambiguous.
            </p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="category" className="block text-sm font-medium">
              Business category
            </label>
            <input
              id="category"
              name="category"
              required
              disabled={running}
              list="lead-categories"
              className={FIELD_CLASS}
              placeholder="dentists"
            />
            <datalist id="lead-categories">
              {categories.map((category) => (
                <option key={category.slug} value={category.label} />
              ))}
            </datalist>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Pick from the list or type your own trade.
            </p>
          </div>
        </div>

        <fieldset
          disabled={!placesKeySet || running}
          title={placesKeySet ? undefined : PLACES_KEY_TOOLTIP}
          className="rounded-lg border border-zinc-200 p-4 disabled:opacity-60 dark:border-zinc-800"
        >
          <legend className="px-1 text-sm font-medium">
            Quality filters
            {!placesKeySet ? (
              <span className="ml-2 rounded bg-zinc-100 px-1.5 py-0.5 text-xs font-normal text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
                Needs a Places API key
              </span>
            ) : null}
          </legend>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="minRating" className="block text-sm font-medium">
                Minimum rating
              </label>
              <input
                id="minRating"
                name="minRating"
                type="number"
                min={0}
                max={5}
                step={0.1}
                className={FIELD_CLASS}
                placeholder="4.0"
                aria-describedby="quality-filters-hint"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="minReviews" className="block text-sm font-medium">
                Minimum reviews
              </label>
              <input
                id="minReviews"
                name="minReviews"
                type="number"
                min={0}
                step={1}
                className={FIELD_CLASS}
                placeholder="20"
                aria-describedby="quality-filters-hint"
              />
            </div>
          </div>

          <p
            id="quality-filters-hint"
            className="mt-3 text-xs text-zinc-500 dark:text-zinc-400"
          >
            {placesKeySet
              ? "A well-reviewed business with no website is a stronger pitch than a quiet one."
              : PLACES_KEY_TOOLTIP}
          </p>
        </fieldset>

        {phase.kind === "error" ? (
          <p role="alert" className={ALERT_CLASS}>
            {phase.message}
          </p>
        ) : null}

        {/*
          Amber rather than red: being paced is not a failure, and the message
          already explains itself. The countdown is what makes it bearable —
          "try again shortly" with no number is the part people find annoying.
        */}
        {phase.kind === "cooldown" ? (
          <div
            role="alert"
            className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-300"
          >
            <p>{phase.message}</p>
            {remaining > 0 ? (
              <p className="mt-1 text-xs">
                You can search again in {formatCountdown(remaining)}.
              </p>
            ) : (
              <p className="mt-1 text-xs">You can search again now.</p>
            )}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={running || cooling}
            className={`${SUBMIT_CLASS} sm:w-auto sm:px-5`}
          >
            {running
              ? "Searching…"
              : cooling
                ? `Wait ${formatCountdown(remaining)}`
                : "Find leads"}
          </button>

          {running ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="text-sm text-zinc-600 underline-offset-2 hover:underline dark:text-zinc-400"
            >
              Cancel
            </button>
          ) : null}
        </div>
      </form>

      {running ? <SearchProgress phase={phase} /> : null}
    </div>
  );
}

/**
 * Seconds left until `until`, ticking down to 0. Returns 0 when not cooling.
 *
 * The clock is an external mutable source, so it is read through
 * `useSyncExternalStore` rather than during render — the value is derived from
 * the deadline each time rather than decremented from a counter. Decrementing
 * drifts: a backgrounded tab stops firing timers and would come back showing
 * wherever it left off instead of the truth.
 *
 * The server snapshot is 0, which is also what the client reads while `until` is
 * null, so there is nothing to mismatch on hydration.
 */
function useCooldownSeconds(until: number | null): number {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (until === null) return () => {};

      const timer = setInterval(onChange, 1000);
      return () => clearInterval(timer);
    },
    [until],
  );

  const getSnapshot = useCallback(
    () =>
      until === null
        ? 0
        : Math.max(0, Math.ceil((until - Date.now()) / 1000)),
    [until],
  );

  return useSyncExternalStore(subscribe, getSnapshot, () => 0);
}

function formatCountdown(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest === 0 ? `${minutes}m` : `${minutes}m ${rest}s`;
}

function SearchProgress({
  phase,
}: {
  phase: Extract<Phase, { kind: "running" }>;
}) {
  const { stage, completed, total } = phase;
  const countable = total > 0;
  const percent = countable ? Math.round((completed / total) * 100) : 0;

  return (
    <div
      role="status"
      aria-live="polite"
      className="rounded-lg border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-900"
    >
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="flex items-center gap-2">
          <span
            aria-hidden
            className="size-3 animate-spin rounded-full border-2 border-zinc-300 border-t-zinc-700 dark:border-zinc-700 dark:border-t-zinc-200"
          />
          {STAGE_LABELS[stage]}
          {countable ? ` — ${completed} of ${total}` : "…"}
        </span>
        {countable ? (
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            {percent}%
          </span>
        ) : null}
      </div>

      {countable ? (
        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
          <div
            className="h-full rounded-full bg-zinc-900 transition-[width] duration-200 dark:bg-zinc-100"
            style={{ width: `${percent}%` }}
          />
        </div>
      ) : null}

      <p className="mt-3 text-xs text-zinc-500 dark:text-zinc-400">
        Every business with a listed website gets a live check, so this usually
        takes 10-30 seconds.
      </p>
    </div>
  );
}
