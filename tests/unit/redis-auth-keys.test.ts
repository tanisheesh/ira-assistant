import { afterEach, describe, expect, it, vi } from "vitest";

const redisExec = vi.fn();
vi.mock("@/lib/store", () => ({ redisExec: (cmd: unknown[]) => redisExec(cmd) }));

const { scanAuthKeys } = await import("@/lib/redis-auth-keys");

describe("scanAuthKeys", () => {
  afterEach(() => redisExec.mockReset());

  it("follows the cursor until Redis returns 0", async () => {
    redisExec
      .mockResolvedValueOnce(["17", ["ira:wa_auth:v2:creds"]])
      .mockResolvedValueOnce(["42", []])
      .mockResolvedValueOnce(["0", ["ira:wa_auth:v2:session-1"]]);
    await expect(scanAuthKeys("ira:wa_auth:v2:*")).resolves.toEqual([
      "ira:wa_auth:v2:creds",
      "ira:wa_auth:v2:session-1",
    ]);
    expect(redisExec).toHaveBeenCalledTimes(3);
    expect(redisExec.mock.calls[1][0]).toEqual([
      "SCAN",
      "17",
      "MATCH",
      "ira:wa_auth:v2:*",
      "COUNT",
      200,
    ]);
  });

  it("throws on a malformed page instead of returning a partial list", async () => {
    redisExec.mockResolvedValueOnce(["9", ["ira:wa_auth:v2:creds"]]).mockResolvedValueOnce(null);
    await expect(scanAuthKeys("ira:wa_auth:v2:*")).rejects.toThrow(/malformed/);
  });

  it("throws when the cursor never returns to 0", async () => {
    redisExec.mockResolvedValue(["7", []]);
    await expect(scanAuthKeys("ira:wa_auth:v2:*")).rejects.toThrow(/did not finish/);
  });
});
