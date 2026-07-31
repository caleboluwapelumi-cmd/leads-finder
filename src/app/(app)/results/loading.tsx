import { PageHeader } from "@/components/page-header";

import { LeadListSkeleton } from "../_components/lead-list-skeleton";

/**
 * The header is real and the table is a skeleton, because only one of the two is
 * actually unknown while loading — the page title never changes, and blanking it
 * out would make a fast query look like a flash of empty page.
 */
export default function ResultsLoading() {
  return (
    <>
      <PageHeader
        title="Results"
        description="Leads from your saved searches, ranked by how pitchable they are."
      />
      <LeadListSkeleton />
    </>
  );
}
