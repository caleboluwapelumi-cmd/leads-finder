import Link from "next/link";

import { PageHeader } from "@/components/page-header";
import { listCategories } from "@/lib/leads/categories";
import { hasPlacesApiKey } from "@/lib/leads/settings";
import { listRecentSearches } from "@/lib/leads/store";

import { SearchForm } from "./_components/search-form";

export default async function SearchPage() {
  const [placesKeySet, recent] = await Promise.all([
    hasPlacesApiKey(),
    listRecentSearches(5),
  ]);

  return (
    <>
      <PageHeader
        title="Search"
        description="Find local businesses without a working website."
      />

      <SearchForm categories={listCategories()} placesKeySet={placesKeySet} />

      {recent.length > 0 ? (
        <section className="mt-10">
          <h2 className="text-sm font-medium text-zinc-600 dark:text-zinc-400">
            Recent searches
          </h2>
          <ul className="mt-3 divide-y divide-zinc-200 border-y border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
            {recent.map((search) => (
              <li key={search.id}>
                <Link
                  href={`/results?search=${search.id}`}
                  className="flex items-baseline justify-between gap-4 py-2.5 text-sm hover:underline"
                >
                  <span>
                    <span className="font-medium">{search.query_category}</span>
                    <span className="text-zinc-500 dark:text-zinc-400">
                      {" in "}
                      {search.query_location}
                    </span>
                  </span>
                  <time
                    dateTime={search.created_at}
                    className="shrink-0 text-xs text-zinc-500 dark:text-zinc-400"
                  >
                    {new Date(search.created_at).toLocaleDateString()}
                  </time>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
