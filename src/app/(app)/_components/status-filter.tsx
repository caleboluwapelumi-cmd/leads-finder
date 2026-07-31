import Link from "next/link";

import { WEBSITE_STATUS_HINTS, WEBSITE_STATUS_LABELS } from "@/lib/leads/status";
import type { WebsiteStatus } from "@/lib/leads/types";

export type StatusFilterItem = {
  status: WebsiteStatus;
  count: number;
  /** URL with this status toggled on or off. */
  href: string;
  active: boolean;
};

/**
 * Status filter as links rather than a client-side control, so the filtered view
 * is a real URL — shareable, bookmarkable, and back-button friendly.
 */
export function StatusFilter({
  items,
  clearHref,
  anyActive,
}: {
  items: StatusFilterItem[];
  clearHref: string;
  anyActive: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Link
        href={clearHref}
        aria-current={anyActive ? undefined : "true"}
        className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
          anyActive
            ? "border-zinc-300 text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-900"
            : "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900"
        }`}
      >
        All
      </Link>

      {items.map((item) => (
        <Link
          key={item.status}
          href={item.href}
          title={WEBSITE_STATUS_HINTS[item.status]}
          aria-current={item.active ? "true" : undefined}
          className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
            item.active
              ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900"
              : "border-zinc-300 text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-900"
          }`}
        >
          {WEBSITE_STATUS_LABELS[item.status]}
          <span className={item.active ? "opacity-70" : "opacity-60"}>
            {" "}
            {item.count}
          </span>
        </Link>
      ))}
    </div>
  );
}
