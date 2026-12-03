import { afterEach, describe, expect, it, vi } from "vitest";
import { parseJsonResilient, stripThinkBlocks } from "@/lib/ai/json-parse";
import {
  getGroqModelChain,
  getPrimaryModelName,
  isOpenRouterConfigured,
  providerCooldown,
} from "@/lib/ai/providers";

describe("LLM JSON parsing", () => {
  it("drops think blocks and code fences before parsing", () => {
    expect(stripThinkBlocks("<think>plan</think> hi")).toBe("hi");
    expect(parseJsonResilient<{ a: number }>('<think>x</think>```json\n{"a":1}\n```')).toEqual({
      a: 1,
    });
  });

  it("pulls the JSON object out of surrounding prose and rejects garbage", () => {
    expect(parseJsonResilient<{ ok: boolean }>('Sure! {"ok": true} hope that helps')).toEqual({
      ok: true,
    });
    expect(parseJsonResilient("no json here")).toBeNull();
    expect(parseJsonResilient("{broken")).toBeNull();
  });
});

describe("LLM provider config", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    providerCooldown.openRouterUntil = 0;
    providerCooldown.geminiUntil = 0;
  });

  it("ignores placeholder keys", () => {
    vi.stubEnv("OPENROUTER_API_KEY", "your_openrouter_key_here");
    expect(isOpenRouterConfigured()).toBe(false);
    vi.stubEnv("OPENROUTER_API_KEY", "x".repeat(24));
    expect(isOpenRouterConfigured()).toBe(true);
  });

  it("names the next provider while the primary one cools down", () => {
    vi.stubEnv("OPENROUTER_API_KEY", "x".repeat(24));
    vi.stubEnv("OPENROUTER_CHAT_MODEL", "anthropic/claude-haiku-4.5");
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv("GROQ_CHAT_MODEL", "openai/gpt-oss-120b");
    expect(getPrimaryModelName()).toBe("anthropic/claude-haiku-4.5");
    providerCooldown.openRouterUntil = Date.now() + 60_000;
    expect(getPrimaryModelName()).toBe("openai/gpt-oss-120b");
  });

  it("builds a de-duplicated Groq fallback chain", () => {
    const chain = getGroqModelChain("chat");
    expect(chain.length).toBe(new Set(chain).size);
    expect(chain.length).toBeGreaterThan(1);
  });
});
