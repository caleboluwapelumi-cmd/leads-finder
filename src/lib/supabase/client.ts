import { createBrowserClient } from "@supabase/ssr";

import { getSupabaseEnv } from "./env";

/**
 * Supabase client for use in Client Components.
 *
 * Only ever sees the anon key — Row Level Security is what protects the data.
 * Never call Overpass/Places/website checks from here; those are server-only
 * (see AGENTS.md conventions).
 */
export function createSupabaseBrowserClient() {
  const { url, anonKey } = getSupabaseEnv();

  return createBrowserClient(url, anonKey);
}
