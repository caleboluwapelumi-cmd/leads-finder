/**
 * Placeholder for the lead table while its Supabase queries run.
 *
 * Deliberately mirrors the real layout — filter chips, toolbar, table rows — so
 * the page does not jump when the data arrives. A spinner would be less work and
 * a worse answer: these pages are a table, and a table-shaped wait reads as
 * loading rather than as broken.
 */
export function LeadListSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="space-y-4" aria-hidden>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {Array.from({ length: 4 }, (_, index) => (
            <Bar key={index} className="h-6 w-20 rounded-full" />
          ))}
        </div>
        <Bar className="h-6 w-32 rounded" />
      </div>

      <Bar className="h-10 w-full rounded-md" />

      <div className="overflow-hidden rounded-lg border border-zinc-200 dark:border-zinc-800">
        <div className="border-b border-zinc-200 bg-zinc-50 px-3 py-3 dark:border-zinc-800 dark:bg-zinc-900">
          <Bar className="h-3 w-40 rounded" />
        </div>
        <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
          {Array.from({ length: rows }, (_, index) => (
            <div
              key={index}
              className="flex items-center gap-4 px-3 py-4"
              // Staggered so the rows shimmer as a list rather than one block.
              style={{ animationDelay: `${index * 60}ms` }}
            >
              <Bar className="h-3 flex-1 rounded" />
              <Bar className="hidden h-3 w-40 rounded sm:block" />
              <Bar className="hidden h-3 w-24 rounded md:block" />
              <Bar className="h-5 w-16 rounded-full" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Bar({ className = "" }: { className?: string }) {
  return (
    <div
      className={`animate-pulse bg-zinc-100 dark:bg-zinc-800 ${className}`}
    />
  );
}
