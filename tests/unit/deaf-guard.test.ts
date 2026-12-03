import { beforeEach, describe, expect, it, vi } from "vitest";

const redis = vi.hoisted(() => ({
  store: new Map<string, string>(),
  failWrites: false,
}));

vi.mock("@/lib/store", () => ({
  redisExec: vi.fn(async (cmd: (string | number)[]) => {
    const [op, key, value] = cmd as [string, string, string];
    if (op === "GET") return redis.store.get(key) ?? null;
    if (op === "SET") {
      if (redis.failWrites) throw new Error("redis down");
      redis.store.set(key, value);
      return "OK";
    }
    return null;
  }),
}));
vi.mock("@/lib/push", () => ({
  sendOwnerPushNotification: vi.fn(async () => ({ sent: 0, failed: 0, pruned: 0 })),
}));

const LADDER_KEY = "ira:worker:deaf:v1";

/** Fresh module graph per test: the guard caches its ladder in module state. */
async function loadGuard() {
  vi.resetModules();
  const state = await import("@/worker/worker-state");
  const monitor = await import("@/worker/receive-monitor");
  const guard = await import("@/worker/deaf-guard");
  const { ws } = state;
  ws.hasWorkerLock = true;
  ws.connectionOpen = true;
  ws.isShuttingDown = false;
  ws.isRelinkingFullSync = false;
  ws.pendingPostPairingHistorySync = false;
  ws.receive = monitor.createReceiveMonitor(Date.now() - 60_000);
  monitor.markConnected(ws.receive, Date.now() - 60_000);
  monitor.markPendingNotificationsReceived(ws.receive, Date.now() - 59_000);
  const end = vi.fn();
  ws.activeSocket = { end, user: undefined } as unknown as typeof ws.activeSocket;
  const makeDeaf = () => {
    for (let i = 0; i < 6; i++) monitor.recordStub(ws.receive, "Bad MAC", Date.now() - i * 1000);
  };
  return { ws, guard, end, makeDeaf };
}

const deps = () => ({
  send: vi.fn(async () => true),
  restartProcess: vi.fn(async () => undefined),
});

describe("runDeafGuardTick", () => {
  beforeEach(() => {
    redis.store.clear();
    redis.failWrites = false;
  });

  it("does nothing without the worker lock or an open connection", async () => {
    const { ws, guard, makeDeaf } = await loadGuard();
    makeDeaf();
    ws.hasWorkerLock = false;
    expect(await guard.runDeafGuardTick(deps())).toBe("none");
    ws.hasWorkerLock = true;
    ws.connectionOpen = false;
    expect(await guard.runDeafGuardTick(deps())).toBe("none");
    expect(redis.store.has(LADDER_KEY)).toBe(false);
  });

  it("leaves a healthy socket alone", async () => {
    const { guard, end } = await loadGuard();
    expect(await guard.runDeafGuardTick(deps())).toBe("none");
    expect(end).not.toHaveBeenCalled();
  });

  it("recreates the socket on first deaf detection and persists the ladder", async () => {
    const { ws, guard, end, makeDeaf } = await loadGuard();
    makeDeaf();
    const d = deps();
    expect(await guard.runDeafGuardTick(d)).toBe("recreate");
    expect(end).toHaveBeenCalledOnce();
    expect(ws.deafReason).toBe("decrypt_failures");
    expect(JSON.parse(redis.store.get(LADDER_KEY)!)).toMatchObject({ stage: "recreated" });
    expect(d.restartProcess).not.toHaveBeenCalled();
  });

  it("restarts the process when still deaf after a recreate", async () => {
    const { guard, makeDeaf } = await loadGuard();
    makeDeaf();
    redis.store.set(
      LADDER_KEY,
      JSON.stringify({
        stage: "recreated",
        stageAt: Date.now() - 5 * 60_000,
        exits: [],
        lastAlertAt: 0,
        lastReason: null,
      })
    );
    const d = deps();
    expect(await guard.runDeafGuardTick(d)).toBe("restart");
    expect(d.restartProcess).toHaveBeenCalledWith("deaf:decrypt_failures");
  });

  it("never restarts when the exit cannot be recorded (crash-loop cap stays intact)", async () => {
    const { guard, makeDeaf } = await loadGuard();
    makeDeaf();
    redis.store.set(
      LADDER_KEY,
      JSON.stringify({
        stage: "recreated",
        stageAt: Date.now() - 5 * 60_000,
        exits: [],
        lastAlertAt: 0,
        lastReason: null,
      })
    );
    redis.failWrites = true;
    const d = deps();
    expect(await guard.runDeafGuardTick(d)).toBe("none");
    expect(d.restartProcess).not.toHaveBeenCalled();
  });

  it("ignores a corrupt stored ladder and starts from a clean one", async () => {
    const { guard, makeDeaf } = await loadGuard();
    makeDeaf();
    redis.store.set(LADDER_KEY, "{not json");
    expect(await guard.runDeafGuardTick(deps())).toBe("recreate");
  });
});
