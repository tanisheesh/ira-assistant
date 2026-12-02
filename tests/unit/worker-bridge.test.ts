import http from "http";
import { afterEach, describe, expect, it } from "vitest";
import { createWorkerHttpServer } from "@/worker/http-bridge";

async function startTempServer(connected = true) {
  const server = createWorkerHttpServer({
    getHealthPayload: () => ({ ok: true, connected }),
    isConnected: () => connected,
    onSyncContacts: async () => ({ savedPhonebookNames: 10 }),
    onHealDossiers: async () => ({ dossiersHealed: 2 }),
    onRelinkFullSync: async () => ({ message: "relinking" }),
    onDisconnectWhatsApp: async () => ({ message: "disconnected" }),
    onHealSession: async (jid: string) => ({ evicted: jid.endsWith("@g.us") ? 2 : 1 }),
    onSendMessage: async () => true,
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

describe("worker HTTP bridge security", () => {
  const originalSecret = process.env.BRIDGE_SECRET;
  const openServers: http.Server[] = [];

  afterEach(async () => {
    if (originalSecret === undefined) delete process.env.BRIDGE_SECRET;
    else process.env.BRIDGE_SECRET = originalSecret;

    for (const s of openServers.splice(0)) {
      await new Promise<void>((r) => s.close(() => r()));
    }
  });

  it("allows GET /health publicly and blocks unauthenticated POST routes", async () => {
    process.env.BRIDGE_SECRET = "worker-test-secret-xyz";
    const { server, baseUrl } = await startTempServer(true);
    openServers.push(server);

    const healthRes = await fetch(`${baseUrl}/health`);
    expect(healthRes.status).toBe(200);

    const unauth = await fetch(`${baseUrl}/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chatId: "123@g.us", text: "hi" }),
    });
    expect(unauth.status).toBe(401);

    const badPayload = await fetch(`${baseUrl}/send`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-bridge-secret": "worker-test-secret-xyz",
      },
      body: JSON.stringify({ chatId: "", text: "" }),
    });
    expect(badPayload.status).toBe(400);

    const goodSend = await fetch(`${baseUrl}/send`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-bridge-secret": "worker-test-secret-xyz",
      },
      body: JSON.stringify({ chatId: "123@g.us", text: "Hello!" }),
    });
    expect(goodSend.status).toBe(200);

    const disconnectRes = await fetch(`${baseUrl}/disconnect-whatsapp`, {
      method: "POST",
      headers: { "x-bridge-secret": "worker-test-secret-xyz" },
    });
    expect(disconnectRes.status).toBe(200);
    expect(await disconnectRes.json()).toMatchObject({ ok: true, message: "disconnected" });
  });

  it("validates and authenticates the manual /heal-session repair route", async () => {
    process.env.BRIDGE_SECRET = "worker-test-secret-xyz";
    const { server, baseUrl } = await startTempServer(true);
    openServers.push(server);
    const post = (body: unknown, secret?: string) =>
      fetch(`${baseUrl}/heal-session`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(secret ? { "x-bridge-secret": secret } : {}),
        },
        body: JSON.stringify(body),
      });

    expect((await post({ jid: "919000000000@s.whatsapp.net" })).status).toBe(401);
    expect((await post({ jid: "../../etc" }, "worker-test-secret-xyz")).status).toBe(400);
    expect((await post({}, "worker-test-secret-xyz")).status).toBe(400);

    const user = await post({ jid: "919000000000@s.whatsapp.net" }, "worker-test-secret-xyz");
    expect(user.status).toBe(200);
    expect(await user.json()).toMatchObject({ ok: true, evicted: 1 });
    const group = await post({ jid: "120363000000000000@g.us" }, "worker-test-secret-xyz");
    expect(await group.json()).toMatchObject({ ok: true, evicted: 2 });
  });

  it("fails closed when BRIDGE_SECRET is unset", async () => {
    delete process.env.BRIDGE_SECRET;
    const { server, baseUrl } = await startTempServer(true);
    openServers.push(server);

    const res = await fetch(`${baseUrl}/sync-contacts`, {
      method: "POST",
      headers: { "x-bridge-secret": "any-value" },
    });
    expect(res.status).toBe(401);
  });
});
