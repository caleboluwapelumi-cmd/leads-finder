-- Adds 'social_only' to the website_status enum.
--
-- For businesses whose only web presence is a social page (Facebook, Instagram,
-- LinkedIn). These are prime prospects — they have proven they want to be
-- findable online — but they were previously indistinguishable from a business
-- with a real site, because the checker just saw a URL that returned 200.
--
-- RUN THIS ON ITS OWN, BEFORE 20260730120100.
--
-- Postgres permits ALTER TYPE ... ADD VALUE inside a transaction, but forbids
-- *using* the new value until that transaction has committed. The next migration
-- adds a CHECK constraint that references 'social_only' directly, so pasting both
-- files into the SQL editor together fails with:
--   ERROR: unsafe use of new value "social_only" of enum type website_status
--
-- Append position is deliberate but not load-bearing: nothing orders results by
-- this enum's sort order — the Phase 4 results list sorts explicitly, so that
-- no_site and broken surface first regardless of enum ordering.

alter type website_status add value if not exists 'social_only';
