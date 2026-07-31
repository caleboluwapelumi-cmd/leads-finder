/**
 * Regression test for the one bug class that every static check misses.
 *
 *   npm run smoke:actions
 *
 * A `"use server"` file may only export async functions. Exporting anything else
 * — a constant, an object — is a runtime error that `next build`, `eslint` and
 * `tsc --noEmit` all report as clean. It only fires when the action is actually
 * invoked, which is why it reached production once already (SIGNUP_INITIAL_STATE
 * exported from signup/actions.ts).
 *
 * So this invokes every Server Action over real HTTP and asserts each one runs
 * its own body. Each check names the behaviour it expects, so a 500 carrying
 * "can only export async functions" fails loudly rather than silently passing.
 *
 * Action ids are read out of the built client chunks. They are content hashes
 * that change whenever the action's module does, and guessing at them is unsafe:
 * an earlier manual attempt picked `signOut` by accident and destroyed the test
 * session mid-run.
 *
 * Set SMOKE_TEST_EMAIL / SMOKE_TEST_PASSWORD in .env.local to reuse one test
 * account. Without them a throwaway account is created per run and has to be
 * deleted by hand, since removing an auth user needs a service-role key.
 */

import { createClient, type Session } from "@supabase/supabase-js";
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const BASE_URL = process.env.SMOKE_BASE_URL ?? "http://localhost:3000";
const MAX_CHUNK_SIZE = 3180;

let failures = 0;
let managedServer: ChildProcess | null = null;

function pass(label: string, detail = "") {
  console.log(`  ✓ ${label}${detail ? ` — ${detail}` : ""}`);
}

function fail(label: string, detail: string) {
  failures += 1;
  console.log(`  ✗ ${label}\n      ${detail}`);
}

/**
 * The assertion that matters. Every action response is run through this: if the
 * body carries the "use server" export error, the action never executed.
 */
function assertActionExecuted(label: string, status: number, body: string) {
  if (body.includes("can only export async functions")) {
    fail(
      label,
      `action did not execute: a "use server" file exports a non-function (http ${status})`,
    );
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Action id discovery
// ---------------------------------------------------------------------------

function walk(dir: string, out: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }

  for (const entry of entries) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (full.endsWith(".js")) out.push(full);
  }
  return out;
}

/**
 * Maps exported action name -> action id by scanning client chunks.
 *
 * Two shapes appear depending on build mode, so both are matched:
 *   createServerReference)("<id>",callServer,void 0,findSourceMapURL,"<name>")
 *   {"<id>":{"name":"<name>"          (escaped inside a dev chunk string)
 */
function discoverActionIds(): Map<string, string> {
  const found = new Map<string, string>();

  const patterns = [
    /createServerReference\)\("([a-f0-9]{16,})"[^)]*?"([A-Za-z0-9_$]+)"\)/g,
    /\\?"([a-f0-9]{16,})\\?":\{\\?"name\\?":\\?"([A-Za-z0-9_$]+)\\?"/g,
  ];

  for (const root of [".next/static/chunks", ".next/dev/static/chunks"]) {
    for (const file of walk(root)) {
      let contents: string;
      try {
        contents = readFileSync(file, "utf8");
      } catch {
        continue;
      }

      for (const pattern of patterns) {
        pattern.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = pattern.exec(contents))) {
          const [, id, name] = match;
          // Later chunks win: a dev rebuild rewrites the id for a changed module.
          found.set(name, id);
        }
      }
    }
  }

  return found;
}

/** Pulls the `$ACTION_*` hidden fields a form action needs for a no-JS submit. */
function parseFormActionFields(html: string): Record<string, string> {
  const fields: Record<string, string> = {};
  const inputs = html.match(/<input[^>]*\$ACTION[^>]*>/g) ?? [];

  for (const input of inputs) {
    const name = /name="([^"]+)"/.exec(input)?.[1];
    if (!name) continue;
    // $ACTION_REF_n is rendered with no value attribute at all.
    const raw = /value="([^"]*)"/.exec(input)?.[1] ?? "";
    fields[name] = raw
      .replace(/&quot;/g, '"')
      .replace(/&#x27;/g, "'")
      .replace(/&amp;/g, "&");
  }

  return fields;
}

// ---------------------------------------------------------------------------
// Server lifecycle
// ---------------------------------------------------------------------------

async function isServerUp(): Promise<boolean> {
  try {
    await fetch(`${BASE_URL}/login`, { signal: AbortSignal.timeout(2000) });
    return true;
  } catch {
    return false;
  }
}

