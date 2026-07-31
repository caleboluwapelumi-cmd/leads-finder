import { PageHeader } from "@/components/page-header";
import { placesSettingsStatus } from "@/lib/leads/settings";

import { PlacesKeyForm } from "./_components/places-key-form";

export default async function SettingsPage() {
  const { keySet, encryptionReady, keyUnreadable } =
    await placesSettingsStatus();

  return (
    <>
      <PageHeader
        title="Settings"
        description="Optional Google Places API key for rating, review and gap enrichment."
      />

      <div className="max-w-2xl space-y-6">
        <section className="rounded-lg border border-zinc-200 p-5 dark:border-zinc-800">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-medium">Google Places</h2>
              <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
                Optional. Everything else in this app runs on OpenStreetMap,
                which is free and needs no key — but it carries no ratings or
                review counts, and its website data has gaps.
              </p>
            </div>
            <KeyStatusBadge keySet={keySet} />
          </div>

          {encryptionReady ? (
            <>
              {keyUnreadable ? <UnreadableKeyWarning /> : null}
              <PlacesKeyForm keySet={keySet} />
            </>
          ) : (
            <EncryptionSetupRequired />
          )}
        </section>

        <section className="rounded-lg border border-zinc-200 p-5 text-sm dark:border-zinc-800">
          <h2 className="font-medium">What a key unlocks</h2>
          <ul className="mt-3 space-y-2 text-zinc-600 dark:text-zinc-400">
            <li>
              <span className="font-medium text-zinc-900 dark:text-zinc-100">
                Rating and review filters.
              </span>{" "}
              A well-reviewed business with no website is a far stronger pitch
              than a quiet one. OpenStreetMap does not carry this data, so these
              filters stay disabled without a key.
            </li>
            <li>
              <span className="font-medium text-zinc-900 dark:text-zinc-100">
                Enrich gaps.
              </span>{" "}
              Re-checks your “no website” and “social only” leads against Google
              before you contact them. OpenStreetMap’s website tag is
              volunteer-maintained and sometimes just missing, and opening with
              “I noticed you don’t have a website” to someone who does is the
              expensive mistake this catches.
            </li>
          </ul>
          <p className="mt-3 text-xs text-zinc-500 dark:text-zinc-400">
            Calls are billed to your own Google project. Enrichment only looks up
            leads you ask it to, in batches, so the spend stays visible.
          </p>
        </section>
      </div>
    </>
  );
}

function KeyStatusBadge({ keySet }: { keySet: boolean }) {
  return keySet ? (
    <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
      Key saved
    </span>
  ) : (
    <span className="rounded-full bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
      Not configured
    </span>
  );
}

/**
 * Shown when a key is stored but will not decrypt — practically always a
 * rotated or lost `LEADS_SECRET_KEY`. Worth its own message: the column is not
 * empty, so "no key saved" would be a confusing thing to read, and the fix
 * (paste the key again) is not obvious from a generic empty state.
 */
function UnreadableKeyWarning() {
  return (
    <p
      role="alert"
      className="mb-4 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-300"
    >
      A key is stored but cannot be decrypted — this happens when{" "}
      <code className="font-mono text-xs">LEADS_SECRET_KEY</code> changes after a
      key was saved. Paste the key again to replace it.
    </p>
  );
}

/**
 * The one setup step that cannot be done from this page.
 *
 * The alternative would be storing the key in plaintext in a row the browser can
 * read with the anon key, which is the thing leads-claude.md rules out. So the
 * feature stays unavailable and says exactly why, rather than half-working.
 */
function EncryptionSetupRequired() {
  return (
    <div className="rounded-md bg-zinc-50 p-4 text-sm dark:bg-zinc-900">
      <p className="font-medium">One-time server setup needed first</p>
      <p className="mt-1 text-zinc-600 dark:text-zinc-400">
        API keys are encrypted before they are stored, and the encryption secret
        is not set. Add{" "}
        <code className="font-mono text-xs">LEADS_SECRET_KEY</code> to{" "}
        <code className="font-mono text-xs">.env.local</code> (or your host’s
        environment) and restart the server:
      </p>
      <pre className="mt-3 overflow-x-auto rounded bg-zinc-900 p-3 text-xs text-zinc-100 dark:bg-zinc-950">
        <code>{`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`}</code>
      </pre>
      <p className="mt-3 text-xs text-zinc-500 dark:text-zinc-400">
        This secret stays on the server. It is what keeps your API key out of
        reach of the browser, which can otherwise read your own settings row
        directly through Supabase.
      </p>
    </div>
  );
}
