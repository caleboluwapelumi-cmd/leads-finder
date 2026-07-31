/**
 * Phase 4 verification — exercises the persistence layer against the real
 * Supabase project.
 *
 *   npm run smoke:store
 *
 * This is the part of Phase 4 that unit-style reasoning cannot confirm: whether
 * the migration landed, whether RLS lets a user read their own rows, whether the
 * CHECK constraint actually fires, and — most importantly — whether re-running a
 * search preserves outreach state instead of resetting it.
 *
 * Creates a temporary auth user, writes rows as that user, then deletes every row
 * it created. It cannot delete the auth user itself (that needs a service-role
 * key), so it prints the address for manual cleanup in the Supabase dashboard.
 */

import { createClient } from "@supabase/supabase-js";

import {
  listLeadsForSearch,
  saveSearchResults,
  updateLeadOutreachStatus,
  type LeadsClient,
} from "../src/lib/leads/store";
import type { CheckedLead } from "../src/lib/leads/types";

let failures = 0;

function expect(label: string, actual: unknown, expected: unknown) {
  const ok = actual === expected;
  if (!ok) failures += 1;
  console.log(
    `  ${ok ? "✓" : "✗"} ${label}${ok ? "" : `\n      expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`}`,
  );
}

function expectTruthy(label: string, actual: unknown) {
  const ok = Boolean(actual);
  if (!ok) failures += 1;
  console.log(`  ${ok ? "✓" : "✗"} ${label}`);
}

