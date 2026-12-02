import { describe, expect, it } from "vitest";
import {
  ALERT_ONLY_COOLDOWN_MS,
  decideDeafAction,
  emptyDeafLadderState,
  EXIT_WINDOW_MS,
  MAX_EXITS,
} from "@/worker/deaf-ladder";
import {
  createReceiveMonitor,
  evaluateReceiveHealth,
  isWithinActiveHours,
  markConnected,
  markPendingNotificationsReceived,
  resetForNewSocket,
  ReceiveHealthConfig,
  recordDecoded,
  recordDrop,
  recordStub,
  summarizeReceiveHealth,
} from "@/worker/receive-monitor";

const MIN = 60_000;
// 2026-12-03 10:00 IST (inside active hours) and 03:00 IST (outside).
const DAY = Date.parse("2026-12-03T04:30:00.000Z");
const NIGHT = Date.parse("2026-12-02T21:30:00.000Z");

const cfg: ReceiveHealthConfig = {
  silenceMs: 45 * MIN,
  failureWindowMs: 10 * MIN,
  failureThreshold: 5,
  pendingTimeoutMs: 10 * MIN,
  activeStartHour: 8,
  activeEndHour: 1,
  timezone: "Asia/Kolkata",
};

function openMonitor(at: number) {
  const m = createReceiveMonitor(at);
  markConnected(m, at);
  markPendingNotificationsReceived(m, at + 1000);
  return m;
}

describe("evaluateReceiveHealth", () => {
  it("is healthy right after connect with pending notifications delivered", () => {
    const m = openMonitor(DAY);
    expect(evaluateReceiveHealth(m, DAY + 2 * MIN, cfg)).toEqual({ healthy: true });
  });

  it("flags decrypt_failures when stubs pile up with zero decoded messages", () => {
    const m = openMonitor(DAY);
    for (let i = 0; i < 5; i++) recordStub(m, "Bad MAC", DAY + i * 1000);
    expect(evaluateReceiveHealth(m, DAY + 2 * MIN, cfg)).toEqual({
      healthy: false,
      reason: "decrypt_failures",
    });
  });

  it("does not flag decrypt_failures when real messages still decode", () => {
    const m = openMonitor(DAY);
    for (let i = 0; i < 8; i++) recordStub(m, "Bad MAC", DAY + i * 1000);
    recordDecoded(m, DAY + 30_000);
    expect(evaluateReceiveHealth(m, DAY + 2 * MIN, cfg).healthy).toBe(true);
  });

  it("does not let a fresh connection inherit the previous connection's stubs", () => {
    const m = openMonitor(DAY);
    for (let i = 0; i < 6; i++) recordStub(m, "No session", DAY + i * 1000);
    resetForNewSocket(m, DAY + MIN);
    markPendingNotificationsReceived(m, DAY + MIN + 500);
    markConnected(m, DAY + MIN + 800);
    expect(evaluateReceiveHealth(m, DAY + 2 * MIN, cfg).healthy).toBe(true);
  });

  it("flags pending_sync_stuck when nothing decodes and the offline queue never confirms", () => {
    const m = createReceiveMonitor(DAY);
    markConnected(m, DAY);
    expect(evaluateReceiveHealth(m, DAY + 9 * MIN, cfg).healthy).toBe(true);
    expect(evaluateReceiveHealth(m, DAY + 11 * MIN, cfg)).toEqual({
      healthy: false,
      reason: "pending_sync_stuck",
    });
  });

  it("does not flag pending_sync_stuck while messages still decode (marker never sent)", () => {
    const m = createReceiveMonitor(DAY);
    markConnected(m, DAY);
    recordDecoded(m, DAY + MIN);
    expect(evaluateReceiveHealth(m, DAY + 20 * MIN, cfg).healthy).toBe(true);
  });

  it("keeps an offline-queue confirmation that arrived before `open`", () => {
    const m = createReceiveMonitor(DAY);
    resetForNewSocket(m, DAY);
    markPendingNotificationsReceived(m, DAY + 2000);
    markConnected(m, DAY + 3000);
    expect(evaluateReceiveHealth(m, DAY + 10 * MIN, cfg).healthy).toBe(true);
  });

  it("flags silence after the window once the connection has decoded something", () => {
    const m = openMonitor(DAY);
    recordDecoded(m, DAY + MIN);
    expect(evaluateReceiveHealth(m, DAY + 40 * MIN, cfg).healthy).toBe(true);
    expect(evaluateReceiveHealth(m, DAY + 47 * MIN, cfg)).toEqual({
      healthy: false,
      reason: "silence",
    });
  });

  it("gives a connection that decoded nothing twice the silence window", () => {
    const m = openMonitor(DAY);
    expect(evaluateReceiveHealth(m, DAY + 60 * MIN, cfg).healthy).toBe(true);
    expect(evaluateReceiveHealth(m, DAY + 91 * MIN, cfg).reason).toBe("silence");
  });

  it("never judges silence outside active hours", () => {
    const m = openMonitor(NIGHT);
    recordDecoded(m, NIGHT);
    expect(evaluateReceiveHealth(m, NIGHT + 3 * 60 * MIN, cfg).healthy).toBe(true);
  });
});

