"use client";

import React, { useState } from "react";
import { Send } from "lucide-react";
import { WebReply } from "@/hooks/use-dashboard";
import { EmptyState } from "../ui/empty-state";
import { DashboardState } from "./dashboard-types";
import { getTimeGreeting, renderMessageBody } from "./formatters";
import { Ira3DModel } from "./ira-3d-model";

interface OverviewTabProps {
  data: DashboardState | null;
  isPaused: boolean;
  isConnected: boolean;
  iraMood: "online" | "thinking" | "paused" | "qr_ready" | "offline";
  allChatsCount: number;
  pendingRemindersCount: number;
  thinking: boolean;
  webReplies: WebReply[];
  onAskIra: (prompt: string) => Promise<void>;
}

export function OverviewTab({
  data,
  isPaused,
  isConnected,
  iraMood,
  allChatsCount,
  pendingRemindersCount,
  thinking,
  webReplies,
  onAskIra,
}: OverviewTabProps) {
  const [promptInput, setPromptInput] = useState("");
  const [feedMode, setFeedMode] = useState<"reader" | "commands">("reader");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promptInput.trim() || thinking) return;
    const text = promptInput.trim();
    setPromptInput("");
    await onAskIra(text);
  };

  const headline = isPaused
    ? "Ira is currently paused."
    : isConnected
      ? "Ira is continuously reading & ready on WhatsApp."
      : "Ira is standing by.";

  const metrics: Array<[string, string]> = [
    ["Messages Read", (data?.workerStatus?.totalMessagesRead ?? 0).toLocaleString()],
    ["Synced Chats", String(allChatsCount)],
    ["Memories", String(data?.memories?.length || 0)],
    ["Pending Reminders", String(pendingRemindersCount)],
  ];

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-white/[0.08] lg:border-0 bg-[#141416] lg:bg-transparent p-4 lg:p-0 space-y-5">
        <div className="flex items-center gap-4">
          <div className="lg:hidden shrink-0">
            <Ira3DModel variant="compact" status={iraMood} hideCaption />
          </div>
          <div className="min-w-0 space-y-1">
            <p className="font-mono text-[11px] uppercase tracking-widest text-[#E8925A]">
              {getTimeGreeting()}, {data?.config?.ownerName || "Tanish"}
            </p>
            <h1 className="text-xl lg:text-3xl font-bold tracking-tight text-white">{headline}</h1>
            <p className="lg:hidden font-mono text-[11px] tabular-nums text-zinc-400">
              {data?.memories?.length || 0} memories · {pendingRemindersCount} reminders
            </p>
          </div>
        </div>

        <div className="hidden lg:grid grid-cols-4 gap-3">
          {metrics.map(([label, val]) => (
            <div
              key={label}
              className="rounded-xl border border-white/[0.07] bg-[#141416] px-4 py-3.5"
            >
              <div className="font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                {label}
              </div>
              <div className="text-2xl font-bold tracking-tight tabular-nums text-white mt-1">
                {val}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-3">
        <form
          onSubmit={handleSubmit}
          className="flex items-center gap-2 rounded-xl bg-[#141416] border border-white/[0.09] focus-within:border-[#E8925A]/70 p-1.5 pl-4 transition"
        >
          <label htmlFor="ask-ira-input" className="sr-only">
            Ask Ira privately
          </label>
          <input
            id="ask-ira-input"
            type="text"
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            placeholder="Ask Ira privately (e.g. list reminders, show tasks, what did we plan...)"
            className="flex-1 min-w-0 bg-transparent text-sm text-white placeholder-zinc-400 focus:outline-none py-2"
          />
          <button
            type="submit"
            disabled={thinking || !promptInput.trim()}
            className="rounded-lg bg-white hover:bg-[#E8925A] text-[#0B0B0D] font-semibold text-xs px-4 py-2 flex items-center gap-1.5 disabled:opacity-35 transition cursor-pointer shrink-0"
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{thinking ? "..." : "Ask"}</span>
          </button>
        </form>

        {webReplies.length > 0 ? (
          <div className="space-y-2.5">
            {webReplies.slice(0, 3).map((w) => (
              <div
                key={w.id}
                className="rounded-xl bg-[#141416] border border-white/[0.07] p-4 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2 text-xs text-zinc-400">
                  <span className="truncate">You: {w.prompt}</span>
                  <span className="font-mono text-[10px] tabular-nums shrink-0">
                    {w.latencyMs ? `${w.latencyMs}ms · ` : ""}
                    {w.time}
                  </span>
                </div>
                <div className="text-sm text-zinc-100">{renderMessageBody(w.reply)}</div>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      <section aria-label="Activity stream" className="space-y-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setFeedMode("reader")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium tabular-nums transition cursor-pointer flex items-center gap-2 ${
              feedMode === "reader"
                ? "bg-white text-[#0B0B0D]"
                : "bg-[#141416] text-zinc-300 hover:text-white border border-white/[0.07]"
            }`}
          >
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            Live Stream ({data?.liveFeed?.length || 0})
          </button>
          <button
            type="button"
            onClick={() => setFeedMode("commands")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium tabular-nums transition cursor-pointer ${
              feedMode === "commands"
                ? "bg-white text-[#0B0B0D]"
                : "bg-[#141416] text-zinc-300 hover:text-white border border-white/[0.07]"
            }`}
          >
            Ira Replies ({data?.logs?.length || 0})
          </button>
        </div>

        {feedMode === "reader" ? (
          !data?.liveFeed || data.liveFeed.length === 0 ? (
            <EmptyState
              title="Listening across WhatsApp"
              description="New group and DM messages appear here automatically as Ira reads them."
            />
          ) : (
            <div className="rounded-xl border border-white/[0.07] bg-[#141416] divide-y divide-white/[0.06]">
              {data.liveFeed.slice(0, 25).map((item) => (
                <div key={item.id} className="px-4 py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0 text-xs">
                      <span
                        className={`font-semibold shrink-0 ${
                          item.fromMe ? "text-[#E8925A]" : "text-emerald-400"
                        }`}
                      >
                        {item.fromMe ? "You" : item.senderName}
                      </span>
                      <span className="text-zinc-400 shrink-0">in</span>
                      <span className="font-medium text-zinc-200 truncate">{item.chatName}</span>
                    </div>
                    <span className="font-mono text-[10px] tabular-nums text-zinc-400 shrink-0">
                      {new Date(item.timestamp).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                  <p className="text-[13px] text-zinc-300 leading-relaxed break-words">
                    {item.text}
                  </p>
                </div>
              ))}
            </div>
          )
        ) : !data?.logs || data.logs.length === 0 ? (
          <EmptyState
            title="No Ira commands triggered yet"
            description="Invoke Ira inside any WhatsApp group or DM with"
            codeHint="ira remind @name at 2pm..."
          />
        ) : (
          <div className="rounded-xl border border-white/[0.07] bg-[#141416] divide-y divide-white/[0.06]">
            {data.logs.slice(0, 20).map((log) => (
              <div key={log.id} className="p-4 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-mono text-[10px] uppercase tracking-wider text-[#E8925A]">
                      {log.type.replace("_", " ")}
                    </span>
                    <span className="text-zinc-500">·</span>
                    <span className="font-medium text-white">{log.chatName || log.chatId}</span>
                  </div>
                  <span className="font-mono text-[10px] tabular-nums text-zinc-400">
                    {log.modelUsed ? `${log.modelUsed} · ` : ""}
                    {log.latencyMs ? `${log.latencyMs}ms · ` : ""}
                    {new Date(log.timestamp).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
                {log.input ? (
                  <p className="text-xs text-zinc-400">&ldquo;{log.input}&rdquo;</p>
                ) : null}
                <div className="text-[13px] text-zinc-200 pl-3 border-l border-white/10">
                  {renderMessageBody(log.output)}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
