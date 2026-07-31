import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

import { getSupabaseEnv } from "./env";

/**
 * Supabase client for Server Components, Server Actions and Route Handlers.
 *
 * Must be created per-request — never hoist this into a module-level singleton,
 * or one request's session can leak into another's.
 *
 * Note: `cookies()` is async in Next.js 16 (sync access was removed in v16),
 * so this factory is async too.
 */
export async function createSupabaseServerClient() {
  const { url, anonKey } = getSupabaseEnv();
  const cookieStore = await cookies();

  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Server Components cannot write cookies. This is safe to ignore as
          // long as proxy.ts refreshes the session on every request (Phase 1) —
          // that is where the refreshed tokens actually get persisted.
        }
      },
    },
  });
}
