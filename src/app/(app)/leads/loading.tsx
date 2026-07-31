import { PageHeader } from "@/components/page-header";

import { LeadListSkeleton } from "../_components/lead-list-skeleton";

export default function LeadsLoading() {
  return (
    <>
      <PageHeader
        title="All leads"
        description="Every business you have collected, across all searches."
      />
      {/* Taller than /results: this view is every lead across every search. */}
      <LeadListSkeleton rows={12} />
    </>
  );
}
