/**
 * Streaming search endpoint.
 *
 * This is a Route Handler rather than a Server Action, which is a deliberate
 * exception to the "Server Actions for mutations" convention in leads-claude.md.
 * A search takes 10-30 seconds — most of it checking one website at a time — and
 * Server Actions return a single value, so they cannot report progress while the
 * work happens. The build plan asks for real progress ("checking 40 websites…"),
 * and that needs a streamed response.
 *
 * Emits newline-delimited JSON `SearchStreamEvent`s; see `search-events.ts`.
 */

import type { NextRequest } from "next/server";

import { LeadSourceError } from "@/lib/leads/errors";
import { checkSearchRate } from "@/lib/leads/rate-limit";
import { findLeads } from "@/lib/leads/search";
import type { SearchStreamEvent } from "@/lib/leads/search-events";
import { saveSearchResults } from "@/lib/leads/store";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Matches the Overpass cap in `overpass.ts`; anything larger is a typo. */
const MAX_LIMIT = 200;

function badRequest(message: string) {
  return Response.json({ error: message }, { status: 400 });
}

export async function POST(request: NextRequest) {
  // Created up front: this client is used inside the stream, after the response
  // has started, and `cookies()` must be read while the request context is live.
  const supabase = await createSupabaseServerClient();

  // Route Handlers are reachable by direct POST, so authorization is checked
  // here and not assumed from proxy.ts.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return Response.json({ error: "Not signed in." }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return badRequest("Expected a JSON body.");
  }

  const body = payload as {
    location?: unknown;
    category?: unknown;
    limit?: unknown;
  };

  const location =
    typeof body.location === "string" ? body.location.trim() : "";
  const category =
    typeof body.category === "string" ? body.category.trim() : "";

  if (!location) return badRequest("Enter a location.");
  if (!category) return badRequest("Enter a business category.");

  const parsedLimit = Number(body.limit);
  const limit =
    Number.isFinite(parsedLimit) && parsedLimit > 0
      ? Math.min(Math.floor(parsedLimit), MAX_LIMIT)
      : undefined;

  // Checked after validation so a malformed body cannot burn the allowance, and
  // before the stream opens so a refusal is a plain 429 with `Retry-After`
  // rather than an error event the client has to parse out of NDJSON.
  const verdict = checkSearchRate(user.id, location, category);

  if (!verdict.allowed) {
    return Response.json(
      { error: verdict.message, reason: verdict.reason },
      {
        status: 429,
        headers: { "Retry-After": String(verdict.retryAfterSeconds) },
      },
    );
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;

      const send = (event: SearchStreamEvent) => {
        if (closed) return;
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };

      try {
        const result = await findLeads({
          location,
          category,
          limit,
          // If the browser navigates away mid-search, stop hitting Overpass and
          // 40 websites for a result nobody will read.
          signal: request.signal,
          onProgress: (stage, completed, total) =>
            send({ type: "progress", stage, completed, total }),
        });

        const { searchId } = await saveSearchResults({
          supabase,
          userId: user.id,
          location,
          category,
          leads: result.leads,
        });

        send({
          type: "done",
          searchId,
          total: result.leads.length,
          statusCounts: result.statusCounts,
          place: result.place.displayName,
          category: result.category.label,
        });
      } catch (cause) {
        if (request.signal.aborted) {
          // The client is gone; there is nobody to tell.
        } else if (cause instanceof LeadSourceError) {
          send({ type: "error", code: cause.code, message: cause.message });
        } else {
          console.error("Search failed", cause);
          send({
            type: "error",
            code: "unknown",
            message:
              "Something went wrong running that search. Please try again.",
          });
        }
      } finally {
        closed = true;
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      // Stops a proxy buffering the whole body and defeating the point.
      "X-Accel-Buffering": "no",
    },
  });
}
