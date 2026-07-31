import Link from "next/link";

import { ALERT_CLASS } from "@/components/form-styles";

import { LoginForm } from "./login-form";

export default async function LoginPage(props: PageProps<"/login">) {
  // searchParams is a Promise in Next.js 16.
  const { redirectTo, error } = await props.searchParams;

  return (
    <div className="flex flex-1 items-center justify-center px-5 py-16">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-2">
          <span className="grid size-7 place-items-center rounded-md bg-zinc-900 text-xs font-bold text-white dark:bg-white dark:text-zinc-900">
            LF
          </span>
          <span className="text-sm font-semibold tracking-tight">
            Lead Finder
          </span>
        </div>

        <h1 className="text-xl font-semibold tracking-tight">Sign in</h1>
        <p className="mt-1 mb-6 text-sm text-zinc-600 dark:text-zinc-400">
          Need an account?{" "}
          <Link
            href="/signup"
            className="font-medium underline underline-offset-2"
          >
            Sign up
          </Link>
        </p>

        {/* Surfaced by /auth/confirm when a confirmation link fails. */}
        {typeof error === "string" && error ? (
          <p role="alert" className={`${ALERT_CLASS} mb-4`}>
            {error}
          </p>
        ) : null}

        <LoginForm
          redirectTo={typeof redirectTo === "string" ? redirectTo : "/search"}
        />
      </div>
    </div>
  );
}
