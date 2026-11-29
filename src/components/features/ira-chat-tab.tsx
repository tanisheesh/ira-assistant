"use client";

import React, { useEffect, useRef, useState } from "react";
import { RotateCcw, Send, Trash2 } from "lucide-react";
import { IraChatMessage, IraChatStatus } from "@/hooks/use-ira-chat";
import { EmptyState } from "../ui/empty-state";
import { ErrorBanner } from "../ui/error-banner";
import { renderMessageBody } from "./formatters";

interface IraChatTabProps {
  messages: IraChatMessage[];
  status: IraChatStatus;
  thinking: boolean;
  isConnected: boolean;
  modelName?: string;
  onSendMessage: (prompt: string) => Promise<void>;
  onRetryMessage: (messageId: string) => void;
  onReload: () => void;
  onClearChat: () => void;
}

function ThreadSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading conversation" className="space-y-4 py-2">
      {[62, 78, 48, 70].map((w, i) => (
        <div key={i} className={`flex ${i % 2 === 0 ? "justify-end" : "justify-start"}`}>
          <div
            className="h-12 rounded-lg bg-[#141417] border border-white/[0.06] animate-pulse"
            style={{ width: `${w}%` }}
          />
        </div>
      ))}
    </div>
  );
}

const QUICK_COMMANDS = ["status", "morning brief", "list tasks", "hisaab"];

function cleanOwnerDisplayText(text: string): string {
  const trimmed = text.trim();
  const stripped = trimmed.replace(/^ira\s+/i, "").trim();
  return stripped || trimmed;
}

