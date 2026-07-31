/**
 * Authenticated encryption for secrets held in Postgres.
 *
 * Why this exists at all: `settings` is protected by RLS, and every policy is
 * `FOR ALL to authenticated using (auth.uid() = user_id)`. That protects the row
 * from *other* users — but this app talks to Supabase with the anon key plus the
 * signed-in user's own JWT, both of which the browser also holds. Anything the
 * server can read out of that row, a `select` from the browser console can read
 * too. There is no column-level trick around it: revoking `select` on the column
 * would lock out the server just as effectively, since it authenticates as the
 * same `authenticated` role.
 *
 * So the real boundary is a key the browser never has. `LEADS_SECRET_KEY` lives
 * in the server environment only, the column holds ciphertext, and "never
 * returned to the client" becomes a property of the data rather than a promise
 * made by the code paths around it.
 *
 * AES-256-GCM: encrypt-then-MAC in one pass, so a tampered ciphertext fails to
 * decrypt instead of silently yielding garbage that then gets sent to Google as
 * an API key.
 */

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

/** Version prefix, so the envelope format can change without ambiguity. */
const ENVELOPE_VERSION = "v1";

const IV_BYTES = 12; // 96 bits — the size GCM is specified for.
const TAG_BYTES = 16;

/**
 * Short passphrases are the failure mode here: this key is the only thing
 * standing between a database read and a usable API key, and it is set once by
 * hand. `.env.example` gives a one-liner that generates a good one.
 */
const MIN_SECRET_LENGTH = 32;

export class SecretKeyMissingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SecretKeyMissingError";
  }
}

/**
 * Whether `LEADS_SECRET_KEY` is set and long enough to use.
 *
 * Callers use this to decide between "offer the feature" and "explain the
 * one-time setup step" — never to decide whether to fall back to plaintext.
 */
export function isSecretKeyConfigured(): boolean {
  return (process.env.LEADS_SECRET_KEY?.trim().length ?? 0) >= MIN_SECRET_LENGTH;
}

/**
 * Derives the 32-byte AES key from the configured secret.
 *
 * SHA-256 over the raw string rather than a strict base64/hex parse, so any
 * sufficiently long passphrase works and there is no "your key is 43 characters,
 * it must be 44" failure to debug during deployment. This is not password
 * hashing — the input is already high-entropy machine-generated material, so
 * there is nothing for a slow KDF to defend against.
 */
function secretKey(): Buffer {
  const secret = process.env.LEADS_SECRET_KEY?.trim() ?? "";

  if (secret.length < MIN_SECRET_LENGTH) {
    throw new SecretKeyMissingError(
      secret.length === 0
        ? "LEADS_SECRET_KEY is not set. Secrets cannot be stored without it."
        : `LEADS_SECRET_KEY must be at least ${MIN_SECRET_LENGTH} characters.`,
    );
  }

  return createHash("sha256").update(secret, "utf8").digest();
}

/**
 * Encrypts `plaintext`, returning `v1.<base64>` where the payload is
 * `iv || tag || ciphertext`.
 *
 * `context` is mixed in as additional authenticated data — pass the owning
 * `user_id`. It is not secret and is not stored; it just means a ciphertext
 * copied into a different row fails to decrypt rather than quietly working.
 */
export function sealSecret(plaintext: string, context: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", secretKey(), iv);
  cipher.setAAD(Buffer.from(context, "utf8"));

  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);

  const payload = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);

  return `${ENVELOPE_VERSION}.${payload.toString("base64")}`;
}

/**
 * Reverses `sealSecret`.
 *
 * Returns null rather than throwing for any unreadable envelope — wrong key,
 * truncated column, ciphertext from another row, format from a future version.
 * All of those mean the same thing to every caller ("there is no usable key
 * here"), and the alternative is an exception thrown from the middle of a page
 * render because someone rotated an env var.
 *
 * A missing `LEADS_SECRET_KEY` still throws: that is a deployment mistake the
 * operator needs told about, not a "no key saved" state.
 */
export function openSecret(envelope: string, context: string): string | null {
  const key = secretKey();

  const separator = envelope.indexOf(".");
  if (separator === -1) return null;

  const version = envelope.slice(0, separator);
  if (!timingSafeStringEqual(version, ENVELOPE_VERSION)) return null;

  let payload: Buffer;
  try {
    payload = Buffer.from(envelope.slice(separator + 1), "base64");
  } catch {
    return null;
  }

  if (payload.length <= IV_BYTES + TAG_BYTES) return null;

  const iv = payload.subarray(0, IV_BYTES);
  const tag = payload.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const ciphertext = payload.subarray(IV_BYTES + TAG_BYTES);

  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(Buffer.from(context, "utf8"));
    decipher.setAuthTag(tag);

    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    // final() throws when the tag doesn't verify. Nothing to distinguish here.
    return null;
  }
}

/** Length-independent compare, so the version check leaks nothing by timing. */
function timingSafeStringEqual(a: string, b: string): boolean {
  const left = createHash("sha256").update(a, "utf8").digest();
  const right = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(left, right);
}
