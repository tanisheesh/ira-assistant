"use client";

import React, { memo } from "react";
import { RotateCcw } from "lucide-react";
import { IraChatMessage } from "@/hooks/use-ira-chat";
import { renderMessageBody } from "./formatters";

function cleanOwnerDisplayText(text: string): string {
  const trimmed = text.trim();
  const stripped = trimmed.replace(/^ira\s+/i, "").trim();
  return stripped || trimmed;
}

function stripInternalAssistantFooter(text: string): string {
  return text.replace(/\n*>\s*Message from[^\n]*/gi, "").trim();
}

function timeLabelOf(timestamp: string): string {
  return new Date(timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function IraAvatar() {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/ira-companion.webp"
      alt=""
      aria-hidden="true"
      className="h-7 w-7 rounded-md object-cover border border-white/10 shrink-0 mt-0.5"
    />
  );
}

export function ThreadSkeleton() {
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

const OwnerBubble = memo(function OwnerBubble({
  message,
  retryDisabled,
  onRetry,
}: {
  message: IraChatMessage;
  retryDisabled: boolean;
  onRetry: (messageId: string) => void;
}) {
  const failed = message.status === "failed";
  return (
    <div className="flex flex-col items-end gap-1">
      <div
        className={`max-w-[85%] sm:max-w-[75%] rounded-lg rounded-tr-sm border px-3.5 py-2.5 space-y-1 ${
          failed ? "border-rose-500/40 bg-rose-500/[0.06]" : "border-[#E8925A]/25 bg-[#191614]"
        }`}
      >
        <p className="text-[13px] text-[#F5F4F0] leading-relaxed break-words whitespace-pre-wrap">
          {cleanOwnerDisplayText(message.text)}
        </p>
        <div className="text-right font-mono text-[10px] tabular-nums text-[#8B8A84]">
          {message.status === "pending" ? "sending · " : ""}
          {timeLabelOf(message.timestamp)}
        </div>
      </div>
      {failed ? (
        <button
          type="button"
          onClick={() => onRetry(message.id)}
          disabled={retryDisabled}
          className="inline-flex items-center gap-1 font-mono text-[10px] text-rose-200 hover:text-white rounded px-1.5 py-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#E8925A] cursor-pointer disabled:opacity-40"
        >
          <RotateCcw className="h-3 w-3" aria-hidden="true" />
          Not delivered · Retry
        </button>
      ) : null}
    </div>
  );
});

const IraBubble = memo(function IraBubble({ message }: { message: IraChatMessage }) {
  return (
    <div className="flex items-start gap-2.5">
      <IraAvatar />
      <div className="max-w-[88%] sm:max-w-[80%] rounded-lg rounded-tl-sm border border-white/[0.08] bg-[#141417] px-3.5 py-2.5 space-y-1.5 min-w-0">
        <div className="text-[13px] text-[#F5F4F0]">
          {renderMessageBody(stripInternalAssistantFooter(message.text))}
        </div>
        <div className="flex items-center justify-between gap-3 font-mono text-[10px] tabular-nums text-[#8B8A84]">
          <span>Ira</span>
          <span>
            {message.latencyMs ? `${message.latencyMs}ms · ` : ""}
            {timeLabelOf(message.timestamp)}
          </span>
        </div>
      </div>
    </div>
  );
});

/** One thread entry; memoized so a poll that changes nothing re-renders nothing. */
export function ChatBubble({
  message,
  thinking,
  onRetry,
}: {
  message: IraChatMessage;
  thinking: boolean;
  onRetry: (messageId: string) => void;
}) {
  if (message.isAssistantReply) return <IraBubble message={message} />;
  return (
    <OwnerBubble
      message={message}
      retryDisabled={message.status === "failed" && thinking}
      onRetry={onRetry}
    />
  );
}

export function ThinkingBubble() {
  return (
    <div className="flex items-start gap-2.5" role="status" aria-label="Ira is typing">
      <IraAvatar />
      <div className="rounded-lg rounded-tl-sm border border-white/[0.08] bg-[#141417] px-3.5 py-3 flex items-center gap-1">
        {[0, 150, 300].map((delay) => (
          <span
            key={delay}
            aria-hidden="true"
            className="h-1.5 w-1.5 rounded-full bg-[#E8925A] animate-pulse"
            style={{ animationDelay: `${delay}ms` }}
          />
        ))}
      </div>
    </div>
  );
}