function stripInternalAssistantFooter(text: string): string {
  return text.replace(/\n*>\s*Message from[^\n]*/gi, "").trim();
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
  const lastMessageId = messages[messages.length - 1]?.id;

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [lastMessageId, thinking]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = input.trim();
    if (!cleaned || thinking) return;
    setInput("");
    await onSendMessage(cleaned);
  };

  return (
    <div className="flex flex-col min-h-[calc(100dvh-8.5rem)] lg:min-h-[calc(100dvh-6.25rem)] bg-[#09090B]">
      {/* Compact Conversation Header */}
      <div className="px-4 sm:px-6 py-3 border-b border-white/[0.08] bg-[#0B0B0E] flex items-center justify-between gap-3">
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
              className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[#0B0B0E] ${
                thinking ? "bg-[#E8925A]" : isConnected ? "bg-emerald-400" : "bg-amber-400"
              }`}
            />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-[#F5F4F0] truncate">
              Private Chat with Ira
            </div>
            <div className="font-mono text-[10px] text-[#8B8A84] truncate">
              {thinking
                ? "Ira is typing..."
                : `Persistent console · ${modelName || "claude-haiku-4.5"}`}
            </div>
          </div>
        </div>

        {messages.length > 0 ? (
          <button
            type="button"
            disabled={thinking}
            onClick={onClearChat}
            className="h-8 px-2.5 rounded-md border border-white/[0.1] bg-[#141417] hover:bg-rose-500/15 hover:border-rose-500/30 text-[#B4B2AC] hover:text-rose-200 text-xs font-mono inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 disabled:opacity-40 whitespace-nowrap"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Clear</span>
          </button>
        ) : null}
      </div>

      {/* Persistent Chat Thread */}
      <div className="flex-1 px-4 sm:px-6 pt-5 pb-10 space-y-4 max-w-4xl w-full mx-auto">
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
          messages.map((m) => {
            const isIra = Boolean(m.isAssistantReply);
            const timeLabel = new Date(m.timestamp).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            });

            if (!isIra) {
              return (
                <div key={m.id} className="flex flex-col items-end gap-1">
                  <div
                    className={`max-w-[85%] sm:max-w-[75%] rounded-lg rounded-tr-sm border px-3.5 py-2.5 space-y-1 ${
                      m.status === "failed"
                        ? "border-rose-500/40 bg-rose-500/[0.06]"
                        : "border-[#E8925A]/25 bg-[#191614]"
                    }`}
                  >
                    <p className="text-[13px] text-[#F5F4F0] leading-relaxed break-words whitespace-pre-wrap">
                      {cleanOwnerDisplayText(m.text)}
                    </p>
                    <div className="text-right font-mono text-[10px] tabular-nums text-[#8B8A84]">
                      {m.status === "pending" ? "sending · " : ""}
                      {timeLabel}
                    </div>
                  </div>
                  {m.status === "failed" ? (
                    <button
                      type="button"
                      onClick={() => onRetryMessage(m.id)}
                      disabled={thinking}
                      className="inline-flex items-center gap-1 font-mono text-[10px] text-rose-200 hover:text-white rounded px-1.5 py-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#E8925A] cursor-pointer disabled:opacity-40"
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      Not delivered · Retry
                    </button>
                  ) : null}
                </div>
              );
            }

            return (
              <div key={m.id} className="flex items-start gap-2.5">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/ira-companion.webp"
                  alt=""
                  aria-hidden="true"
                  className="h-7 w-7 rounded-md object-cover border border-white/10 shrink-0 mt-0.5"
                />
                <div className="max-w-[88%] sm:max-w-[80%] rounded-lg rounded-tl-sm border border-white/[0.08] bg-[#141417] px-3.5 py-2.5 space-y-1.5 min-w-0">
                  <div className="text-[13px] text-[#F5F4F0]">
                    {renderMessageBody(stripInternalAssistantFooter(m.text))}
                  </div>
                  <div className="flex items-center justify-between gap-3 font-mono text-[10px] tabular-nums text-[#8B8A84]">
                    <span>Ira</span>
                    <span>
                      {m.latencyMs ? `${m.latencyMs}ms · ` : ""}
                      {timeLabel}
                    </span>
                  </div>
                </div>
              </div>
            );
          })
        )}

        {thinking ? (
          <div className="flex items-start gap-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/ira-companion.webp"
              alt=""
              aria-hidden="true"
              className="h-7 w-7 rounded-md object-cover border border-white/10 shrink-0 mt-0.5"
            />
            <div className="rounded-lg rounded-tl-sm border border-white/[0.08] bg-[#141417] px-3.5 py-2.5 font-mono text-xs text-[#E8925A]">
              Thinking...
            </div>
          </div>
        ) : null}

        <div ref={endRef} className="h-4 scroll-mb-40 lg:scroll-mb-32" />
      </div>

      {/* Sticky Bottom Composer */}
      <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] lg:bottom-0 z-20 border-t border-white/[0.08] bg-[#0D0D10]/95 backdrop-blur-md px-4 sm:px-6 py-3">
        <div className="max-w-4xl mx-auto space-y-2">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0 py-0.5">
            <span className="font-mono text-[10px] text-[#8B8A84] shrink-0 mr-0.5">Quick:</span>
            {QUICK_COMMANDS.map((cmd) => (
              <button
                key={cmd}
                type="button"
                disabled={thinking}
                onClick={() => void onSendMessage(cmd)}
                className="font-mono text-[11px] sm:text-[10px] text-[#B4B2AC] hover:text-white bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.08] px-2.5 py-1 sm:px-2 sm:py-0.5 rounded transition-colors cursor-pointer disabled:opacity-40 shrink-0 whitespace-nowrap"
              >
                /{cmd}
              </button>
            ))}
          </div>

          <form
            onSubmit={handleSubmit}
            className="flex items-center gap-2 rounded-md bg-[#141417] border border-white/[0.12] focus-within:border-[#E8925A] focus-within:ring-1 focus-within:ring-[#E8925A]/25 px-3 py-1.5 transition-all"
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
              className="flex-1 min-w-0 bg-transparent text-base sm:text-sm text-[#F5F4F0] placeholder:text-[#8B8A84] py-1 focus:outline-none"
            />
            <button
              type="submit"
              disabled={thinking || !input.trim()}
              className="h-9 sm:h-8 rounded-md bg-[#F5F4F0] hover:bg-[#E8925A] text-[#09090B] font-semibold text-xs px-3.5 sm:px-3 flex items-center gap-1.5 disabled:opacity-35 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            >
              <Send className="h-3.5 w-3.5 sm:h-3 sm:w-3" aria-hidden="true" />
              <span>{thinking ? "..." : "Send"}</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
