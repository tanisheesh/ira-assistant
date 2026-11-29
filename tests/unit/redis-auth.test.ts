import { describe, expect, it } from "vitest";
import { createBoundedCacheStore } from "@/lib/redis-auth";

describe("Baileys Signal retry cache store", () => {
  it("stores, reads, deletes, flushes, and caps entries cleanly", () => {
    const cache = createBoundedCacheStore(3, 60_000);
    cache.set("a", 1);
    cache.set("b", 2);
    cache.set("c", 3);
    expect(cache.get<number>("a")).toBe(1);
    expect(cache.get<number>("b")).toBe(2);

    // Adding a 4th item evicts oldest entry ("a")
    cache.set("d", 4);
    expect(cache.get<number>("a")).toBeUndefined();
    expect(cache.get<number>("d")).toBe(4);

    cache.del("b");
    expect(cache.get<number>("b")).toBeUndefined();

    cache.flushAll();
    expect(cache.get<number>("c")).toBeUndefined();
    expect(cache.get<number>("d")).toBeUndefined();
  });

  it("expires stale entries past TTL", async () => {
    const cache = createBoundedCacheStore(10, 15);
    cache.set("retry_1", 2);
    expect(cache.get<number>("retry_1")).toBe(2);
    await new Promise((r) => setTimeout(r, 30));
    expect(cache.get<number>("retry_1")).toBeUndefined();
  });
});
