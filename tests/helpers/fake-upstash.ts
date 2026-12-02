import { vi } from "vitest";
import { execMemoryCommand, resetMemoryBackendForTest } from "@/lib/store/memory-backend";

/**
 * Routes Upstash REST calls (global fetch) into ONE shared in-memory Redis emulation, so
 * several independently imported module graphs (simulating Vercel + Render processes)
 * talk to the same database. Supports transient failure injection.
 */
export function installFakeUpstash() {
  const prevUrl = process.env.UPSTASH_REDIS_REST_URL;
  const prevToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  process.env.UPSTASH_REDIS_REST_URL = "https://fake-upstash.test";
  process.env.UPSTASH_REDIS_REST_TOKEN = "test-token";
  resetMemoryBackendForTest();

  let failNext = 0;
  let commandCount = 0;
  const realFetch = globalThis.fetch;

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith("https://fake-upstash.test")) return realFetch(input, init);
    commandCount++;
    if (failNext > 0) {
      failNext--;
      return new Response(JSON.stringify({ error: "injected failure" }), { status: 500 });
    }
    const command = JSON.parse(String(init?.body)) as (string | number)[];
    try {
      const result = execMemoryCommand(command);
      return new Response(JSON.stringify({ result: result ?? null }), { status: 200 });
    } catch (err) {
      return new Response(JSON.stringify({ error: String(err) }), { status: 400 });
    }
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;

  return {
    failNextCommands(n: number) {
      failNext = n;
    },
    get commandCount() {
      return commandCount;
    },
    restore() {
      globalThis.fetch = realFetch;
      if (prevUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
      else process.env.UPSTASH_REDIS_REST_URL = prevUrl;
      if (prevToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
      else process.env.UPSTASH_REDIS_REST_TOKEN = prevToken;
      resetMemoryBackendForTest();
    },
  };
}