async function ensureServer(): Promise<void> {
  if (await isServerUp()) {
    console.log(`Using the server already running at ${BASE_URL}\n`);
    return;
  }

  console.log(`Starting a dev server at ${BASE_URL}…`);
  // Run Next's bin through the current node binary rather than going via npm.
  // `spawn("npm", …, { shell: true })` triggers Node's DEP0190 warning, and
  // dropping the shell instead fails with EINVAL on Windows, where npm is a
  // .cmd that cannot be spawned directly. This route avoids both.
  managedServer = spawn(
    process.execPath,
    [join(process.cwd(), "node_modules", "next", "dist", "bin", "next"), "dev", "--webpack"],
    { stdio: ["ignore", "pipe", "pipe"] },
  );

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("Dev server did not become ready within 90s")),
      90_000,
    );

    managedServer!.stdout?.on("data", (chunk: Buffer) => {
      if (chunk.toString().includes("Ready in")) {
        clearTimeout(timer);
        resolve();
      }
    });

    managedServer!.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Dev server exited early (code ${code})`));
    });
  });

  console.log("  ready\n");
}

function stopServer() {
  if (!managedServer?.pid) return;

  // A plain kill leaves the Next child running on Windows, holding port 3000.
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(managedServer.pid), "/T", "/F"], {
      stdio: "ignore",
    });
  } else {
    managedServer.kill("SIGTERM");
  }
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

function sessionCookie(session: Session, supabaseUrl: string): string {
  const projectRef = new URL(supabaseUrl).hostname.split(".")[0];
  const name = `sb-${projectRef}-auth-token`;
  const value = `base64-${Buffer.from(JSON.stringify(session), "utf8").toString("base64url")}`;

  if (value.length <= MAX_CHUNK_SIZE) return `${name}=${value}`;

  const chunks: string[] = [];
  for (let i = 0; i * MAX_CHUNK_SIZE < value.length; i += 1) {
    chunks.push(
      `${name}.${i}=${value.slice(i * MAX_CHUNK_SIZE, (i + 1) * MAX_CHUNK_SIZE)}`,
    );
  }
  return chunks.join("; ");
}

async function main() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !anonKey) {
    throw new Error("Missing Supabase env vars — is .env.local present?");
  }

  const supabase = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let email = process.env.SMOKE_TEST_EMAIL;
  let password = process.env.SMOKE_TEST_PASSWORD;
  let createdAccount = false;

  if (email && password) {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw new Error(`SMOKE_TEST_* sign-in failed: ${error.message}`);
  } else {
    email = `leadsfinder-actions-${Date.now()}@example.com`;
    password = `Smoke-${Math.random().toString(36).slice(2)}-A1!`;
    const { error } = await supabase.auth.signUp({ email, password });
    if (error) throw new Error(`Sign-up failed: ${error.message}`);
    createdAccount = true;
  }

  const { data: sessionData } = await supabase.auth.getSession();
  const session = sessionData.session;
  if (!session) throw new Error("No session — is email confirmation enabled?");

  const userId = session.user.id;
  const cookie = sessionCookie(session, supabaseUrl);

  await ensureServer();

  // -----------------------------------------------------------------------
  // Fixture: one search + one lead for the outreach action to move.
  // -----------------------------------------------------------------------
  const { data: search } = await supabase
    .from("searches")
    .insert({
      user_id: userId,
      query_location: "Smoketown",
      query_category: "dentists",
    })
    .select("id")
    .single();

  const { data: lead } = await supabase
    .from("leads")
    .upsert(
      {
        user_id: userId,
        source: "osm",
        source_id: "node/999000001",
        name: "Server Action Smoke Lead",
        website_status: "no_site",
        social_platform: null,
      },
      { onConflict: "user_id,source,source_id" },
    )
    .select("id")
    .single();

  if (!search || !lead) throw new Error("Could not create the fixture rows");

  await supabase.from("search_leads").upsert(
    { search_id: search.id, lead_id: lead.id, user_id: userId },
    { onConflict: "search_id,lead_id", ignoreDuplicates: true },
  );

  try {
    // ---------------------------------------------------------------------
    console.log("Form actions (invoked the way a no-JS browser would)");

    await checkFormAction({
      label: "signUp rejects a short password",
      path: "/signup",
      fields: { email: "probe@example.com", password: "short" },
      expect: "Password must be at least 8 characters",
    });

    await checkFormAction({
      label: "signIn rejects bad credentials",
      path: "/login",
      fields: { email: "nobody@example.com", password: "wrongpassword" },
      expect: "Invalid login credentials",
      cookie: undefined,
    });

    // ---------------------------------------------------------------------
    console.log("\nDirect actions (invoked the way a client component would)");

    // The dev server compiles routes lazily, so the chunk carrying this action's
    // id does not exist until the page has been requested at least once.
    await fetch(`${BASE_URL}/results`, { headers: { cookie } });

    const ids = discoverActionIds();
    const outreachId = ids.get("setOutreachStatus");

    if (!outreachId) {
      fail(
        "discover setOutreachStatus id",
        `not found in client chunks (found: ${[...ids.keys()].join(", ") || "none"})`,
      );
    } else {
      pass("discovered setOutreachStatus", outreachId.slice(0, 12));

      await checkDirectAction({
        label: "setOutreachStatus accepts a valid status",
        path: "/results",
        actionId: outreachId,
        args: [lead.id, "emailed"],
        cookie,
        expect: '{"ok":true}',
      });

      const { data: after } = await supabase
        .from("leads")
        .select("outreach_status")
        .eq("id", lead.id)
        .single();

      if (after?.outreach_status === "emailed") {
        pass("and the change reached the database");
      } else {
        fail(
          "and the change reached the database",
          `outreach_status is ${after?.outreach_status}, expected emailed`,
        );
      }

      await checkDirectAction({
        label: "setOutreachStatus rejects an invalid status",
        path: "/results",
        actionId: outreachId,
        args: [lead.id, "not-a-status"],
        cookie,
        expect: "not a valid outreach status",
      });
    }
  } finally {
    console.log("\nCleaning up");
    await supabase.from("searches").delete().eq("user_id", userId);
    await supabase.from("leads").delete().eq("user_id", userId);
    console.log("  fixture rows removed");

    if (createdAccount) {
      // Print the password too: without it the account is unusable next run, so
      // every run would strand another auth user needing manual deletion.
      console.log(
        "\n  Created a throwaway account. Deleting auth users needs a\n" +
          "  service-role key, so add these to .env.local and this run's account\n" +
          "  gets reused instead of a new one being stranded each time:\n\n" +
          `    SMOKE_TEST_EMAIL=${email}\n` +
          `    SMOKE_TEST_PASSWORD=${password}\n`,
      );
    }

    stopServer();
  }

  console.log(
    failures === 0
      ? `\nAll Server Actions executed. ${"✓"}\n`
      : `\n${failures} check(s) failed.\n`,
  );

  if (failures > 0) process.exitCode = 1;
}

async function checkFormAction({
  label,
  path,
  fields,
  expect,
  cookie,
}: {
  label: string;
  path: string;
  fields: Record<string, string>;
  expect: string;
  cookie?: string;
}) {
  const page = await fetch(`${BASE_URL}${path}`, {
    headers: cookie ? { cookie } : {},
  });
  const html = await page.text();
  const actionFields = parseFormActionFields(html);

  if (Object.keys(actionFields).length === 0) {
    fail(label, `no $ACTION_* fields found on ${path}`);
    return;
  }

  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.append(key, value);
  for (const [key, value] of Object.entries(actionFields)) body.append(key, value);

  const response = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: { origin: BASE_URL, ...(cookie ? { cookie } : {}) },
    body,
    redirect: "manual",
  });

  const text = await response.text();
  if (!assertActionExecuted(label, response.status, text)) return;

  if (text.includes(expect)) pass(label);
  else fail(label, `expected "${expect}" in the response (http ${response.status})`);
}

async function checkDirectAction({
  label,
  path,
  actionId,
  args,
  cookie,
  expect,
}: {
  label: string;
  path: string;
  actionId: string;
  args: unknown[];
  cookie: string;
  expect: string;
}) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: {
      cookie,
      origin: BASE_URL,
      "Next-Action": actionId,
      "Content-Type": "text/plain;charset=UTF-8",
    },
    body: JSON.stringify(args),
    redirect: "manual",
  });

  const text = await response.text();
  if (!assertActionExecuted(label, response.status, text)) return;

  if (text.includes(expect)) pass(label);
  else
    fail(
      label,
      `expected "${expect}" in the response (http ${response.status}): ${text.slice(0, 160)}`,
    );
}

main().catch((error: unknown) => {
  console.error("\nServer action smoke failed:", error);
  stopServer();
  process.exitCode = 1;
});
