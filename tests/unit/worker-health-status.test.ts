import { describe, expect, it } from "vitest";
import { summarizeWorkerHealth, type WorkerHealthInput } from "@/worker/health-status";

const HEALTHY: WorkerHealthInput = {
  connected: true,
  hasWorkerLock: true,
  deafSuspect: false,
  needsRelink: false,
  authReadFailures: 0,
  authWriteFailures: 0,
  authEncrypted: true,
};

describe("summarizeWorkerHealth", () => {
  it("reports ok when the lock owner is connected, receiving and encrypted", () => {
    const { status, checks } = summarizeWorkerHealth(HEALTHY);
    expect(status).toBe("ok");
    expect(Object.values(checks).every((c) => c === "ok")).toBe(true);
  });

  it("treats a standby instance without a socket as healthy", () => {
    const result = summarizeWorkerHealth({ ...HEALTHY, hasWorkerLock: false, connected: false });
    expect(result.status).toBe("ok");
    expect(result.checks).toMatchObject({ lock: "standby", whatsapp: "standby" });
  });

  it("flags a lock owner that lost its WhatsApp socket", () => {
    const result = summarizeWorkerHealth({ ...HEALTHY, connected: false });
    expect(result.status).toBe("degraded");
    expect(result.checks.whatsapp).toBe("error");
  });

  it("ranks relink above a deaf-socket suspicion", () => {
    expect(summarizeWorkerHealth({ ...HEALTHY, deafSuspect: true }).checks.receive).toBe("warn");
    expect(
      summarizeWorkerHealth({ ...HEALTHY, deafSuspect: true, needsRelink: true }).checks.receive
    ).toBe("error");
  });

  it("warns on auth-store failures and on plaintext auth state", () => {
    const failing = summarizeWorkerHealth({ ...HEALTHY, authWriteFailures: 1 });
    expect(failing.checks.authStore).toBe("warn");
    expect(failing.status).toBe("degraded");
    expect(summarizeWorkerHealth({ ...HEALTHY, authEncrypted: false }).checks.authEncryption).toBe(
      "warn"
    );
  });
});
