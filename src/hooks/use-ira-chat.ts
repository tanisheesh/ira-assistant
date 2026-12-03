"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  IraChatMessage,
  mapServerHistory,
  mergeIraChat,
  readJsonSafely,
  ServerHistoryEntry,
} from "@/lib/ira-chat-merge";
import { WEB_CONSOLE_CHAT_ID } from "@/lib/web-console";

export type { IraChatMessage } from "@/lib/ira-chat-merge";

const HISTORY_POLL_MS = 4_000;

export type IraChatStatus = "loading" | "ready" | "error";

interface WebhookReply {
  ok?: boolean;
  error?: string;
  triggered?: boolean;
  paused?: boolean;
  replyText?: string;
  replyDisplayText?: string;
  replyHistoryId?: string;
  latencyMs?: number;
}

function newMessageId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? `web_${crypto.randomUUID()}`
    : `web_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Ask Ira private console state. Server history (by stable id) is authoritative; a
 * monotonically increasing request sequence + AbortController guarantee that an older or
 * slower poll can never overwrite a newer view or a just-sent optimistic message.
 */
export function useIraChat(params: {
  active: boolean;
  ownerName: string;
  onError: (message: string) => void;
}) {
  const { active, ownerName, onError } = params;
  const [messages, setMessages] = useState<IraChatMessage[]>([]);
  const [status, setStatus] = useState<IraChatStatus>("loading");
  const [thinking, setThinking] = useState(false);

  const seqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const thinkingRef = useRef(false);
  const loadedOnceRef = useRef(false);

  const loadHistory = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++seqRef.current;
    try {
      const res = await fetch(
        `/api/dashboard?chatHistory=${encodeURIComponent(WEB_CONSOLE_CHAT_ID)}`,
        { cache: "no-store", signal: controller.signal }
      );
      const json = await readJsonSafely<{ ok?: boolean; messages?: ServerHistoryEntry[] }>(res);
      if (seq !== seqRef.current) return;
      if (!res.ok || !json?.ok) {
        if (!loadedOnceRef.current) setStatus("error");
        return;
      }
      const server = mapServerHistory(json.messages || []);
      setMessages((local) => mergeIraChat(local, server));
      loadedOnceRef.current = true;
      setStatus("ready");
    } catch (err) {
      if (controller.signal.aborted || seq !== seqRef.current) return;
      if (!loadedOnceRef.current) setStatus("error");
      onError(`Could not load your chat with Ira (${String(err).slice(0, 60)}).`);
    }
  }, [onError]);

  useEffect(() => {
    if (!active) return;
    const initialTimer = setTimeout(() => void loadHistory(), 0);
    const interval = setInterval(() => {
      if (!document.hidden && !thinkingRef.current) void loadHistory();
    }, HISTORY_POLL_MS);
    const onVisible = () => {
      if (!document.hidden && !thinkingRef.current) void loadHistory();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
      abortRef.current?.abort();
    };
  }, [active, loadHistory]);

  const setThinkingState = useCallback((value: boolean) => {
    thinkingRef.current = value;
    setThinking(value);
  }, []);

  const send = useCallback(
    async (prompt: string, retryOfId?: string) => {
      const text = prompt.trim();
      if (!text || thinkingRef.current) return;
      const messageId = retryOfId || newMessageId();
      const now = Date.now();

      // Invalidate any in-flight poll so it cannot overwrite the optimistic bubble.
      abortRef.current?.abort();
      seqRef.current++;
      setThinkingState(true);
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== messageId),
        {
          id: messageId,
          senderName: ownerName,
          text,
          timestamp: new Date(now).toISOString(),
          fromMe: true,
          status: "pending",
          retryPrompt: text,
          createdAtMs: now,
        },
      ]);

      try {
        const res = await fetch("/api/webhook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messageId,
            chatId: WEB_CONSOLE_CHAT_ID,
            chatName: "Private Command",
            isGroup: false,
            senderName: ownerName,
            fromMe: true,
            text,
            simulateOnly: true,
          }),
        });
        const json = await readJsonSafely<WebhookReply>(res);
        if (!res.ok || !json?.ok) {
          throw new Error(json?.error || `HTTP ${res.status}`);
        }
        if (json.paused) onError("Ira is paused. Resume her from Overview to get replies.");
        const replyText = json.replyDisplayText || json.replyText;
        if (replyText) {
          const replyAt = Date.now();
          setMessages((prev) => [
            ...prev,
            {
              id: json.replyHistoryId || `${messageId}:reply`,
              senderName: `${ownerName} (Ira)`,
              text: replyText,
              timestamp: new Date(replyAt).toISOString(),
              fromMe: true,
              isAssistantReply: true,
              latencyMs: json.latencyMs,
              status: "pending",
              createdAtMs: replyAt,
            },
          ]);
        }
      } catch (err) {
        setMessages((prev) =>
          prev.map((m) => (m.id === messageId ? { ...m, status: "failed" } : m))
        );
        onError(
          `Ira could not reply: ${String(err instanceof Error ? err.message : err).slice(0, 80)}`
        );
      } finally {
        setThinkingState(false);
        void loadHistory();
      }
    },
    [loadHistory, onError, ownerName, setThinkingState]
  );

  // Stable identity (reads the latest thread via a ref) so memoized bubbles don't re-render.
  const messagesRef = useRef(messages);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  const retry = useCallback(
    (failedId: string) => {
      const failed = messagesRef.current.find((m) => m.id === failedId && m.status === "failed");
      if (failed?.retryPrompt) void send(failed.retryPrompt, failed.id);
    },
    [send]
  );

  const reset = useCallback(() => {
    abortRef.current?.abort();
    seqRef.current++;
    setMessages([]);
  }, []);

  return { messages, status, thinking, send, retry, reload: loadHistory, reset };
}