/** Three leads covering the statuses that behave differently in the schema. */
function fixtures(): CheckedLead[] {
  const base = {
    source: "osm" as const,
    address: "1 Test Street, Testville",
    phone: "+1-555-0100",
    category: "Dentist",
    lat: 30.27,
    lng: -97.74,
    reviewCount: null,
  };

  return [
    {
      ...base,
      sourceId: "node/900000001",
      name: "Smoke Test No Site",
      websiteUrl: null,
      websiteStatus: "no_site",
      socialPlatform: null,
      rating: 3.0,
    },
    {
      ...base,
      sourceId: "node/900000002",
      name: "Smoke Test Has Site",
      websiteUrl: "https://example.com/",
      websiteStatus: "has_site",
      socialPlatform: null,
      rating: 4.5,
    },
    {
      ...base,
      sourceId: "node/900000003",
      name: "Smoke Test Social Only",
      websiteUrl: "https://www.facebook.com/smoketest",
      websiteStatus: "social_only",
      socialPlatform: "facebook",
      rating: null,
    },
  ];
}

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY. " +
        "Is .env.local present?",
    );
  }

  const email = `leadsfinder-smoke-${Date.now()}@example.com`;
  const password = `Smoke-${Math.random().toString(36).slice(2)}-A1!`;

  const supabase = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  console.log("\nCreating temporary user");
  const { data: signUp, error: signUpError } = await supabase.auth.signUp({
    email,
    password,
  });

  if (signUpError) throw new Error(`Sign-up failed: ${signUpError.message}`);

  const userId = signUp.user?.id;
  if (!userId || !signUp.session) {
    throw new Error(
      "Sign-up returned no session — email confirmation must be on. " +
        "This script needs mailer_autoconfirm enabled.",
    );
  }

  console.log(`  ${email}`);
  console.log(`  user_id ${userId}`);

  const client = supabase as LeadsClient;

  try {
    // ---------------------------------------------------------------------
    console.log("\nFirst search: writes searches, leads and search_leads");
    const first = await saveSearchResults({
      supabase: client,
      userId,
      location: "Testville, TX",
      category: "dentists",
      leads: fixtures(),
    });

    expect("saved 3 leads", first.savedLeads, 3);
    expectTruthy("returned a search id", first.searchId);

    const firstLeads = await listLeadsForSearch(first.searchId, {}, client);
    expect("reads back 3 leads (RLS allows own rows)", firstLeads.length, 3);

    const social = firstLeads.find((lead) => lead.name.includes("Social Only"));
    expect("social_only status persisted", social?.website_status, "social_only");
    expect("social_platform persisted", social?.social_platform, "facebook");
    expect(
      "outreach_status defaults to not_contacted",
      social?.outreach_status,
      "not_contacted",
    );

    const noSite = firstLeads.find((lead) => lead.name.includes("No Site"));
    expect("no_site has null social_platform", noSite?.social_platform, null);

    // ---------------------------------------------------------------------
    console.log("\nQuality filters (the Phase 6 path, testable now)");
    const highRated = await listLeadsForSearch(
      first.searchId,
      { minRating: 4 },
      client,
    );
    expect("minRating=4 keeps only the 4.5 lead", highRated.length, 1);
    expect(
      "and it is the right one",
      highRated[0]?.name.includes("Has Site"),
      true,
    );

    // ---------------------------------------------------------------------
    console.log("\nOutreach status update");
    await updateLeadOutreachStatus({
      userId,
      leadId: noSite!.id,
      status: "emailed",
      client,
    });

    const afterUpdate = await listLeadsForSearch(first.searchId, {}, client);
    expect(
      "outreach_status saved",
      afterUpdate.find((lead) => lead.id === noSite!.id)?.outreach_status,
      "emailed",
    );

    // ---------------------------------------------------------------------
    console.log("\nSecond search over the same businesses (dedup + preservation)");

    // Same source_ids, but the social-only lead now has a real website — the
    // status and platform must both move, together.
    const changed = fixtures().map((lead) =>
      lead.sourceId === "node/900000003"
        ? {
            ...lead,
            websiteStatus: "has_site" as const,
            websiteUrl: "https://smoketest.example.com/",
            socialPlatform: null,
          }
        : lead,
    );

    const second = await saveSearchResults({
      supabase: client,
      userId,
      location: "Testville, TX",
      category: "dentists",
      leads: changed,
    });

    expectTruthy("second search created", second.searchId);

    const { count: leadCount } = await client
      .from("leads")
      .select("*", { count: "exact", head: true })
      .eq("user_id", userId);

    expect("still only 3 lead rows — deduped, not duplicated", leadCount, 3);

    const secondLeads = await listLeadsForSearch(second.searchId, {}, client);
    expect("second search links all 3 leads", secondLeads.length, 3);

    const movedLead = secondLeads.find((lead) =>
      lead.name.includes("Social Only"),
    );
    expect("status moved to has_site", movedLead?.website_status, "has_site");
    expect("social_platform cleared with it", movedLead?.social_platform, null);

    const preserved = secondLeads.find((lead) => lead.id === noSite!.id);
    expect(
      "outreach_status survived the re-search",
      preserved?.outreach_status,
      "emailed",
    );

    // ---------------------------------------------------------------------
    console.log("\nCHECK constraint rejects an inconsistent pair");
    const { error: checkError } = await client.from("leads").insert({
      user_id: userId,
      source: "osm",
      source_id: "node/900000099",
      name: "Smoke Test Invalid",
      website_status: "has_site",
      // Not allowed: a platform without social_only.
      social_platform: "facebook",
    });

    expectTruthy("insert was rejected", checkError);
    expect(
      "by the right constraint",
      checkError?.message.includes("leads_social_platform_matches_status"),
      true,
    );
  } finally {
    console.log("\nCleaning up");
    // searches cascades to search_leads; leads are deleted directly.
    const { error: searchDeleteError } = await client
      .from("searches")
      .delete()
      .eq("user_id", userId);
    const { error: leadDeleteError } = await client
      .from("leads")
      .delete()
      .eq("user_id", userId);

    expect("searches removed", searchDeleteError, null);
    expect("leads removed", leadDeleteError, null);

    console.log(
      `\n  NOTE: the auth user ${email} still exists — deleting it needs a\n` +
        "  service-role key. Remove it from Authentication > Users if you care.",
    );
  }

  console.log(
    failures === 0
      ? "\nAll store checks passed.\n"
      : `\n${failures} store check(s) failed.\n`,
  );

  if (failures > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error("\nStore smoke failed:", error);
  process.exitCode = 1;
});
