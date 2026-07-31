import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";

import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Lands the email-confirmation link.
 *
 * Handles both shapes Supabase can send, so it works whether or not the email
 * template has been customised:
 *
 *   * `token_hash` + `type` — from a template using `{{ .TokenHash }}`. Works
 *     cross-device, because it needs no PKCE verifier from the originating
 *     browser.
 *   * `code` — the default `{{ .ConfirmationURL }}` under the PKCE flow. Only
 *     works in the same browser that started the signup.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;

  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;
  const code = searchParams.get("code");

  const nextParam = searchParams.get("next");
  const next =
    nextParam?.startsWith("/") && !nextParam.startsWith("//")
      ? nextParam
      : "/search";

  const supabase = await createSupabaseServerClient();

  const failed = (message: string) =>
    NextResponse.redirect(
      new URL(`/login?error=${encodeURIComponent(message)}`, origin),
    );

  if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({
      type,
      token_hash: tokenHash,
    });
    return error ? failed(error.message) : NextResponse.redirect(new URL(next, origin));
  }

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    return error ? failed(error.message) : NextResponse.redirect(new URL(next, origin));
  }

  return failed("That confirmation link is invalid or has already been used.");
}
