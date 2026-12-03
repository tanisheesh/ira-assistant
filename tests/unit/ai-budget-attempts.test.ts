import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callAIText, getPaidAiUsageToday, resetPaidCallCounterForTest } from "@/lib/ai-client";

const ENV = [
  "OPENROUTER_API_KEY",
  "OPENROUTER_CHAT_MODEL",
  "GEMINI_API_KEY",
  "GROQ_API_KEY",
  "AI_API_KEY",
  "AI_DAILY_PAID_LIMIT",
  "UPSTASH_REDIS_REST_URL",
] as const;

describe("paid AI budget is reserved per billed attempt", () => {
  const saved = new Map<string, string | undefined>();

  beforeEach(() => {
    for (const name of ENV) {
      saved.set(name, process.env[name]);
      delete process.env[name];
    }
    // Low-entropy placeholder (only has to pass the "configured" length check).
    process.env.OPENROUTER_API_KEY = "x".repeat(24);
    process.env.AI_DAILY_PAID_LIMIT = "10";
    resetPaidCallCounterForTest();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it("counts a fallback model as a second paid call", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("upstream error", { status: 500 }))
      .mockResolvedValueOnce(
        Response.json({ choices: [{ message: { content: "Haan, ho gaya." } }] })
      );
    vi.stubGlobal("fetch", fetchMock);

    const result = await callAIText({ messages: [{ role: "user", content: "hi" }] });

    expect(result?.text).toBe("Haan, ho gaya.");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((await getPaidAiUsageToday()).used).toBe(2);
  });

  it("stops trying paid models once the daily cap is spent", async () => {
    process.env.AI_DAILY_PAID_LIMIT = "1";
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("upstream error", { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);

    expect(await callAIText({ messages: [{ role: "user", content: "hi" }] })).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("caps the requested output tokens sent to the provider", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ choices: [{ message: { content: "ok" } }] }));
    vi.stubGlobal("fetch", fetchMock);

    await callAIText({ messages: [{ role: "user", content: "hi" }], maxTokens: 100_000 });
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as { max_tokens: number };
    expect(body.max_tokens).toBe(600);
  });
});
