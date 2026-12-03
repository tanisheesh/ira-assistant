import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { validateProductionEnv } from "@/lib/env";

const VARS = [
  "AUTH_SECRET",
  "BRIDGE_SECRET",
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
  "OPENROUTER_API_KEY",
  "GROQ_API_KEY",
  "GEMINI_API_KEY",
  "QSTASH_TOKEN",
  "QSTASH_CURRENT_SIGNING_KEY",
  "AI_DAILY_PAID_LIMIT",
  "WA_AUTH_ENC_KEY",
] as const;

describe("production env contract", () => {
  const saved = new Map<string, string | undefined>();

  beforeEach(() => {
    for (const name of VARS) {
      saved.set(name, process.env[name]);
      delete process.env[name];
    }
    process.env.BRIDGE_SECRET = "bridge";
    process.env.UPSTASH_REDIS_REST_URL = "https://redis.example.com";
    process.env.UPSTASH_REDIS_REST_TOKEN = "token";
    process.env.GROQ_API_KEY = "gsk_test";
    process.env.WA_AUTH_ENC_KEY = Buffer.alloc(32, 7).toString("base64");
  });

  afterEach(() => {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it("lets the worker run without web-only secrets", () => {
    expect(validateProductionEnv("worker")).toEqual({ ok: true, missing: [], invalid: [] });
  });

  it("flags an unencrypted or malformed WhatsApp auth key on the worker", () => {
    delete process.env.WA_AUTH_ENC_KEY;
    expect(validateProductionEnv("worker").missing[0]).toMatch(/WA_AUTH_ENC_KEY/);

    process.env.WA_AUTH_ENC_KEY = "short";
    expect(validateProductionEnv("worker").invalid.join(" ")).toContain("WA_AUTH_ENC_KEY");
  });

  it("requires AUTH_SECRET on the web even when BRIDGE_SECRET is set", () => {
    const check = validateProductionEnv("web");
    expect(check.ok).toBe(false);
    expect(check.missing).toContain("AUTH_SECRET");
  });

  it("requires QStash signing keys on the web once QStash scheduling is enabled", () => {
    process.env.AUTH_SECRET = "auth";
    expect(validateProductionEnv("web").ok).toBe(true);

    process.env.QSTASH_TOKEN = "qstash";
    expect(validateProductionEnv("web").missing[0]).toMatch(/QSTASH_CURRENT_SIGNING_KEY/);

    process.env.QSTASH_CURRENT_SIGNING_KEY = "sig_current";
    expect(validateProductionEnv("web").ok).toBe(true);
  });

  it("reports missing core services and malformed values", () => {
    delete process.env.GROQ_API_KEY;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    process.env.AI_DAILY_PAID_LIMIT = "lots";
    const check = validateProductionEnv("worker");
    expect(check.ok).toBe(false);
    expect(check.missing).toHaveLength(2);
    expect(check.invalid.join(" ")).toContain("AI_DAILY_PAID_LIMIT");
  });
});
