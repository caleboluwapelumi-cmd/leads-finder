/**
 * The wire protocol between the streaming search endpoint and the search form.
 *
 * Newline-delimited JSON: one of these objects per line. A search takes 10-30
 * seconds, most of it spent checking websites one lead at a time, so the client
 * needs to hear about that as it happens rather than staring at a spinner.
 */

import type { SearchStage } from "./search";
import type { StatusCounts } from "./search";

export type SearchStreamEvent =
  | {
      type: "progress";
      stage: SearchStage;
      /** 0 for stages that aren't countable. */
      completed: number;
      total: number;
    }
  | {
      type: "done";
      searchId: string;
      /** Leads found, before any display filtering. */
      total: number;
      statusCounts: StatusCounts;
      /** Resolved place name, e.g. "Austin, Travis County, Texas". */
      place: string;
      /** Resolved category label, e.g. "Dentist". */
      category: string;
    }
  | {
      type: "error";
      /** A `LeadSourceErrorCode`, or "unknown". */
      code: string;
      message: string;
    };

/** Human copy for each stage, shown while the search runs. */
export const STAGE_LABELS: Record<SearchStage, string> = {
  geocoding: "Looking up the location",
  querying: "Searching OpenStreetMap",
  checking: "Checking websites",
};
