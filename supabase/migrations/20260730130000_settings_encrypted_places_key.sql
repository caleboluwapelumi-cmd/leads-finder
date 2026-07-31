-- Phase 6 — store the Google Places API key as ciphertext, not plaintext.
--
-- The Phase 1 schema left a `google_places_api_key text` column with a note
-- saying it had to be encrypted before anything actually used it. This is that
-- change, made before the first write rather than after.
--
-- Why encryption and not a permission grant:
--   This app reaches Supabase with the anon key plus the signed-in user's own
--   JWT — the same pair the browser holds. RLS keeps the row away from *other*
--   users, but it cannot keep it away from its owner's browser, and revoking
--   SELECT on the column from `authenticated` would lock out the Next.js server
--   too, since it authenticates as that same role. Column-level grants only buy
--   something when the server has separate credentials (a service-role key),
--   which this app deliberately does not carry.
--
--   So the column holds an AES-256-GCM envelope keyed by LEADS_SECRET_KEY, which
--   lives in the server environment only. A browser that reads this row gets
--   ciphertext. See src/lib/leads/secret-box.ts.
--
-- Written to be re-runnable: hand-run migrations get partially applied and
-- re-pasted, and that should not error.

alter table public.settings
  add column if not exists google_places_api_key_encrypted text;

comment on column public.settings.google_places_api_key_encrypted is
  'AES-256-GCM envelope ("v1.<base64>") of the user''s Google Places API key, '
  'sealed with LEADS_SECRET_KEY and bound to user_id as additional authenticated '
  'data. Never decrypted anywhere but the Next.js server. Plaintext must never '
  'be written here — see src/lib/leads/secret-box.ts.';

-- Dropped rather than migrated. Nothing in the app ever wrote it: the settings
-- page was a "coming soon" placeholder until this phase, and hasPlacesApiKey()
-- only ever read the column. Any value here would therefore be hand-inserted
-- plaintext, which is exactly what this migration exists to stop storing.
alter table public.settings
  drop column if exists google_places_api_key;

-- No RLS changes needed: "settings are owner scoped" is FOR ALL on user_id and
-- already covers the new column.
