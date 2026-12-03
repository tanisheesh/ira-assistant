"use client";

import React, { useState } from "react";
import { ArrowUpRight, Check, Clock, MessageCircle, Target } from "lucide-react";
import { EmptyState } from "../ui/empty-state";
import { DashboardState, NavSection } from "@/lib/dashboard-state";
import { SystemPulse } from "./system-pulse";
import { ExpenseRow } from "./expense-row";
import { WEB_CONSOLE_CHAT_ID } from "@/lib/web-console";

interface OverviewTabProps {
  data: DashboardState;
  allChatsCount: number;
  firingId: string | null;
  onOpenChat: (chatId: string) => void;
  onNavigate: (section: NavSection) => void;
  onFireReminder: (id: string) => Promise<unknown>;
  onToggleTask: (id: string) => Promise<unknown>;
  onSettleExpense: (id: string) => Promise<unknown>;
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

  const liveFeed = data.liveFeed.filter((item) => item.chatId !== WEB_CONSOLE_CHAT_ID);
  const pendingReminders = data.reminders.filter((r) => r.status === "pending");
  const openTasks = data.tasks.filter((t) => t.status === "pending");
  const openExpenses = data.expenses.filter((e) => e.status === "open");
  const isLive = data.workerStatus.state === "connected";

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12">
      {/* Left: Pure Real-Time WhatsApp Live Stream */}
      <div className="xl:col-span-8 flex flex-col min-w-0 xl:border-r border-white/[0.08]">
        <div className="px-4 sm:px-6 h-11 border-b border-white/[0.08] flex items-center justify-between gap-3 bg-panel">
          <div className="inline-flex items-center gap-2 text-xs font-medium tabular-nums text-ink">
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 rounded-full ${isLive ? "bg-emerald-400" : "bg-zinc-500"}`}
            />
            <span>
              {isLive ? "Live" : "Paused"} WhatsApp Stream ({liveFeed.length})
            </span>
          </div>

          <button
            type="button"
            onClick={() => onNavigate("ira")}
            className="h-7 px-2.5 rounded-md border border-accent/30 bg-accent/10 hover:bg-accent/20 text-accent text-[11px] font-mono inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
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
                      ? "bg-accent/12 border-accent/25 text-accent"
                      : "bg-white/[0.04] border-white/[0.08] text-ink-secondary"
                  }`}
                >
                  {getInitials(item.fromMe ? "You" : item.senderName)}
                </div>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0 text-xs">
                      <span
                        className={`font-medium truncate max-w-[52%] ${
                          item.fromMe ? "text-accent" : "text-ink"
                        }`}
                      >
                        {item.fromMe ? "You" : item.senderName}
                      </span>
                      {item.fromMe || item.isGroup || item.senderName !== item.chatName ? (
                        <>
                          <span className="text-ink-muted shrink-0">in</span>
                          <span className="text-ink-secondary truncate">{item.chatName}</span>
                        </>
                      ) : (
                        <span className="font-mono text-[10px] text-ink-muted shrink-0">DM</span>
                      )}
                    </div>
                    <span className="font-mono text-[10px] tabular-nums text-ink-muted shrink-0">
                      {new Date(item.timestamp).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                  <p className="text-[13px] text-ink-secondary leading-relaxed break-words line-clamp-2">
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
              className="w-full h-9 rounded-md border border-white/[0.08] bg-surface hover:border-accent/50 text-xs font-mono tabular-nums text-ink-secondary cursor-pointer"
            >
              Show more ({liveFeed.length - streamLimit} remaining)
            </button>
          </div>
        ) : null}
      </div>

      {/* Right Live Telemetry & Action Rail */}
      <aside
        aria-label="Live telemetry and upcoming actions"
        className="xl:col-span-4 bg-panel border-t xl:border-t-0 border-white/[0.08] divide-y divide-white/[0.08]"
      >
        <SystemPulse data={data} allChatsCount={allChatsCount} />

        {/* Up Next Reminders */}
        <section className="p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-mono text-[11px] uppercase tracking-wider tabular-nums text-ink-muted">
              Up Next ({pendingReminders.length})
            </h2>
            <button
              type="button"
              onClick={() => onNavigate("reminders")}
              className="font-mono text-[11px] sm:text-[10px] text-ink-secondary hover:text-accent inline-flex items-center gap-0.5 py-1 cursor-pointer"
            >
              All <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>

          {pendingReminders.length === 0 ? (
            <p className="text-xs text-ink-muted">No pending reminders scheduled.</p>
          ) : (
            <div className="space-y-2.5">
              {pendingReminders.slice(0, 3).map((r) => (
                <div
                  key={r.id}
                  className="rounded-md border border-white/[0.07] bg-surface p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 font-mono text-[10px] tabular-nums">
                    <span className="text-accent inline-flex items-center gap-1 min-w-0 truncate">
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
                      className="text-ink hover:text-accent font-medium px-2 py-1 rounded bg-white/[0.05] hover:bg-white/[0.1] cursor-pointer shrink-0"
                    >
                      {firingId === r.id ? "..." : "Send"}
                    </button>
                  </div>
                  <p className="text-xs font-medium text-ink leading-snug break-words">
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
            <h2 className="font-mono text-[11px] uppercase tracking-wider tabular-nums text-ink-muted">
              Tasks &amp; Splits ({openTasks.length + openExpenses.length})
            </h2>
            <button
              type="button"
              onClick={() => onNavigate("reminders")}
              className="font-mono text-[11px] sm:text-[10px] text-ink-secondary hover:text-accent inline-flex items-center gap-0.5 py-1 cursor-pointer"
            >
              Manage <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>

          {openTasks.length === 0 && openExpenses.length === 0 ? (
            <p className="text-xs text-ink-muted">All tasks and expense splits are clear.</p>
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
                  <span className="text-xs text-ink leading-snug truncate">{t.title}</span>
                </button>
              ))}

              {openExpenses.slice(0, 3).map((e) => (
                <ExpenseRow key={e.id} expense={e} onSettle={onSettleExpense} compact />
              ))}
            </div>
          )}
        </section>
      </aside>
    </div>
  );
}