describe("isWithinActiveHours", () => {
  it("handles windows that wrap past midnight", () => {
    expect(isWithinActiveHours(DAY, cfg)).toBe(true);
    expect(isWithinActiveHours(Date.parse("2026-12-02T19:00:00.000Z"), cfg)).toBe(true); // 00:30 IST
    expect(isWithinActiveHours(NIGHT, cfg)).toBe(false); // 03:00 IST
  });
});

describe("summarizeReceiveHealth", () => {
  it("reports counts for the last hour and the dominant stub reason", () => {
    const m = openMonitor(DAY);
    recordStub(m, "Bad MAC", DAY);
    recordStub(m, "Bad MAC", DAY + 1);
    recordStub(m, "No session", DAY + 2);
    recordDecoded(m, DAY + 3);
    recordDrop(m, "duplicate");
    const s = summarizeReceiveHealth(m, DAY + MIN);
    expect(s).toMatchObject({
      decodedLastHour: 1,
      stubsLastHour: 3,
      topStubReason: "Bad MAC",
      pendingNotificationsReceived: true,
    });
    expect(s.totals.drops).toEqual({ duplicate: 1 });
    expect(summarizeReceiveHealth(m, DAY + 2 * 60 * MIN).stubsLastHour).toBe(0);
  });
});

describe("decideDeafAction ladder", () => {
  const deaf = { healthy: false, reason: "silence" as const };
  const healthy = { healthy: true };

  it("recreates first, then restarts if still deaf", () => {
    const first = decideDeafAction(emptyDeafLadderState(), deaf, DAY, null);
    expect(first.action).toBe("recreate");
    const second = decideDeafAction(first.next, deaf, DAY + 90 * MIN, null);
    expect(second.action).toBe("restart");
    expect(second.next.exits).toEqual([DAY + 90 * MIN]);
  });

  it("does not reset after a recreate until a message is actually decoded", () => {
    const { next } = decideDeafAction(emptyDeafLadderState(), deaf, DAY, null);
    expect(decideDeafAction(next, healthy, DAY + MIN, null).action).toBe("none");
    expect(decideDeafAction(next, healthy, DAY + MIN, DAY - MIN).action).toBe("none");
    const recovered = decideDeafAction(next, healthy, DAY + 2 * MIN, DAY + MIN);
    expect(recovered.action).toBe("reset");
    expect(recovered.next.stage).toBe("ok");
  });

  it("stops restarting after the crash-loop cap and only alerts with a cooldown", () => {
    let state = decideDeafAction(emptyDeafLadderState(), deaf, DAY, null).next;
    let t = DAY;
    for (let i = 0; i < MAX_EXITS; i++) {
      t += 10 * MIN;
      const step = decideDeafAction(state, deaf, t, null);
      expect(step.action).toBe("restart");
      state = step.next;
    }
    t += 10 * MIN;
    const capped = decideDeafAction(state, deaf, t, null);
    expect(capped.action).toBe("none");
    const later = decideDeafAction(capped.next, deaf, t + ALERT_ONLY_COOLDOWN_MS, null);
    expect(later.action).toBe("alert_only");
  });

  it("forgets restarts older than the exit window", () => {
    const old = { ...emptyDeafLadderState(), stage: "recreated" as const, stageAt: DAY };
    old.exits = [DAY, DAY + 1, DAY + 2];
    const step = decideDeafAction(old, deaf, DAY + EXIT_WINDOW_MS + 10, null);
    expect(step.action).toBe("restart");
    expect(step.next.exits).toHaveLength(1);
  });
});
