import Link from "next/link";

import { isEnrichableGap } from "@/lib/leads/enrich-places";
import { WEBSITE_STATUS_ORDER, compareByProspectValue } from "@/lib/leads/status";
import type { LeadRow } from "@/lib/leads/store";
import type { WebsiteStatus } from "@/lib/leads/types";

import {
  SORT_OPTIONS,
  buildHref,
  parseStatuses,
  resolveSort,
  type RawParams,
} from "../_lib/lead-list-params";
import { EnrichGapsBar } from "./enrich-gaps-bar";
import { ExportCsvButton } from "./export-csv-button";
import { OutreachSelect } from "./outreach-select";
import { StatusBadge } from "./status-badge";
import { StatusFilter, type StatusFilterItem } from "./status-filter";

/**
 * The filterable lead table, shared by /results (one search) and /leads (every
 * search). Both take the same rows and the same query params; only where the
 * rows come from differs.
 *
 * Status filtering and sorting happen here rather than in SQL because the filter
 * chips need a per-status count of the *unfiltered* set, which one pass over the
 * rows gives for free.
 */
export function LeadListView({
  leads,
  params,
  basePath,
  placesKeySet,
  emptyState,
  exportName,
}: {
  /** Already narrowed by any rating/review filters, but not by status. */
  leads: LeadRow[];
  params: RawParams;
  basePath: string;
  placesKeySet: boolean;
  /** Shown when there are no rows at all. */
  emptyState: { title: string; body: string; action: EmptyAction };
  /** Slugified into the CSV filename, e.g. `["dentists", "Austin, TX"]`. */
  exportName: string[];
}) {
  const activeStatuses = parseStatuses(params.status);
  const sort = resolveSort(params);

  const counts = new Map<WebsiteStatus, number>();
  for (const lead of leads) {
    counts.set(lead.website_status, (counts.get(lead.website_status) ?? 0) + 1);
  }

  const filtered =
    activeStatuses.length > 0
      ? leads.filter((lead) => activeStatuses.includes(lead.website_status))
      : leads;

  const visible = [...filtered].sort((a, b) =>
    sort === "name" ? a.name.localeCompare(b.name) : compareByProspectValue(a, b),
  );

  // Scoped to `visible`, not `leads`: enrichment spends the user's metered
  // Google quota, so "enrich gaps" means the gaps they are actually looking at.
  // Filtering to one status first is how you work a long list in passes.
  const gapLeadIds = visible
    .filter((lead) => isEnrichableGap(lead.website_status))
    .map((lead) => lead.id);

  // Only offer a chip for a status that is present, so the bar reflects these
  // rows rather than the enum.
  const filterItems: StatusFilterItem[] = WEBSITE_STATUS_ORDER.filter(
    (status) => (counts.get(status) ?? 0) > 0 || activeStatuses.includes(status),
  ).map((status) => {
    const active = activeStatuses.includes(status);
    const nextStatuses = active
      ? activeStatuses.filter((entry) => entry !== status)
      : [...activeStatuses, status];

    return {
      status,
      count: counts.get(status) ?? 0,
      active,
      href: buildHref(basePath, params, {
        status: nextStatuses.length > 0 ? nextStatuses.join(",") : null,
      }),
    };
  });

  if (leads.length === 0) {
    return <EmptyState {...emptyState} />;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <StatusFilter
          items={filterItems}
          clearHref={buildHref(basePath, params, { status: null })}
          anyActive={activeStatuses.length > 0}
        />

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
          {/* Exports `visible`, not `leads` — what you see is what you get. */}
          <ExportCsvButton leads={visible} filenameParts={exportName} />

          <span className="text-zinc-500 dark:text-zinc-400">Sort</span>
          {SORT_OPTIONS.map((option) => (
            <Link
              key={option.value}
              href={buildHref(basePath, params, {
                sort: option.value === "prospects" ? null : option.value,
              })}
              aria-current={sort === option.value ? "true" : undefined}
              className={`rounded px-2 py-1 font-medium transition-colors ${
                sort === option.value
                  ? "bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100"
                  : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
              }`}
            >
              {option.label}
            </Link>
          ))}
        </div>
      </div>

      {/*
        One Places-shaped strip, in one of two states. Without a key it explains
        the empty rating columns; with one it offers the gap check over exactly
        the leads on screen. Nothing in between: leads-claude.md asks for the
        feature to be either available or clearly absent, never partial.
      */}
      {placesKeySet ? (
        <EnrichGapsBar leadIds={gapLeadIds} />
      ) : (
        <p className="rounded-md bg-zinc-50 px-3 py-2 text-xs text-zinc-600 dark:bg-zinc-900 dark:text-zinc-400">
          Rating and review columns stay empty until a Google Places API key is
          saved in Settings — OpenStreetMap does not carry that data.
        </p>
      )}

      {visible.length === 0 ? (
        <EmptyState
          title="No leads with that status"
          body="Nothing here matches the status filter you picked."
          action={{
            href: buildHref(basePath, params, { status: null }),
            label: "Clear filters",
          }}
        />
      ) : (
        <>
          {/*
            Two presentations of the same rows. Eight columns need ~56rem, and
            sideways-scrolling to reach the website status — the one column this
            whole tool exists to show — is not a usable phone experience. Below
            `md` the rows become cards that lead with name and status instead.
          */}
          <LeadCards leads={visible} />
          <LeadsTable leads={visible} />
        </>
      )}
    </div>
  );
}

