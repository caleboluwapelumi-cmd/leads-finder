"use client";

import Link from "next/link";
import { useEffect } from "react";

/**
 * Error boundary for the signed-in app.
 *
 * Sits inside `(app)/layout.tsx`, so the sidebar survives and a failed page is a
 * dead panel rather than a dead app — you can still get to another page without
 * reaching for the back button.
 *
 * What lands here is a render-time throw: Supabase unreachable, a migration not
 * applied, RLS refusing a row. Upstream failures (Overpass down, geocoding
 * failed) do *not* — those are `LeadSourceError`s caught in the search route and
 * reported through the stream, where the form can show them next to the inputs
 * that caused them.
 */
export default function AppError({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  useEffect(() => {
    console.error("App route failed", error);
  }, [error]);

  return (
    <div className="rounded-lg border border-red-200 bg-red-50 p-6 dark:border-red-900 dark:bg-red-950/40">
      <h1 className="text-sm font-medium text-red-900 dark:text-red-200">
        This page could not be loaded
      </h1>
      <p className="mt-2 max-w-prose text-sm text-red-800 dark:text-red-300">
        Something failed while fetching your leads. This is usually the database
        being briefly unreachable — your saved searches and leads are not
        affected.
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => unstable_retry()}
          className="rounded-md bg-zinc-900 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-zinc-800 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
        >
          Try again
        </button>
        <Link
          href="/search"
          className="text-sm font-medium underline underline-offset-2"
        >
          Go to search
        </Link>
      </div>

      {/*
        In production React strips the message and leaves only a digest. Showing
        it is the difference between "it broke" and a string you can grep the
        server logs for.
      */}
      {error.digest ? (
        <p className="mt-4 font-mono text-xs text-red-700 dark:text-red-400">
          Reference: {error.digest}
        </p>
      ) : null}
    </div>
  );
}
