import Link from "next/link";

import { SignupForm } from "./signup-form";

export default function SignupPage() {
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

        <h1 className="text-xl font-semibold tracking-tight">Create account</h1>
        <p className="mt-1 mb-6 text-sm text-zinc-600 dark:text-zinc-400">
          Already have one?{" "}
          <Link href="/login" className="font-medium underline underline-offset-2">
            Sign in
          </Link>
        </p>

        <SignupForm />
      </div>
    </div>
  );
}