function LeadCards({ leads }: { leads: LeadRow[] }) {
  return (
    <ul className="space-y-3 md:hidden">
      {leads.map((lead) => (
        <li
          key={lead.id}
          className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="font-medium break-words">{lead.name}</p>
              {lead.category ? (
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  {lead.category}
                </p>
              ) : null}
            </div>
            <div className="shrink-0">
              <StatusBadge
                status={lead.website_status}
                socialPlatform={lead.social_platform}
              />
            </div>
          </div>

          {lead.website_url ? (
            <a
              href={lead.website_url}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="mt-2 block truncate text-xs text-zinc-500 hover:underline dark:text-zinc-400"
            >
              {lead.website_url.replace(/^https?:\/\//, "")}
            </a>
          ) : null}

          {lead.address ? (
            <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
              {lead.address}
            </p>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            {lead.phone ? (
              // A full-width tap target on the one action you actually take
              // from a phone.
              <a
                href={`tel:${lead.phone.replace(/\s+/g, "")}`}
                className="font-medium hover:underline"
              >
                {lead.phone}
              </a>
            ) : null}
            {lead.rating !== null ? (
              <span className="text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
                {lead.rating}
                {lead.review_count !== null
                  ? ` · ${lead.review_count} review${lead.review_count === 1 ? "" : "s"}`
                  : ""}
              </span>
            ) : null}
          </div>

          <div className="mt-3 border-t border-zinc-100 pt-3 dark:border-zinc-800/70">
            <OutreachSelect
              leadId={lead.id}
              value={lead.outreach_status}
              leadName={lead.name}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

function LeadsTable({ leads }: { leads: LeadRow[] }) {
  return (
    // Horizontal scroll is contained here so the page body never scrolls
    // sideways at intermediate widths.
    <div className="hidden overflow-x-auto rounded-lg border border-zinc-200 md:block dark:border-zinc-800">
      <table className="w-full min-w-[56rem] border-collapse text-sm">
        <thead>
          <tr className="border-b border-zinc-200 bg-zinc-50 text-left text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
            <Th>Business</Th>
            <Th>Address</Th>
            <Th>Phone</Th>
            <Th className="text-right">Rating</Th>
            <Th className="text-right">Reviews</Th>
            <Th>Website</Th>
            <Th>Source</Th>
            <Th>Outreach</Th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
          {leads.map((lead) => (
            <tr
              key={lead.id}
              className="align-top hover:bg-zinc-50/60 dark:hover:bg-zinc-900/40"
            >
              <Td>
                <span className="font-medium">{lead.name}</span>
                {lead.category ? (
                  <span className="mt-0.5 block text-xs text-zinc-500 dark:text-zinc-400">
                    {lead.category}
                  </span>
                ) : null}
              </Td>
              <Td className="max-w-[18rem] text-zinc-600 dark:text-zinc-400">
                {lead.address ?? <Empty />}
              </Td>
              <Td className="whitespace-nowrap">
                {lead.phone ? (
                  <a
                    href={`tel:${lead.phone.replace(/\s+/g, "")}`}
                    className="hover:underline"
                  >
                    {lead.phone}
                  </a>
                ) : (
                  <Empty />
                )}
              </Td>
              <Td className="text-right tabular-nums">
                {lead.rating ?? <Empty />}
              </Td>
              <Td className="text-right tabular-nums">
                {lead.review_count ?? <Empty />}
              </Td>
              <Td>
                <StatusBadge
                  status={lead.website_status}
                  socialPlatform={lead.social_platform}
                />
                {lead.website_url ? (
                  <a
                    href={lead.website_url}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="mt-1 block max-w-[14rem] truncate text-xs text-zinc-500 hover:underline dark:text-zinc-400"
                  >
                    {lead.website_url.replace(/^https?:\/\//, "")}
                  </a>
                ) : null}
              </Td>
              <Td className="text-xs whitespace-nowrap text-zinc-500 dark:text-zinc-400">
                {lead.source === "osm" ? "OpenStreetMap" : "Google Places"}
              </Td>
              <Td>
                <OutreachSelect
                  leadId={lead.id}
                  value={lead.outreach_status}
                  leadName={lead.name}
                />
              </Td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Th({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <th scope="col" className={`px-3 py-2.5 font-medium ${className}`}>
      {children}
    </th>
  );
}

function Td({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <td className={`px-3 py-3 ${className}`}>{children}</td>;
}

function Empty() {
  return <span className="text-zinc-400 dark:text-zinc-600">—</span>;
}

export type EmptyAction = { href: string; label: string };

export function EmptyState({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action: EmptyAction;
}) {
  return (
    <div className="rounded-lg border border-dashed border-zinc-300 p-10 text-center dark:border-zinc-700">
      <p className="text-sm font-medium">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-zinc-500 dark:text-zinc-400">
        {body}
      </p>
      <Link
        href={action.href}
        className="mt-4 inline-block text-sm font-medium underline underline-offset-2"
      >
        {action.label}
      </Link>
    </div>
  );
}
