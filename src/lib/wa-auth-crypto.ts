import crypto from "crypto";

/**
 * At-rest encryption for the WhatsApp auth state in Redis (`ira:wa_auth:v2:*`): creds and Signal
 * keys are a full account takeover if Redis leaks. Values become
 * `enc:v1:<iv>:<tag>:<ciphertext>` (AES-256-GCM, base64url), bound to their storage key via AAD so
 * one key's value can't be replayed under another. Legacy plaintext values still read, so the
 * store migrates in place; an encrypted value never decodes without the right key (fail closed).
 */

const ENC_PREFIX = "enc:v1:";
const IV_BYTES = 12;

export function getWaAuthKey(): Buffer | null {
  const raw = process.env.WA_AUTH_ENC_KEY?.trim();
  if (!raw) return null;
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw new Error("WA_AUTH_ENC_KEY must be 32 random bytes, base64-encoded");
  }
  return key;
}

/**
 * Short, non-reversible id of the key (detects a rotated key without storing the key). Derived
 * with HKDF under its own label, so it is independent of the encryption key material.
 */
export function waAuthKeyFingerprint(key: Buffer): string {
  return Buffer.from(
    crypto.hkdfSync("sha256", key, Buffer.alloc(0), "ira:wa-auth:key-fingerprint:v1", 8)
  ).toString("hex");
}

export function isEncryptedAuthValue(raw: string): boolean {
  return raw.startsWith(ENC_PREFIX);
}

export function encryptAuthValue(plaintext: string, key: Buffer, storageKey: string): string {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(storageKey, "utf-8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf-8"), cipher.final()]);
  return `${ENC_PREFIX}${iv.toString("base64url")}:${cipher.getAuthTag().toString("base64url")}:${ciphertext.toString("base64url")}`;
}

/** Returns the plaintext; throws on a missing key, a wrong key, tampering or a malformed value. */
export function decryptAuthValue(raw: string, key: Buffer | null, storageKey: string): string {
  if (!isEncryptedAuthValue(raw)) return raw; // legacy plaintext, re-encrypted on next write
  if (!key) {
    throw new Error("Encrypted WhatsApp auth value found but WA_AUTH_ENC_KEY is not set");
  }
  const [ivB64, tagB64, dataB64] = raw.slice(ENC_PREFIX.length).split(":");
  if (!ivB64 || !tagB64 || dataB64 === undefined) {
    throw new Error("Malformed encrypted WhatsApp auth value");
  }
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64url"));
  decipher.setAAD(Buffer.from(storageKey, "utf-8"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64url")),
    decipher.final(),
  ]).toString("utf-8");
}
