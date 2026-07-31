"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV_ITEMS = [
  {
    href: "/search",
    label: "Search",
    // magnifying glass
    path: "M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z",
  },
  {
    href: "/results",
    label: "Results",
    // list
    path: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  },
  {
    href: "/leads",
    label: "All Leads",
    // stacked layers
    path: "M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5",
  },
  {
    href: "/settings",
    label: "Settings",
    // sliders
    path: "M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6",
  },
];

export function SidebarNav({ account }: { account?: React.ReactNode }) {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Main"
      className="flex flex-col border-b border-zinc-200 md:min-h-screen md:w-60 md:shrink-0 md:border-r md:border-b-0 dark:border-zinc-800"
    >
      <div className="flex items-center gap-2 px-4 py-4 md:px-5">
        <span className="grid size-7 place-items-center rounded-md bg-zinc-900 text-xs font-bold text-white dark:bg-white dark:text-zinc-900">
          LF
        </span>
        <span className="text-sm font-semibold tracking-tight">
          Lead Finder
        </span>
      </div>

      <ul className="flex gap-1 overflow-x-auto px-2 pb-2 md:flex-col md:overflow-visible md:px-3">
        {NAV_ITEMS.map((item) => {
          const isActive =
            pathname === item.href || pathname.startsWith(`${item.href}/`);

          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={`flex items-center gap-2.5 rounded-md px-3 py-2 text-sm whitespace-nowrap transition-colors ${
                  isActive
                    ? "bg-zinc-100 font-medium text-zinc-900 dark:bg-zinc-800 dark:text-zinc-50"
                    : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100"
                }`}
              >
                <svg
                  aria-hidden
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.75}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="size-4 shrink-0"
                >
                  <path d={item.path} />
                </svg>
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>

      {account ? <div className="mt-auto">{account}</div> : null}
    </nav>
  );
}
