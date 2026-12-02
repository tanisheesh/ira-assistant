import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBoundedCacheStore, getAuthStoreStats, useHybridAuthState } from "@/lib/redis-auth";
import { execMemoryCommand } from "@/lib/store/memory-backend";
import { installFakeUpstash } from "../helpers/fake-upstash";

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

describe("strict Redis auth state (no silent Signal corruption)", () => {
  let fake: ReturnType<typeof installFakeUpstash>;

  beforeEach(() => {
    fake = installFakeUpstash();
  });

  afterEach(() => {
    fake.restore();
  });

  it("starts with fresh creds only when no creds are stored", async () => {
    const auth = await useHybridAuthState();
    expect(auth.state.creds.me).toBeUndefined();
    expect(auth.state.creds.registrationId).toBeGreaterThan(0);
  });

  it("round-trips creds and the Baileys 7 key types across processes", async () => {
    const first = await useHybridAuthState();
    first.state.creds.me = { id: "919000000000:5@s.whatsapp.net", lid: "123:5@lid" };
    await first.saveCreds();
    await first.state.keys.set({
      "lid-mapping": { "919000000000": "123" },
      "device-list": { "919000000000": ["0", "5"] },
      tctoken: { "123@lid": { token: Buffer.from([1, 2, 3]), timestamp: "1764720000" } },
    });
    await first.flushAuthWrites();

    const second = await useHybridAuthState();
    expect(second.state.creds.me?.id).toBe("919000000000:5@s.whatsapp.net");
    const mapping = await second.state.keys.get("lid-mapping", ["919000000000"]);
    expect(mapping["919000000000"]).toBe("123");
    const devices = await second.state.keys.get("device-list", ["919000000000"]);
    expect(devices["919000000000"]).toEqual(["0", "5"]);
    const token = await second.state.keys.get("tctoken", ["123@lid"]);
    expect(Buffer.isBuffer(token["123@lid"].token)).toBe(true);
    expect([...token["123@lid"].token]).toEqual([1, 2, 3]);
  });

  it("throws on a creds read failure instead of overwriting real creds", async () => {
    const first = await useHybridAuthState();
    first.state.creds.me = { id: "919000000000:5@s.whatsapp.net" };
    await first.saveCreds();
    const before = getAuthStoreStats().readFailures;

    fake.failNextCommands(1);
    await expect(useHybridAuthState()).rejects.toThrow();
    expect(getAuthStoreStats().readFailures).toBe(before + 1);

    const stored = execMemoryCommand(["GET", "ira:wa_auth:v2:creds"]);
    expect(String(stored)).toContain("919000000000:5@s.whatsapp.net");
  });

  it("propagates key read failures so libsignal never treats a session as missing", async () => {
    const auth = await useHybridAuthState();
    fake.failNextCommands(1);
    await expect(auth.state.keys.get("session", ["919000000000.0"])).rejects.toThrow();
  });

  it("propagates key write failures so Baileys can retry the transaction", async () => {
    const auth = await useHybridAuthState();
    const before = getAuthStoreStats().writeFailures;
    fake.failNextCommands(1);
    await expect(
      auth.state.keys.set({ "sender-key-memory": { "group@g.us": { "1@s.whatsapp.net": true } } })
    ).rejects.toThrow();
    expect(getAuthStoreStats().writeFailures).toBe(before + 1);

    // The per-key queue keeps working after a failed write.
    await auth.state.keys.set({
      "sender-key-memory": { "group@g.us": { "1@s.whatsapp.net": true } },
    });
    await auth.flushAuthWrites();
    expect(execMemoryCommand(["GET", "ira:wa_auth:v2:sender-key-memory-group@g.us"])).toBeTruthy();
  });
});
