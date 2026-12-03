"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Loader2, Send, Trash2 } from "lucide-react";
import { IraChatMessage, IraChatStatus } from "@/hooks/use-ira-chat";
import { EmptyState } from "../ui/empty-state";
import { ErrorBanner } from "../ui/error-banner";
import { ChatBubble, ThinkingBubble, ThreadSkeleton } from "./ira-chat-bubbles";

interface IraChatTabProps {
  messages: IraChatMessage[];
  status: IraChatStatus;
  thinking: boolean;
  isConnected: boolean;
  modelName?: string;
  onSendMessage: (prompt: string) => Promise<unknown>;
  onRetryMessage: (messageId: string) => void;
  onReload: () => void;
  onClearChat: () => void;
}

const QUICK_COMMANDS = ["status", "morning brief", "list tasks", "hisaab"];
/** Within this distance of the page bottom, new messages keep the thread pinned to the end. */
const NEAR_BOTTOM_PX = 160;

function isNearPageBottom(): boolean {
  const doc = document.documentElement;
  return window.innerHeight + window.scrollY >= doc.scrollHeight - NEAR_BOTTOM_PX;
}

export function IraChatTab({
  messages,
  status,
  thinking,
  isConnected,
  modelName,
  onSendMessage,
  onRetryMessage,
  onReload,
  onClearChat,
}: IraChatTabProps) {
  const [input, setInput] = useState("");
  const endRef = useRef<HTMLDivElement | null>(null);
  const threadRef = useRef<HTMLDivElement | null>(null);
  const pinnedRef = useRef(true);
  const didInitialScrollRef = useRef(false);
  // After the owner sends, follow the thread until Ira's reply lands (like WhatsApp does).
  const awaitingReplyRef = useRef(false);
  const lastMessage = messages[messages.length - 1];
  const lastMessageId = lastMessage?.id;
  const lastIsOwnSend = Boolean(
    lastMessage && !lastMessage.isAssistantReply && lastMessage.status === "pending"
  );

  // Track whether the owner is reading the end of the thread or older messages.
  useEffect(() => {
    const update = () => {
      pinnedRef.current = isNearPageBottom();
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);

  // Older history merged in, or a reply that grows after render, changes the thread height without
  // changing the last message: keep the end in view while the owner is following the thread.
  useEffect(() => {
    const thread = threadRef.current;
    if (!thread || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (!didInitialScrollRef.current) return;
      if (pinnedRef.current || awaitingReplyRef.current) {
        endRef.current?.scrollIntoView({ block: "end" });
      }
    });
    observer.observe(thread);
    return () => observer.disconnect();
  }, []);

  // Before paint, jump (no animation) to the newest message: on first load, on the owner's own
  // send and its reply, otherwise only if they were already at the end of the thread.
  useLayoutEffect(() => {
    const end = endRef.current;
    if (!end || (!lastMessageId && !thinking)) return;
    if (lastIsOwnSend) awaitingReplyRef.current = true;
    if (!didInitialScrollRef.current || pinnedRef.current || awaitingReplyRef.current) {
      didInitialScrollRef.current = true;
      end.scrollIntoView({ block: "end" });
      pinnedRef.current = true;
    }
    if (!thinking && !lastIsOwnSend) awaitingReplyRef.current = false;
  }, [lastMessageId, thinking, lastIsOwnSend]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = input.trim();
    if (!cleaned || thinking) return;
    setInput("");
    await onSendMessage(cleaned);
  };

  return (
    <div className="flex flex-col min-h-[calc(100dvh-7rem-env(safe-area-inset-bottom))] lg:min-h-[calc(100dvh-3.25rem)] bg-canvas">
      {/* Compact Conversation Header */}
      <div className="px-4 sm:px-6 py-3 border-b border-white/[0.08] bg-panel flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="relative shrink-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/ira-companion.webp"
              alt="Ira"
              className="h-9 w-9 rounded-lg object-cover border border-white/10"
            />
            <span
              aria-hidden="true"
              className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-panel ${
                thinking ? "bg-accent" : isConnected ? "bg-emerald-400" : "bg-amber-400"
              }`}
            />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-ink truncate">Private Chat with Ira</div>
            <div className="font-mono text-[10px] text-ink-muted truncate">
              {thinking
                ? "Ira is typing..."
                : modelName
                  ? `Persistent console · ${modelName}`
                  : "Persistent console"}
            </div>
          </div>
        </div>

        {messages.length > 0 ? (
          <button
            type="button"
            disabled={thinking}
            onClick={onClearChat}
            className="h-10 sm:h-8 px-2.5 rounded-md border border-white/[0.1] bg-surface hover:bg-rose-500/15 hover:border-rose-500/30 text-ink-secondary hover:text-rose-200 text-xs font-mono inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 disabled:opacity-40 whitespace-nowrap"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Clear</span>
          </button>
        ) : null}
      </div>

      {/* Persistent Chat Thread */}
      <div
        ref={threadRef}
        className="flex-1 px-4 sm:px-6 pt-5 pb-10 space-y-4 max-w-4xl w-full mx-auto"
      >
        {status === "error" && messages.length === 0 ? (
          <ErrorBanner message="Couldn't load your chat with Ira." onRetry={onReload} />
        ) : status === "loading" && messages.length === 0 ? (
          <ThreadSkeleton />
        ) : messages.length === 0 ? (
          <EmptyState
            title="Private space to talk directly with Ira"
            description="Ask for live updates, check Introbot PRs, manage reminders & tasks, or draft messages privately."
            codeHint="status"
          />
        ) : (
          messages.map((m) => (
            <ChatBubble key={m.id} message={m} thinking={thinking} onRetry={onRetryMessage} />
          ))
        )}

        {thinking ? <ThinkingBubble /> : null}

        <div ref={endRef} className="h-4 scroll-mb-40 lg:scroll-mb-32" />
      </div>

      {/* Sticky Bottom Composer */}
      <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] lg:bottom-0 z-20 border-t border-white/[0.08] bg-header/95 backdrop-blur-md px-4 sm:px-6 py-3">
        <div className="max-w-4xl mx-auto space-y-2">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0 py-0.5">
            <span className="font-mono text-[10px] text-ink-muted shrink-0 mr-0.5">Quick:</span>
            {QUICK_COMMANDS.map((cmd) => (
              <button
                key={cmd}
                type="button"
                disabled={thinking}
                onClick={() => void onSendMessage(cmd)}
                className="font-mono text-[11px] sm:text-[10px] text-ink-secondary hover:text-white bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.08] px-2.5 py-1 sm:px-2 sm:py-0.5 rounded transition-colors cursor-pointer disabled:opacity-40 shrink-0 whitespace-nowrap"
              >
                /{cmd}
              </button>
            ))}
          </div>

          <form
            onSubmit={handleSubmit}
            className="flex items-center gap-2 rounded-md bg-surface border border-white/[0.12] focus-within:border-accent focus-within:ring-1 focus-within:ring-accent/25 px-3 py-1.5 transition-all"
          >
            <label htmlFor="ira-chat-input" className="sr-only">
              Message Ira privately
            </label>
            <input
              id="ira-chat-input"
              data-no-focus-ring="true"
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Message Ira..."
              className="flex-1 min-w-0 bg-transparent text-base sm:text-sm text-ink placeholder:text-ink-muted py-1 focus:outline-none"
            />
            <button
              type="submit"
              disabled={thinking || !input.trim()}
              className="h-10 sm:h-8 rounded-md bg-ink hover:bg-accent text-canvas font-semibold text-xs px-3.5 sm:px-3 flex items-center gap-1.5 disabled:opacity-35 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            >
              {thinking ? (
                <Loader2 className="h-3.5 w-3.5 sm:h-3 sm:w-3 animate-spin" aria-hidden="true" />
              ) : (
                <Send className="h-3.5 w-3.5 sm:h-3 sm:w-3" aria-hidden="true" />
              )}
              <span>Send</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
