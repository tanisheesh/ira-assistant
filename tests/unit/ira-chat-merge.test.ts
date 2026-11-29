import { describe, expect, it } from "vitest";
import {
  IraChatMessage,
  mapServerHistory,
  mergeIraChat,
  PENDING_GRACE_MS,
  stableHistoryId,
} from "@/lib/ira-chat-merge";

const t = (s: number) => new Date(Date.UTC(2026, 10, 29, 10, 0, s)).toISOString();

function local(id: string, sec: number, extra: Partial<IraChatMessage> = {}): IraChatMessage {
  return {
    id,
    senderName: "Tanish",
    text: id,
    timestamp: t(sec),
    fromMe: true,
    status: "pending",
    createdAtMs: Date.now(),
    ...extra,
  };
}

describe("Ask Ira chat reconciliation", () => {
  it("keeps a just-sent message when a stale poll does not contain it yet (no vanish)", () => {
    const server = mapServerHistory([
      { messageId: "old", senderName: "Tanish", text: "old", timestamp: t(1), fromMe: true },
    ]);
    const merged = mergeIraChat([...server, local("new", 5)], server);
    expect(merged.map((m) => m.id)).toEqual(["old", "new"]);
  });

  it("replaces the optimistic bubble with the server copy once confirmed (no duplicate)", () => {
    const optimisticReply = local("u1:reply", 6, { isAssistantReply: true, latencyMs: 900 });
    const server = mapServerHistory([
      { messageId: "u1", senderName: "Tanish", text: "hi", timestamp: t(5), fromMe: true },
      {
        messageId: "u1:reply",
        senderName: "Tanish (Ira)",
        text: "hello!",
        timestamp: t(6),
        fromMe: true,
        isAssistantReply: true,
      },
    ]);
    const merged = mergeIraChat([local("u1", 5), optimisticReply], server);
    expect(merged.map((m) => m.id)).toEqual(["u1", "u1:reply"]);
    expect(merged.every((m) => m.status === undefined)).toBe(true);
    expect(merged[1].latencyMs).toBe(900);
  });

  it("drops unconfirmed pending bubbles after the grace period but keeps failed ones", () => {
    const old = Date.now() - PENDING_GRACE_MS - 1;
    const merged = mergeIraChat(
      [
        local("stale", 1, { createdAtMs: old }),
        local("failed", 2, { status: "failed", createdAtMs: old }),
      ],
      []
    );
    expect(merged.map((m) => m.id)).toEqual(["failed"]);
  });

  it("drops confirmed messages the server no longer has (purged chat)", () => {
    const confirmed = { ...local("gone", 1), status: undefined };
    expect(mergeIraChat([confirmed], [])).toEqual([]);
  });

  it("derives stable ids for legacy id-less entries independent of list position", () => {
    const entry = { senderName: "Tanish (Ira)", text: "legacy", timestamp: t(3), fromMe: true };
    expect(stableHistoryId(entry)).toBe(stableHistoryId({ ...entry }));
    const a = mapServerHistory([entry]);
    const b = mapServerHistory([
      { messageId: "x", senderName: "Tanish", text: "x", timestamp: t(1), fromMe: true },
      entry,
    ]);
    expect(b[1].id).toBe(a[0].id);
    expect(a[0].isAssistantReply).toBe(true);
  });
});
