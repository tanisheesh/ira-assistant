import crypto from "crypto";
import { describe, expect, it } from "vitest";
import { verifyQStashSignature } from "@/lib/qstash-signature";

const CURRENT = "sig_current_key_for_tests";
const NEXT = "sig_next_key_for_tests";
const NOW = 1_800_000_000;
const URL_SUB = "https://ira.example.com/api/remind";

function b64url(value: string | Buffer): string {
  return Buffer.from(value).toString("base64url");
}

function signToken(params: {
  key: string;
  body: string;
  sub?: string;
  exp?: number;
  nbf?: number;
  alg?: string;
}): string {
  const header = b64url(JSON.stringify({ alg: params.alg ?? "HS256", typ: "JWT" }));
  const payload = b64url(
    JSON.stringify({
      iss: "Upstash",
      sub: params.sub ?? URL_SUB,
      exp: params.exp ?? NOW + 300,
      nbf: params.nbf ?? NOW - 5,
      iat: NOW - 5,
      jti: "msg_test",
      body: crypto.createHash("sha256").update(params.body).digest("base64url"),
    })
  );
  const sig = crypto.createHmac("sha256", params.key).update(`${header}.${payload}`).digest();
  return `${header}.${payload}.${b64url(sig)}`;
}

const verify = (signature: string | null, rawBody: string, keys = [CURRENT, NEXT]) =>
  verifyQStashSignature({ signature, rawBody, expectedUrl: URL_SUB, keys, nowSeconds: NOW });

describe("QStash Upstash-Signature verification", () => {
  const body = JSON.stringify({ reminderId: "rem_1" });

  it("accepts a token signed with the current or the next signing key", () => {
    expect(verify(signToken({ key: CURRENT, body }), body)).toBe(true);
    expect(verify(signToken({ key: NEXT, body }), body)).toBe(true);
  });

  it("rejects missing tokens, unknown keys and an empty key list", () => {
    expect(verify(null, body)).toBe(false);
    expect(verify(signToken({ key: "attacker-key", body }), body)).toBe(false);
    expect(verify(signToken({ key: CURRENT, body }), body, [])).toBe(false);
  });

  it("rejects a body that differs from the signed body hash", () => {
    const token = signToken({ key: CURRENT, body });
    expect(verify(token, JSON.stringify({ reminderId: "rem_2" }))).toBe(false);
  });

  it("rejects expired, not-yet-valid and wrong-destination tokens", () => {
    expect(verify(signToken({ key: CURRENT, body, exp: NOW - 120 }), body)).toBe(false);
    expect(verify(signToken({ key: CURRENT, body, nbf: NOW + 120 }), body)).toBe(false);
    expect(
      verify(signToken({ key: CURRENT, body, sub: "https://ira.example.com/api/webhook" }), body)
    ).toBe(false);
  });

  it("binds the token to this deployment's exact callback URL", () => {
    // Signing keys are account-wide: a message published to another host must not replay here.
    const elsewhere = signToken({ key: CURRENT, body, sub: "https://other.example/api/remind" });
    expect(verify(elsewhere, body)).toBe(false);
    expect(verify(signToken({ key: CURRENT, body, sub: "not a url" }), body)).toBe(false);
    expect(
      verifyQStashSignature({
        signature: signToken({ key: CURRENT, body }),
        rawBody: body,
        expectedUrl: null,
        keys: [CURRENT],
        nowSeconds: NOW,
      })
    ).toBe(false);
  });

  it("rejects malformed tokens and non-HS256 algorithms", () => {
    expect(verify("not-a-jwt", body)).toBe(false);
    expect(verify("a.b.c", body)).toBe(false);
    expect(verify(signToken({ key: CURRENT, body, alg: "none" }), body)).toBe(false);
  });
});
