"use client";

import Link from "next/link";
import { useActionState } from "react";

import { ALERT_CLASS, FIELD_CLASS, SUBMIT_CLASS } from "@/components/form-styles";

import { signUp, type SignupState } from "./actions";

const INITIAL_STATE: SignupState = { status: "idle" };

export function SignupForm() {
  const [state, formAction, pending] = useActionState(signUp, INITIAL_STATE);

  if (state.status === "check_email") {
    return (
      <div className="space-y-3">
        <div className="rounded-md bg-emerald-50 px-3 py-3 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
          <p className="font-medium">Check your email</p>
          <p className="mt-1">
            We sent a confirmation link to{" "}
            <span className="font-medium">{state.email}</span>. You need to click
            it before you can sign in.
          </p>
        </div>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Already confirmed?{" "}
          <Link href="/login" className="font-medium underline underline-offset-2">
            Sign in
          </Link>
        </p>
      </div>
    );
  }

  return (
    <form action={formAction} className="space-y-4">
      <div className="space-y-1.5">
        <label htmlFor="email" className="block text-sm font-medium">
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          className={FIELD_CLASS}
          placeholder="you@example.com"
        />
      </div>

      <div className="space-y-1.5">
        <label htmlFor="password" className="block text-sm font-medium">
          Password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          className={FIELD_CLASS}
        />
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          At least 8 characters.
        </p>
      </div>

      {state.status === "error" ? (
        <p role="alert" className={ALERT_CLASS}>
          {state.message}
        </p>
      ) : null}

      <button type="submit" disabled={pending} className={SUBMIT_CLASS}>
        {pending ? "Creating account…" : "Create account"}
      </button>
    </form>
  );
}
