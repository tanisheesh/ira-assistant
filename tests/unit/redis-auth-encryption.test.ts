import crypto from "crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getAuthStoreStats, useHybridAuthState } from "@/lib/redis-auth";
import { execMemoryCommand } from "@/lib/store/memory-backend";
import { installFakeUpstash } from "../helpers/fake-upstash";

const CREDS_KEY = "ira:wa_auth:v2:creds";
const stored = (key: string) => String(execMemoryCommand(["GET", key]) ?? "");

describe("Redis auth state encrypted at rest", () => {
  let fake: ReturnType<typeof installFakeUpstash>;
  const prevKey = process.env.WA_AUTH_ENC_KEY;

  beforeEach(() => {
    fake = installFakeUpstash();
    process.env.WA_AUTH_ENC_KEY = crypto.randomBytes(32).toString("base64");
  });

  afterEach(() => {
    fake.restore();
    if (prevKey === undefined) delete process.env.WA_AUTH_ENC_KEY;
    else process.env.WA_AUTH_ENC_KEY = prevKey;
  });

  it("writes encrypted creds and keys and reads them back (including Buffers)", async () => {
    const first = await useHybridAuthState();
    first.state.creds.me = { id: "919000000000:5@s.whatsapp.net" };
    await first.saveCreds();
    await first.state.keys.set({
      tctoken: { "123@lid": { token: Buffer.from([7, 8, 9]), timestamp: "1764720000" } },
    });
    await first.flushAuthWrites();

    expect(stored(CREDS_KEY)).toMatch(/^enc:v1:/);
    expect(stored(CREDS_KEY)).not.toContain("919000000000");
    expect(stored("ira:wa_auth:v2:tctoken-123@lid")).toMatch(/^enc:v1:/);
    expect(getAuthStoreStats().encrypted).toBe(true);

    const second = await useHybridAuthState();
    expect(second.state.creds.me?.id).toBe("919000000000:5@s.whatsapp.net");
    const token = await second.state.keys.get("tctoken", ["123@lid"]);
    expect([...token["123@lid"].token]).toEqual([7, 8, 9]);
  });

  it("reads legacy plaintext and encrypts it once in the migration pass", async () => {
    const key = process.env.WA_AUTH_ENC_KEY;
    delete process.env.WA_AUTH_ENC_KEY;
    const legacy = await useHybridAuthState();
    legacy.state.creds.me = { id: "919111111111:2@s.whatsapp.net" };
    await legacy.saveCreds();
    await legacy.state.keys.set({ "lid-mapping": { "919111111111": "456" } });
    await legacy.flushAuthWrites();
    expect(stored(CREDS_KEY)).toContain("919111111111");

    process.env.WA_AUTH_ENC_KEY = key;
    const auth = await useHybridAuthState();
    expect(auth.state.creds.me?.id).toBe("919111111111:2@s.whatsapp.net");

    expect(await auth.encryptLegacyValues()).toBe(2);
    expect(stored(CREDS_KEY)).toMatch(/^enc:v1:/);
    expect(stored("ira:wa_auth:v2:lid-mapping-919111111111")).toMatch(/^enc:v1:/);
    expect(await auth.encryptLegacyValues()).toBe(0);

    const reloaded = await useHybridAuthState();
    const mapping = await reloaded.state.keys.get("lid-mapping", ["919111111111"]);
    expect(mapping["919111111111"]).toBe("456");
  });

  it("leaves the migration marker unset when a pass fails, so the next boot retries", async () => {
    const key = process.env.WA_AUTH_ENC_KEY;
    delete process.env.WA_AUTH_ENC_KEY;
    const legacy = await useHybridAuthState();
    legacy.state.creds.me = { id: "919222222222:3@s.whatsapp.net" };
    await legacy.saveCreds();
    await legacy.flushAuthWrites();

    process.env.WA_AUTH_ENC_KEY = key;
    const auth = await useHybridAuthState();
    fake.failNextCommands(1);
    await expect(auth.encryptLegacyValues()).rejects.toThrow();
    expect(execMemoryCommand(["GET", "ira:wa_auth_meta:v1:encrypted"])).toBeNull();
    expect(stored(CREDS_KEY)).toContain("919222222222");

    expect(await auth.encryptLegacyValues()).toBe(1);
    expect(stored(CREDS_KEY)).toMatch(/^enc:v1:/);
  });

  it("refuses to start without the key instead of overwriting encrypted creds", async () => {
    const first = await useHybridAuthState();
    first.state.creds.me = { id: "919000000000:5@s.whatsapp.net" };
    await first.saveCreds();
    const encryptedCreds = stored(CREDS_KEY);
    const before = getAuthStoreStats().readFailures;

    delete process.env.WA_AUTH_ENC_KEY;
    await expect(useHybridAuthState()).rejects.toThrow(/WA_AUTH_ENC_KEY/);
    process.env.WA_AUTH_ENC_KEY = crypto.randomBytes(32).toString("base64");
    await expect(useHybridAuthState()).rejects.toThrow();

    expect(getAuthStoreStats().readFailures).toBe(before + 2);
    expect(stored(CREDS_KEY)).toBe(encryptedCreds);
  });
});
