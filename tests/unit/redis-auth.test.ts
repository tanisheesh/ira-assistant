import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBoundedCacheStore } from "@/lib/bounded-cache-store";
import { clearStoredAuthState, getAuthStoreStats, useHybridAuthState } from "@/lib/redis-auth";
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

  it("evicts only the exact identity's sessions, never ids that share a prefix", async () => {
    const auth = await useHybridAuthState();
    const sessionKey = (id: string) => `ira:wa_auth:v2:session-${id}`;
    await auth.state.keys.set({
      session: {
        "919000000000.0": new Uint8Array([1]),
        "919000000000_1.2": new Uint8Array([2]),
        "9190000000001.0": new Uint8Array([3]),
      },
    });
    await auth.flushAuthWrites();

    expect(await auth.evictSessionByPrefix("919000000000")).toBe(2);
    expect(execMemoryCommand(["GET", sessionKey("919000000000.0")])).toBeNull();
    expect(execMemoryCommand(["GET", sessionKey("919000000000_1.2")])).toBeNull();
    expect(execMemoryCommand(["GET", sessionKey("9190000000001.0")])).toBeTruthy();
  });

  it("clears all stored auth even without a loaded handle (relink with unreadable creds)", async () => {
    execMemoryCommand(["SET", "ira:wa_auth:v2:creds", "{not json"]);
    execMemoryCommand(["SET", "ira:wa_auth:v2:session-1.0", "x"]);
    await expect(useHybridAuthState()).rejects.toThrow();
    await clearStoredAuthState();
    expect(execMemoryCommand(["GET", "ira:wa_auth:v2:creds"])).toBeNull();
    expect(execMemoryCommand(["GET", "ira:wa_auth:v2:session-1.0"])).toBeNull();
    const fresh = await useHybridAuthState();
    expect(fresh.state.creds.me).toBeUndefined();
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
