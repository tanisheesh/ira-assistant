import crypto from "crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  decryptAuthValue,
  encryptAuthValue,
  getWaAuthKey,
  isEncryptedAuthValue,
  waAuthKeyFingerprint,
} from "@/lib/wa-auth-crypto";

const KEY = crypto.randomBytes(32);
const OTHER = crypto.randomBytes(32);

describe("WhatsApp auth state encryption at rest", () => {
  const prevKey = process.env.WA_AUTH_ENC_KEY;

  afterEach(() => {
    if (prevKey === undefined) delete process.env.WA_AUTH_ENC_KEY;
    else process.env.WA_AUTH_ENC_KEY = prevKey;
  });

  it("round-trips a value and never stores the plaintext", () => {
    const plain = JSON.stringify({ noiseKey: { private: { type: "Buffer", data: "AAEC" } } });
    const stored = encryptAuthValue(plain, KEY, "creds");
    expect(isEncryptedAuthValue(stored)).toBe(true);
    expect(stored).not.toContain("noiseKey");
    expect(decryptAuthValue(stored, KEY, "creds")).toBe(plain);
  });

  it("uses a fresh IV per write", () => {
    expect(encryptAuthValue("same", KEY, "creds")).not.toBe(encryptAuthValue("same", KEY, "creds"));
  });

  it("reads legacy plaintext values unchanged, with or without a key", () => {
    expect(decryptAuthValue('{"a":1}', KEY, "creds")).toBe('{"a":1}');
    expect(decryptAuthValue('{"a":1}', null, "creds")).toBe('{"a":1}');
  });

  it("fails closed on a missing key, a wrong key, a swapped storage key or tampering", () => {
    const stored = encryptAuthValue("secret-session", KEY, "session-91.0");
    expect(() => decryptAuthValue(stored, null, "session-91.0")).toThrow(/WA_AUTH_ENC_KEY/);
    expect(() => decryptAuthValue(stored, OTHER, "session-91.0")).toThrow();
    expect(() => decryptAuthValue(stored, KEY, "session-92.0")).toThrow();

    const parts = stored.split(":");
    const data = Buffer.from(parts[4], "base64url");
    data[0] ^= 1;
    parts[4] = data.toString("base64url");
    expect(() => decryptAuthValue(parts.join(":"), KEY, "session-91.0")).toThrow();
    expect(() => decryptAuthValue("enc:v1:broken", KEY, "session-91.0")).toThrow(/Malformed/);
  });

  it("validates WA_AUTH_ENC_KEY and fingerprints it without revealing it", () => {
    delete process.env.WA_AUTH_ENC_KEY;
    expect(getWaAuthKey()).toBeNull();

    process.env.WA_AUTH_ENC_KEY = KEY.toString("base64");
    expect(getWaAuthKey()?.equals(KEY)).toBe(true);
    expect(waAuthKeyFingerprint(KEY)).toHaveLength(16);
    expect(waAuthKeyFingerprint(KEY)).not.toBe(waAuthKeyFingerprint(OTHER));

    process.env.WA_AUTH_ENC_KEY = Buffer.from("too-short").toString("base64");
    expect(() => getWaAuthKey()).toThrow(/32 random bytes/);
  });
});
