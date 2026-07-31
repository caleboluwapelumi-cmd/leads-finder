import Link from "next/link";

/**
 * Root 404. Lives outside `(app)`, so it renders without the sidebar — an
 * unmatched URL is as likely to be hit signed out as signed in, and the nav
 * would be a dead frame around it either way.
 */
export default function NotFound() {
  return (
    <main className="flex flex-1 items-center justify-center px-6 py-16">
      <div className="max-w-md text-center">
        <p className="text-xs font-medium tracking-widest text-zinc-400 uppercase dark:text-zinc-600">
          404
        </p>
        <h1 className="mt-2 text-lg font-semibold tracking-tight">
          Page not found
        </h1>
        <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
          That link does not point anywhere in Lead Finder.
        </p>
        <Link
          href="/search"
          className="mt-6 inline-block rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-zinc-800 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
        >
          Go to search
        </Link>
      </div>
    </main>
  );
}
