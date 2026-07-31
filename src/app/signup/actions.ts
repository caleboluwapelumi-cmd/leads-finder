"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { createSupabaseServerClient } from "@/lib/supabase/server";

export type SignupState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "check_email"; email: string };

// The initial state deliberately lives in signup-form.tsx, not here. A
// "use server" file may only export async functions — every export becomes a
// callable server reference — so exporting a plain object from this module is a
// runtime error. `export type` is fine: types are erased before that check.

async function getOrigin() {
  const headerList = await headers();
  const origin = headerList.get("origin");
  if (origin) return origin;

  const host = headerList.get("host") ?? "localhost:3000";
  const protocol = host.startsWith("localhost") ? "http" : "https";
  return `${protocol}://${host}`;
}

export async function signUp(
  _prevState: SignupState,
  formData: FormData,
): Promise<SignupState> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");

  if (!email || !password) {
    return { status: "error", message: "Email and password are both required." };
  }

  if (password.length < 8) {
    return {
      status: "error",
      message: "Password must be at least 8 characters.",
    };
  }

  const supabase = await createSupabaseServerClient();
  const origin = await getOrigin();

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: { emailRedirectTo: `${origin}/auth/confirm` },
  });

  if (error) {
    return { status: "error", message: error.message };
  }

  // Two possible outcomes, depending on whether the project requires email
  // confirmation:
  //   * confirmation off (mailer_autoconfirm) -> a session comes back and the
  //     user is signed in immediately
  //   * confirmation on                       -> session is null, and the user
  //     must click the emailed link before they can sign in
  if (data.session) {
    redirect("/search");
  }

  return { status: "check_email", email };
}
