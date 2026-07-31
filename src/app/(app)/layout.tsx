import { redirect } from "next/navigation";

import { signOut } from "@/app/login/actions";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { SidebarNav } from "./_components/sidebar-nav";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createSupabaseServerClient();

  // proxy.ts already gates these routes, but the Next.js docs are explicit that
  // proxy is an optimistic check, not an authorization boundary. Re-check here
  // so a route is never rendered without a verified user.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  return (
    <div className="flex min-h-full flex-1 flex-col md:flex-row">
      <SidebarNav
        account={
          <div className="border-t border-zinc-200 px-4 py-3 md:px-5 dark:border-zinc-800">
            <p
              title={user.email}
              className="truncate text-xs text-zinc-500 dark:text-zinc-400"
            >
              {user.email}
            </p>
            <form action={signOut}>
              <button
                type="submit"
                className="mt-1 text-xs font-medium text-zinc-700 underline-offset-2 hover:underline dark:text-zinc-300"
              >
                Sign out
              </button>
            </form>
          </div>
        }
      />
      <main className="flex-1 px-5 py-8 md:px-10 md:py-10">
        <div className="mx-auto w-full max-w-5xl">{children}</div>
      </main>
    </div>
  );
}
