"use client";

import React, { useState } from "react";
import { ArrowUpRight, Check, Clock, MessageCircle, Target } from "lucide-react";
import { EmptyState } from "../ui/empty-state";
import { DashboardState, NavSection } from "./dashboard-types";

interface OverviewTabProps {
  data: DashboardState | null;
  allChatsCount: number;
  firingId: string | null;
  onOpenChat: (chatId: string) => void;
  onNavigate: (section: NavSection) => void;
  onFireReminder: (id: string) => Promise<void>;
  onToggleTask: (id: string) => Promise<void>;
  onSettleExpense: (id: string) => Promise<void>;
}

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
  firingId,
  onOpenChat,
  onNavigate,
  onFireReminder,
  onToggleTask,
  onSettleExpense,
}: OverviewTabProps) {
  const [streamLimit, setStreamLimit] = useState(14);

  const liveFeed = (data?.liveFeed || []).filter((item) => item.chatId !== "web_console@local");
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
      {/* Left: Pure Real-Time WhatsApp Live Stream */}
      <div className="xl:col-span-8 flex flex-col min-w-0 xl:border-r border-white/[0.08]">
        <div className="px-4 sm:px-6 h-11 border-b border-white/[0.08] flex items-center justify-between gap-3 bg-[#0B0B0E]">
          <div className="inline-flex items-center gap-2 text-xs font-medium tabular-nums text-[#F5F4F0]">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            <span>Live WhatsApp Stream ({liveFeed.length})</span>
          </div>

          <button
            type="button"
            onClick={() => onNavigate("ira")}
            className="h-7 px-2.5 rounded-md border border-[#E8925A]/30 bg-[#E8925A]/10 hover:bg-[#E8925A]/20 text-[#E8925A] text-[11px] font-mono inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
          >
            <MessageCircle className="h-3 w-3" aria-hidden="true" />
            <span>Ask Ira</span>
          </button>
        </div>

        <div className="divide-y divide-white/[0.06]">
          {liveFeed.length === 0 ? (
            <EmptyState
              title="Listening continuously across WhatsApp"
              description="Incoming group and DM messages stream here in real time."
            />
          ) : (
            liveFeed.slice(0, streamLimit).map((item) => (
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
          )}
        </div>

        {liveFeed.length > streamLimit ? (
          <div className="px-4 sm:px-6 py-3 border-t border-white/[0.08]">
            <button
              type="button"
              onClick={() => setStreamLimit((n) => n + 20)}
              className="w-full h-9 rounded-md border border-white/[0.08] bg-[#141417] hover:border-[#E8925A]/50 text-xs font-mono tabular-nums text-[#B4B2AC] cursor-pointer"
            >
              Show more ({liveFeed.length - streamLimit} remaining)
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
