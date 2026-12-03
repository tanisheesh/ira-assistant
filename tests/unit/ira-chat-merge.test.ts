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

  it("keeps older loaded messages that only scrolled out of a full server window (no top jump)", () => {
    const confirmed = (id: string, sec: number) => ({ ...local(id, sec), status: undefined });
    const thread = [confirmed("a", 1), confirmed("b", 2), confirmed("c", 3)];
    const fullWindow = mapServerHistory([
      { messageId: "b", senderName: "Tanish", text: "b", timestamp: t(2), fromMe: true },
      { messageId: "c", senderName: "Tanish", text: "c", timestamp: t(3), fromMe: true },
      { messageId: "d", senderName: "Tanish", text: "d", timestamp: t(4), fromMe: true },
    ]);
    expect(mergeIraChat(thread, fullWindow, Date.now(), 3).map((m) => m.id)).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
  });

  it("still drops messages purged from inside a partial server snapshot", () => {
    const confirmed = (id: string, sec: number) => ({ ...local(id, sec), status: undefined });
    const server = mapServerHistory([
      { messageId: "c", senderName: "Tanish", text: "c", timestamp: t(3), fromMe: true },
    ]);
    const merged = mergeIraChat([confirmed("a", 1), confirmed("c", 3)], server, Date.now(), 60);
    expect(merged.map((m) => m.id)).toEqual(["c"]);
  });

  it("returns the same array and objects when a poll changes nothing (no re-render)", () => {
    const server = mapServerHistory([
      { messageId: "x", senderName: "Tanish", text: "x", timestamp: t(1), fromMe: true },
      {
        messageId: "x:reply",
        senderName: "Tanish (Ira)",
        text: "ok",
        timestamp: t(2),
        fromMe: true,
        isAssistantReply: true,
      },
    ]);
    const first = mergeIraChat([], server);
    const again = mergeIraChat(
      first,
      mapServerHistory([
        { messageId: "x", senderName: "Tanish", text: "x", timestamp: t(1), fromMe: true },
        {
          messageId: "x:reply",
          senderName: "Tanish (Ira)",
          text: "ok",
          timestamp: t(2),
          fromMe: true,
          isAssistantReply: true,
        },
      ])
    );
    expect(again).toBe(first);
    const edited = mergeIraChat(first, [first[0], { ...first[1], text: "edited" }]);
    expect(edited).not.toBe(first);
    expect(edited[0]).toBe(first[0]);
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
