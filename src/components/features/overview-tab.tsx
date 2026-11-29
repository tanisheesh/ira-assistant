"use client";

import React, { useEffect, useState } from "react";
import { ArrowUpRight, Check, Clock, Send, Target, X } from "lucide-react";
import { WebReply } from "@/hooks/use-dashboard";
import { EmptyState } from "../ui/empty-state";
import { DashboardState, NavSection } from "./dashboard-types";
import { renderMessageBody } from "./formatters";

interface OverviewTabProps {
  data: DashboardState | null;
  allChatsCount: number;
  thinking: boolean;
  webReplies: WebReply[];
  firingId: string | null;
  onAskIra: (prompt: string) => Promise<void>;
  onDismissReply: (id: string) => void;
  onClearReplies: () => void;
  onOpenChat: (chatId: string) => void;
  onNavigate: (section: NavSection) => void;
  onFireReminder: (id: string) => Promise<void>;
  onToggleTask: (id: string) => Promise<void>;
  onSettleExpense: (id: string) => Promise<void>;
}

const QUICK_COMMANDS = ["status", "morning brief", "list tasks", "hisaab"];

function getInitials(name: string): string {
  const parts = name
    .replace(/[^a-zA-Z0-9\s]/g, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "•";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export function OverviewTab({
  data,
  allChatsCount,
  thinking,
  webReplies,
  firingId,
  onAskIra,
  onDismissReply,
  onClearReplies,
  onOpenChat,
  onNavigate,
  onFireReminder,
  onToggleTask,
  onSettleExpense,
}: OverviewTabProps) {
  const [promptInput, setPromptInput] = useState("");
  const [feedMode, setFeedMode] = useState<"reader" | "commands">("reader");
  const [streamLimit, setStreamLimit] = useState(12);
  const [logsLimit, setLogsLimit] = useState(12);

  useEffect(() => {
    if (webReplies.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClearReplies();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [webReplies.length, onClearReplies]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promptInput.trim() || thinking) return;
    const text = promptInput.trim();
    setPromptInput("");
    await onAskIra(text);
  };

  const pendingReminders = (data?.reminders || []).filter((r) => r.status === "pending");
  const openTasks = (data?.tasks || []).filter((t) => t.status === "pending");
  const openExpenses = (data?.expenses || []).filter((e) => e.status === "open");

  const paidUsed = data?.paidAiUsage?.used ?? 0;
  const paidLimit = data?.paidAiUsage?.limit ?? 45;
  const paidPct = Math.min(100, paidLimit > 0 ? Math.round((paidUsed / paidLimit) * 100) : 0);

  const daySent = data?.antiBan?.sentToday ?? 0;
  const dayMax = data?.antiBan?.maxPerDay ?? 150;
  const dayPct = Math.min(100, dayMax > 0 ? Math.round((daySent / dayMax) * 100) : 0);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12">
      {/* Center Primary Command + Stream Column */}
      <div className="xl:col-span-8 flex flex-col min-w-0 xl:border-r border-white/[0.08]">
        {/* Integrated Command Bar (Single Clean Focus Border — Zero Double Ring!) */}
        <div className="p-4 sm:px-6 border-b border-white/[0.08] bg-[#0B0B0E] space-y-2.5">
          <form
            onSubmit={handleSubmit}
            className="flex items-center gap-2 rounded-md bg-[#141417] border border-white/[0.1] focus-within:border-[#E8925A] focus-within:ring-1 focus-within:ring-[#E8925A]/25 px-3 py-1.5 transition-all"
          >
            <label htmlFor="ask-ira-input" className="sr-only">
              Ask Ira privately
            </label>
            <input
              id="ask-ira-input"
              data-no-focus-ring="true"
              type="text"
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              placeholder="Ask Ira anything..."
              className="flex-1 min-w-0 bg-transparent text-base sm:text-sm text-[#F5F4F0] placeholder:text-[#8B8A84] py-1 focus:outline-none"
            />
            <button
              type="submit"
              disabled={thinking || !promptInput.trim()}
              className="h-9 sm:h-8 rounded-md bg-[#F5F4F0] hover:bg-[#E8925A] text-[#09090B] font-semibold text-xs px-3.5 sm:px-3 flex items-center gap-1.5 disabled:opacity-35 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            >
              <Send className="h-3 w-3" aria-hidden="true" />
              <span>{thinking ? "..." : "Run"}</span>
            </button>
          </form>

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0 sm:flex-wrap py-0.5 min-w-0">
              <span className="font-mono text-[10px] text-[#8B8A84] mr-0.5 shrink-0">Quick:</span>
              {QUICK_COMMANDS.map((cmd) => (
                <button
                  key={cmd}
                  type="button"
                  disabled={thinking}
                  onClick={() => void onAskIra(cmd)}
                  className="font-mono text-[11px] sm:text-[10px] text-[#B4B2AC] hover:text-white bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.07] px-2.5 py-1 sm:px-2 sm:py-0.5 rounded transition-colors cursor-pointer disabled:opacity-40 shrink-0 whitespace-nowrap"
                >
                  /{cmd}
                </button>
              ))}
            </div>

            {webReplies.length > 0 ? (
              <button
                type="button"
                onClick={onClearReplies}
                className="font-mono text-[10px] text-[#8B8A84] hover:text-[#F5F4F0] cursor-pointer shrink-0 whitespace-nowrap"
              >
                Clear output
              </button>
            ) : null}
          </div>

          {webReplies.length > 0 ? (
            <div className="pt-1 space-y-2">
              {webReplies.slice(0, 2).map((w) => (
                <div
                  key={w.id}
                  className="rounded-md bg-[#141417] border border-white/[0.08] p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[#8B8A84]">
                    <span className="truncate text-[#B4B2AC]">→ {w.prompt}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="tabular-nums">
                        {w.latencyMs ? `${w.latencyMs}ms · ` : ""}
                        {w.time}
                      </span>
                      <button
                        type="button"
                        aria-label="Close response"
                        title="Close"
                        onClick={() => onDismissReply(w.id)}
                        className="p-0.5 rounded text-[#8B8A84] hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  <div className="text-[13px] text-[#F5F4F0]">{renderMessageBody(w.reply)}</div>
                </div>
              ))}
            </div>
          ) : null}
        </div>

        {/* Hairline Stream Tabs */}
        <div className="px-4 sm:px-6 h-10 border-b border-white/[0.08] flex items-center gap-5 bg-[#09090B]">
          <button
            type="button"
            onClick={() => setFeedMode("reader")}
            className={`h-full inline-flex items-center gap-2 text-xs font-medium tabular-nums border-b-2 transition-colors cursor-pointer ${
              feedMode === "reader"
                ? "border-[#E8925A] text-[#F5F4F0]"
                : "border-transparent text-[#8B8A84] hover:text-[#F5F4F0]"
            }`}
          >
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            Live Stream ({data?.liveFeed?.length || 0})
          </button>
          <button
            type="button"
            onClick={() => setFeedMode("commands")}
            className={`h-full inline-flex items-center gap-2 text-xs font-medium tabular-nums border-b-2 transition-colors cursor-pointer ${
              feedMode === "commands"
                ? "border-[#E8925A] text-[#F5F4F0]"
                : "border-transparent text-[#8B8A84] hover:text-[#F5F4F0]"
            }`}
          >
            Ira Replies ({data?.logs?.length || 0})
          </button>
        </div>

        {/* Dense Edge-to-Edge Stream Rows */}
        <div className="divide-y divide-white/[0.06]">
          {feedMode === "reader" ? (
            !data?.liveFeed || data.liveFeed.length === 0 ? (
              <EmptyState
                title="Listening continuously across WhatsApp"
                description="Incoming group and DM messages stream here in real time."
              />
            ) : (
              data.liveFeed.slice(0, streamLimit).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onOpenChat(item.chatId)}
                  className="w-full text-left px-4 sm:px-6 py-3 hover:bg-white/[0.025] transition-colors flex items-start gap-3 cursor-pointer"
                >
                  <div
                    aria-hidden="true"
                    className={`mt-0.5 h-7 w-7 rounded-md text-[10px] font-mono font-medium flex items-center justify-center shrink-0 border ${
                      item.fromMe
                        ? "bg-[#E8925A]/12 border-[#E8925A]/25 text-[#E8925A]"
                        : "bg-white/[0.04] border-white/[0.08] text-[#B4B2AC]"
                    }`}
                  >
                    {getInitials(item.fromMe ? "You" : item.senderName)}
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0 text-xs">
                        <span
                          className={`font-medium truncate max-w-[52%] ${
                            item.fromMe ? "text-[#E8925A]" : "text-[#F5F4F0]"
                          }`}
                        >
                          {item.fromMe ? "You" : item.senderName}
                        </span>
                        {item.fromMe || item.isGroup || item.senderName !== item.chatName ? (
                          <>
                            <span className="text-[#8B8A84] shrink-0">in</span>
                            <span className="text-[#B4B2AC] truncate">{item.chatName}</span>
                          </>
                        ) : (
                          <span className="font-mono text-[10px] text-[#8B8A84] shrink-0">DM</span>
                        )}
                      </div>
                      <span className="font-mono text-[10px] tabular-nums text-[#8B8A84] shrink-0">
                        {new Date(item.timestamp).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                    <p className="text-[13px] text-[#B4B2AC] leading-relaxed break-words line-clamp-2">
                      {item.text}
                    </p>
                  </div>
                </button>
              ))
            )
          ) : !data?.logs || data.logs.length === 0 ? (
            <EmptyState
              title="No Ira commands logged yet"
              description="Trigger Ira in any WhatsApp group or DM with"
              codeHint="ira remind @name at 2pm..."
            />
          ) : (
            data.logs.slice(0, logsLimit).map((log) => (
              <div key={log.id} className="px-4 sm:px-6 py-3.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 text-xs min-w-0 max-w-full">
                    <span className="font-mono text-[10px] uppercase tracking-wider text-[#E8925A] shrink-0">
                      {log.type.replace("_", " ")}
                    </span>
                    <span className="text-white/20 shrink-0">·</span>
                    <button
                      type="button"
                      onClick={() => onOpenChat(log.chatId)}
                      className="font-medium text-[#F5F4F0] hover:text-[#E8925A] transition-colors cursor-pointer truncate min-w-0"
                    >
                      {log.chatName || log.chatId}
                    </button>
                  </div>
                  <span className="font-mono text-[10px] tabular-nums text-[#8B8A84] break-all">
                    {log.modelUsed ? `${log.modelUsed} · ` : ""}
                    {log.latencyMs ? `${log.latencyMs}ms · ` : ""}
                    {new Date(log.timestamp).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
                {log.input ? (
                  <p className="text-xs text-[#8B8A84] break-words">&ldquo;{log.input}&rdquo;</p>
                ) : null}
                <div className="text-[13px] text-[#F5F4F0] pl-3 border-l border-white/[0.12]">
                  {renderMessageBody(log.output)}
                </div>
              </div>
            ))
          )}
        </div>

        {feedMode === "reader" && (data?.liveFeed?.length || 0) > streamLimit ? (
          <div className="px-4 sm:px-6 py-3 border-t border-white/[0.08]">
            <button
              type="button"
              onClick={() => setStreamLimit((n) => n + 20)}
              className="w-full h-9 rounded-md border border-white/[0.08] bg-[#141417] hover:border-[#E8925A]/50 text-xs font-mono tabular-nums text-[#B4B2AC] cursor-pointer"
            >
              Show more ({(data?.liveFeed?.length || 0) - streamLimit} remaining)
            </button>
          </div>
        ) : null}

        {feedMode === "commands" && (data?.logs?.length || 0) > logsLimit ? (
          <div className="px-4 sm:px-6 py-3 border-t border-white/[0.08]">
            <button
              type="button"
              onClick={() => setLogsLimit((n) => n + 20)}
              className="w-full h-9 rounded-md border border-white/[0.08] bg-[#141417] hover:border-[#E8925A]/50 text-xs font-mono tabular-nums text-[#B4B2AC] cursor-pointer"
            >
              Show more ({(data?.logs?.length || 0) - logsLimit} remaining)
            </button>
          </div>
        ) : null}
      </div>

      {/* Right Live Telemetry & Action Rail */}
      <aside
        aria-label="Live telemetry and upcoming actions"
        className="xl:col-span-4 bg-[#0B0B0E] border-t xl:border-t-0 border-white/[0.08] divide-y divide-white/[0.08]"
      >
        {/* System Pulse */}
        <section className="p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2 className="font-mono text-[11px] uppercase tracking-wider text-[#8B8A84] shrink-0">
              System Pulse
            </h2>
            <span className="font-mono text-[10px] text-[#E8925A] truncate max-w-full">
              {data?.config?.groqModel || "claude-haiku-4.5"}
            </span>
          </div>

          <div className="grid grid-cols-3 border border-white/[0.08] rounded-md divide-x divide-white/[0.08] bg-[#111114]">
            {[
              ["Messages", (data?.workerStatus?.totalMessagesRead ?? 0).toLocaleString()],
              ["Chats", String(allChatsCount)],
              ["Memories", String(data?.memories?.length || 0)],
            ].map(([label, val]) => (
              <div key={label} className="px-2.5 sm:px-3 py-2.5 min-w-0">
                <div className="font-mono text-[10px] text-[#8B8A84] truncate">{label}</div>
                <div className="text-sm font-semibold tabular-nums text-[#F5F4F0] mt-0.5 truncate">
                  {val}
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
              <span className="text-[#B4B2AC]">Paid AI Today</span>
              <span className="text-[#F5F4F0]">
                {paidUsed} / {paidLimit}
              </span>
            </div>
            <div className="h-1 w-full rounded-full bg-white/[0.08] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#E8925A] transition-all"
                style={{ width: `${paidPct}%` }}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
              <span className="text-[#B4B2AC]">Anti-Ban Daily</span>
              <span className="text-emerald-400">
                {daySent} / {dayMax} · {data?.antiBan?.sentLastMinute ?? 0}/
                {data?.antiBan?.maxPerMinute ?? 5}m
              </span>
            </div>
            <div className="h-1 w-full rounded-full bg-white/[0.08] overflow-hidden">
              <div
                className="h-full rounded-full bg-emerald-400 transition-all"
                style={{ width: `${dayPct}%` }}
              />
            </div>
          </div>
        </section>

        {/* Up Next Reminders */}
        <section className="p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-mono text-[11px] uppercase tracking-wider tabular-nums text-[#8B8A84]">
              Up Next ({pendingReminders.length})
            </h2>
            <button
              type="button"
              onClick={() => onNavigate("reminders")}
              className="font-mono text-[11px] sm:text-[10px] text-[#B4B2AC] hover:text-[#E8925A] inline-flex items-center gap-0.5 py-1 cursor-pointer"
            >
              All <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>

          {pendingReminders.length === 0 ? (
            <p className="text-xs text-[#8B8A84]">No pending reminders scheduled.</p>
          ) : (
            <div className="space-y-2.5">
              {pendingReminders.slice(0, 3).map((r) => (
                <div
                  key={r.id}
                  className="rounded-md border border-white/[0.07] bg-[#141417] p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 font-mono text-[10px] tabular-nums">
                    <span className="text-[#E8925A] inline-flex items-center gap-1 min-w-0 truncate">
                      <Clock className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                      {new Date(r.triggerAt).toLocaleString("en-IN", {
                        hour: "2-digit",
                        minute: "2-digit",
                        day: "numeric",
                        month: "short",
                      })}
                    </span>
                    <button
                      type="button"
                      disabled={firingId === r.id}
                      onClick={() => void onFireReminder(r.id)}
                      className="text-[#F5F4F0] hover:text-[#E8925A] font-medium px-2 py-1 rounded bg-white/[0.05] hover:bg-white/[0.1] cursor-pointer shrink-0"
                    >
                      {firingId === r.id ? "..." : "Send"}
                    </button>
                  </div>
                  <p className="text-xs font-medium text-[#F5F4F0] leading-snug break-words">
                    {r.taskDescription}
                  </p>
                  {r.watchForReplyFromJid ? (
                    <span className="inline-flex items-center gap-1 font-mono text-[10px] text-sky-300">
                      <Target className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                      Auto-cancels on {r.watchForReplyFromName || "reply"}
                    </span>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Open Tasks & Splits */}
        <section className="p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-mono text-[11px] uppercase tracking-wider tabular-nums text-[#8B8A84]">
              Tasks &amp; Splits ({openTasks.length + openExpenses.length})
            </h2>
            <button
              type="button"
              onClick={() => onNavigate("reminders")}
              className="font-mono text-[11px] sm:text-[10px] text-[#B4B2AC] hover:text-[#E8925A] inline-flex items-center gap-0.5 py-1 cursor-pointer"
            >
              Manage <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>

          {openTasks.length === 0 && openExpenses.length === 0 ? (
            <p className="text-xs text-[#8B8A84]">All tasks and expense splits are clear.</p>
          ) : (
            <div className="space-y-2">
              {openTasks.slice(0, 3).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => void onToggleTask(t.id)}
                  className="w-full text-left flex items-start gap-2.5 py-1 hover:text-white transition-colors cursor-pointer"
                >
                  <span className="mt-0.5 h-3.5 w-3.5 rounded border border-white/25 flex items-center justify-center shrink-0">
                    {t.status === "done" ? <Check className="h-2.5 w-2.5" /> : null}
                  </span>
                  <span className="text-xs text-[#F5F4F0] leading-snug truncate">{t.title}</span>
                </button>
              ))}

              {openExpenses.slice(0, 3).map((e) => (
                <div
                  key={e.id}
                  className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/[0.06]"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium tabular-nums text-[#F5F4F0] truncate">
                      ₹{e.amount.toLocaleString("en-IN")} · {e.personName}
                    </div>
                    <div className="text-[11px] text-[#8B8A84] truncate">{e.description}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onSettleExpense(e.id)}
                    className="font-mono text-[10px] text-emerald-300 hover:text-emerald-200 border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 rounded cursor-pointer shrink-0"
                  >
                    Settle
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </aside>
    </div>
  );
}
