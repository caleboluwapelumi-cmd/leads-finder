/**
 * Per-user settings — currently just the optional Google Places API key.
 *
 * Server-only by construction: every function here reaches for `node:crypto`
 * through `secret-box.ts`, so importing this from a Client Component fails at
 * build time rather than shipping a decryption path to the browser.
 *
 * The one thing the UI is allowed to know about the key is whether one exists.
 * `placesSettingsStatus()` is that boolean; nothing else here returns the key to
 * anything but an outbound Places request.
 */

import { createSupabaseServerClient } from "@/lib/supabase/server";

import {
  isSecretKeyConfigured,
  openSecret,
  sealSecret,
  SecretKeyMissingError,
} from "./secret-box";
import type { LeadsClient } from "./store";

async function resolveClient(client?: LeadsClient): Promise<LeadsClient> {
  return client ?? (await createSupabaseServerClient());
}

/**
 * Everything the UI needs to decide what to render, and nothing else.
 *
 * `keySet` and `encryptionReady` are separate because they fail differently. No
 * key is an ordinary empty state the user fixes on this page; no
 * `LEADS_SECRET_KEY` is a deployment step that has to be done in the hosting
 * environment, and telling someone "paste your key here" when the server cannot
 * store it safely would waste their time.
 */
export type PlacesSettingsStatus = {
  /** A usable key is saved. False whenever the feature cannot actually run. */
  keySet: boolean;
  /** `LEADS_SECRET_KEY` is present, so a key can be stored and read back. */
  encryptionReady: boolean;
  /**
   * A key is stored but will not decrypt — almost always a rotated or lost
   * `LEADS_SECRET_KEY`. Worth saying out loud, because the row is not empty and
   * "no key saved" would be a confusing thing to read while re-pasting one.
   */
  keyUnreadable: boolean;
};

/**
 * The stored envelope and the id it is bound to, or null when there is nothing
 * saved.
 *
 * `user_id` comes back from the row rather than from `auth.getUser()`. RLS scopes
 * `settings` to the caller, so the only row this can return is the caller's own —
 * which means the extra auth round trip would just be re-deriving a value the
 * query already had. It matters because these reads sit on the render path of
 * every page that gates something on the key.
 */
async function readEncryptedKey(
  client?: LeadsClient,
): Promise<{ userId: string; envelope: string } | null> {
  const supabase = await resolveClient(client);

  const { data } = await supabase
    .from("settings")
    .select("user_id, google_places_api_key_encrypted")
    .maybeSingle();

  // No settings row is the normal state for a fresh account, not an error —
  // nothing creates one until a key is saved.
  if (!data?.google_places_api_key_encrypted) return null;

  return {
    userId: data.user_id as string,
    envelope: data.google_places_api_key_encrypted as string,
  };
}

/**
 * What the settings page and every Places-gated control branch on.
 *
 * Deliberately conservative: a key that cannot be decrypted reports `keySet:
 * false`, because a feature that would throw the moment it runs is worse than
 * one that is hidden.
 */
export async function placesSettingsStatus(
  client?: LeadsClient,
): Promise<PlacesSettingsStatus> {
  const encryptionReady = isSecretKeyConfigured();

  if (!encryptionReady) {
    return { keySet: false, encryptionReady: false, keyUnreadable: false };
  }

  const stored = await readEncryptedKey(client);

  if (!stored) {
    return { keySet: false, encryptionReady: true, keyUnreadable: false };
  }

  const key = openSecret(stored.envelope, stored.userId);

  return {
    keySet: key !== null,
    encryptionReady: true,
    keyUnreadable: key === null,
  };
}

/**
 * Whether the user has a usable Google Places API key saved.
 *
 * Returns a boolean and never the key itself — this is what gates the rating /
 * review-count filters and the "enrich gaps" action.
 */
export async function hasPlacesApiKey(client?: LeadsClient): Promise<boolean> {
  const { keySet } = await placesSettingsStatus(client);
  return keySet;
}

/**
 * The decrypted key, for making an outbound Places request.
 *
 * The only function that ever produces plaintext. Callers pass it straight to
 * `lib/leads/places.ts` — it must never be returned from a Server Action, put in
 * a props object, or logged.
 */
export async function getPlacesApiKey(
  client?: LeadsClient,
): Promise<string | null> {
  if (!isSecretKeyConfigured()) return null;

  const stored = await readEncryptedKey(client);
  if (!stored) return null;

  return openSecret(stored.envelope, stored.userId);
}

/**
 * Stores a key, encrypted.
 *
 * Upsert rather than insert-then-update: `settings.user_id` is the primary key
 * and the row may not exist yet, since nothing creates one at signup.
 *
 * @throws {SecretKeyMissingError} when `LEADS_SECRET_KEY` is not configured.
 */
export async function savePlacesApiKey({
  userId,
  apiKey,
  client,
}: {
  userId: string;
  apiKey: string;
  client?: LeadsClient;
}): Promise<void> {
  if (!isSecretKeyConfigured()) {
    throw new SecretKeyMissingError(
      "LEADS_SECRET_KEY is not set on the server, so an API key cannot be stored securely.",
    );
  }

  const supabase = await resolveClient(client);

  const { error } = await supabase.from("settings").upsert(
    {
      user_id: userId,
      google_places_api_key_encrypted: sealSecret(apiKey, userId),
    },
    { onConflict: "user_id" },
  );

  if (error) {
    throw new Error(`Could not save the API key: ${error.message}`);
  }
}

/**
 * Removes the stored key.
 *
 * Nulls the column instead of deleting the row, so anything else that lands in
 * `settings` later is not collateral damage of removing a key.
 */
export async function clearPlacesApiKey({
  userId,
  client,
}: {
  userId: string;
  client?: LeadsClient;
}): Promise<void> {
  const supabase = await resolveClient(client);

  const { error } = await supabase
    .from("settings")
    .upsert(
      { user_id: userId, google_places_api_key_encrypted: null },
      { onConflict: "user_id" },
    );

  if (error) {
    throw new Error(`Could not remove the API key: ${error.message}`);
  }
}
