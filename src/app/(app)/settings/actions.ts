"use server";

// Only async functions may be exported from a "use server" file — every export
// becomes a callable server reference. `export type` is safe; types are erased.

import { revalidatePath } from "next/cache";

import { verifyPlacesApiKey, PlacesError } from "@/lib/leads/places";
import { SecretKeyMissingError } from "@/lib/leads/secret-box";
import { clearPlacesApiKey, savePlacesApiKey } from "@/lib/leads/settings";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Note what is *not* here: no `apiKey` field, on any branch.
 *
 * A Server Action's return value is serialized to the browser, so a key echoed
 * back "just to show it saved" would be sitting in the RSC payload — which is
 * exactly the leak the write-only requirement in leads-claude.md exists to
 * prevent. The page re-renders from `placesSettingsStatus()` instead, which only
 * ever produces booleans.
 */
export type PlacesKeyState = {
  error: string | null;
  notice: string | null;
};

export const INITIAL_PLACES_KEY_STATE: PlacesKeyState = {
  error: null,
  notice: null,
};

/**
 * A Google API key is `AIza` + 35 more characters. Checked before spending a
 * request on it, so an obvious paste error ("AIza…" with the ellipsis, or a
 * whole `https://console.cloud.google.com/...` URL) gets a useful message
 * instead of a generic rejection from Google.
 */
const GOOGLE_API_KEY_PATTERN = /^AIza[0-9A-Za-z_-]{35}$/;

export async function savePlacesKey(
  _prevState: PlacesKeyState,
  formData: FormData,
): Promise<PlacesKeyState> {
  const supabase = await createSupabaseServerClient();

  // Reachable by direct POST, so the session is checked here rather than assumed
  // from the fact that a form was rendered.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "Your session has expired.", notice: null };
  }

  const apiKey = String(formData.get("apiKey") ?? "").trim();

  if (!apiKey) {
    return { error: "Paste an API key first.", notice: null };
  }

  if (!GOOGLE_API_KEY_PATTERN.test(apiKey)) {
    return {
      error:
        "That does not look like a Google API key. They start with “AIza” and are 39 characters long.",
      notice: null,
    };
  }

  // Verified before storing. Without this, a wrong key is accepted silently and
  // only surfaces later as a failed enrichment, on a page with no good way to
  // explain that the problem is a setting two screens away.
  try {
    await verifyPlacesApiKey(apiKey);
  } catch (cause) {
    if (cause instanceof PlacesError) {
      return { error: cause.message, notice: null };
    }
    throw cause;
  }

  try {
    await savePlacesApiKey({ userId: user.id, apiKey, client: supabase });
  } catch (cause) {
    if (cause instanceof SecretKeyMissingError) {
      return { error: cause.message, notice: null };
    }
    return {
      error:
        cause instanceof Error ? cause.message : "Could not save that key.",
      notice: null,
    };
  }

  // Every Places-gated control on these pages reads the saved-key boolean.
  revalidatePath("/settings");
  revalidatePath("/search");
  revalidatePath("/results");
  revalidatePath("/leads");

  return {
    error: null,
    notice: "API key verified and saved. Ratings, review counts and gap enrichment are now available.",
  };
}

/**
 * Removing takes no input, so it is called directly from a transition rather
 * than through `useActionState` — there is no form to enhance and no payload to
 * carry, and the result still needs somewhere to be displayed.
 */
export async function removePlacesKey(): Promise<PlacesKeyState> {
  const supabase = await createSupabaseServerClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "Your session has expired.", notice: null };
  }

  try {
    await clearPlacesApiKey({ userId: user.id, client: supabase });
  } catch (cause) {
    return {
      error:
        cause instanceof Error ? cause.message : "Could not remove that key.",
      notice: null,
    };
  }

  revalidatePath("/settings");
  revalidatePath("/search");
  revalidatePath("/results");
  revalidatePath("/leads");

  return {
    error: null,
    notice:
      "API key removed. Rating filters and gap enrichment are hidden again.",
  };
}
