"use client";

import React, { useMemo, useState } from "react";
import { Clock, Pencil, Repeat, Target } from "lucide-react";
import { EmptyState } from "../ui/empty-state";
import type { RecurrenceRule } from "@/lib/types";
import { DashboardState } from "@/lib/dashboard-state";
import { ExpensesSection } from "./expenses-section";
import { ReminderComposer } from "./reminder-composer";
import { TasksSection } from "./tasks-section";

interface RemindersTabProps {
  reminders: DashboardState["reminders"];
  tasks: DashboardState["tasks"];
  expenses: NonNullable<DashboardState["expenses"]>;
  chats: Array<{ chatId: string; name: string; isGroup: boolean }>;
  firingId: string | null;
  onCreateReminder: (payload: {
    taskDescription: string;
    triggerAt: string;
    recurrence: RecurrenceRule;
    chatId?: string;
    chatName?: string;
  }) => Promise<boolean>;
  onEditReminder: (id: string, currentTask: string) => void;
  onFireReminder: (id: string) => Promise<unknown>;
  onCancelReminder: (id: string) => Promise<unknown>;
  onCreateTask: (title: string) => Promise<boolean>;
  onToggleTask: (id: string) => Promise<unknown>;
  onDeleteTask: (id: string) => Promise<unknown>;
  onSettleExpense: (id: string) => Promise<unknown>;
}

export function RemindersTab({
  reminders,
  tasks,
  expenses,
  chats,
  firingId,
  onCreateReminder,
  onEditReminder,
  onFireReminder,
  onCancelReminder,
  onCreateTask,
  onToggleTask,
  onDeleteTask,
  onSettleExpense,
}: RemindersTabProps) {
  const [remFilter, setRemFilter] = useState<"all" | "pending" | "history">("all");

  const pendingReminders = reminders.filter((r) => r.status === "pending");
  const historyReminders = reminders.filter((r) => r.status !== "pending");

  const visibleReminders = useMemo(() => {
    if (remFilter === "pending") return pendingReminders;
    if (remFilter === "history") return historyReminders;
    return reminders;
  }, [remFilter, pendingReminders, historyReminders, reminders]);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 min-h-full">
      {/* Left: Scheduled Reminders */}
      <section className="xl:col-span-7 xl:border-r border-white/[0.08] flex flex-col min-w-0">
        <div className="p-4 sm:px-6 border-b border-white/[0.08] bg-panel space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2 className="font-mono text-[11px] uppercase tracking-wider tabular-nums text-ink-muted">
              Scheduled Reminders ({pendingReminders.length} pending)
            </h2>

            {reminders.length > 0 ? (
              <div className="flex items-center gap-1">
                {(
                  [
                    ["all", `All (${reminders.length})`],
                    ["pending", `Pending (${pendingReminders.length})`],
                    ["history", `History (${historyReminders.length})`],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={remFilter === id}
                    onClick={() => setRemFilter(id)}
                    className={`h-10 sm:h-7 px-2.5 rounded text-[11px] font-mono tabular-nums transition-colors cursor-pointer whitespace-nowrap ${
                      remFilter === id
                        ? "bg-ink text-canvas font-semibold"
                        : "text-ink-muted hover:text-ink border border-white/[0.08]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <ReminderComposer chats={chats} onCreateReminder={onCreateReminder} />
        </div>

        <div className="divide-y divide-white/[0.06]">
          {visibleReminders.length === 0 ? (
            <EmptyState
              title={
                remFilter === "pending"
                  ? "No pending reminders"
                  : remFilter === "history"
                    ? "No sent or cancelled reminders yet"
                    : "No reminders scheduled"
              }
              description="Add one above or type on WhatsApp:"
              codeHint="ira remind @name at 2pm..."
            />
          ) : (
            visibleReminders.map((r) => {
              const showSeparateMessage =
                Boolean(r.reminderMessage) &&
                r.reminderMessage.trim().toLowerCase() !== r.taskDescription.trim().toLowerCase();

              return (
                <div
                  key={r.id}
                  className="px-4 sm:px-6 py-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex items-center gap-x-2 gap-y-1 flex-wrap font-mono text-[10px] tabular-nums">
                      <span
                        className={
                          r.status === "pending"
                            ? "text-accent font-medium"
                            : r.status === "sent"
                              ? "text-emerald-400"
                              : "text-ink-muted"
                        }
                      >
                        {r.status.toUpperCase()}
                      </span>
                      <span className="text-ink-secondary inline-flex items-center gap-1">
                        <Clock className="h-2.5 w-2.5 text-ink-muted shrink-0" aria-hidden="true" />
                        {new Date(r.triggerAt).toLocaleString("en-IN", {
                          hour: "2-digit",
                          minute: "2-digit",
                          day: "numeric",
                          month: "short",
                        })}
                      </span>
                      {r.recurrence && r.recurrence !== "none" ? (
                        <span className="inline-flex items-center gap-1 text-accent bg-accent/12 px-1.5 py-0.5 rounded">
                          <Repeat className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />{" "}
                          {r.recurrence}
                        </span>
                      ) : null}
                      {r.watchForReplyFromJid ? (
                        <span className="inline-flex items-center gap-1 text-sky-300 bg-sky-500/12 px-1.5 py-0.5 rounded">
                          <Target className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                          Auto-cancels on {r.watchForReplyFromName || "reply"}
                        </span>
                      ) : null}
                      {r.targetChatName ? (
                        <span className="text-ink-muted truncate max-w-[180px]">
                          → {r.targetChatName}
                        </span>
                      ) : null}
                    </div>
                    <div className="text-sm font-medium text-ink leading-snug break-words">
                      {r.taskDescription}
                    </div>
                    {showSeparateMessage ? (
                      <p className="text-xs text-ink-muted leading-relaxed break-words">
                        {r.reminderMessage}
                      </p>
                    ) : null}
                  </div>

                  {r.status === "pending" ? (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        aria-label={`Edit ${r.taskDescription}`}
                        onClick={() => onEditReminder(r.id, r.taskDescription)}
                        className="h-9 w-9 sm:h-8 sm:w-8 rounded-md border border-white/[0.1] text-ink-secondary hover:text-white inline-flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        disabled={firingId === r.id}
                        onClick={() => void onFireReminder(r.id)}
                        className="h-10 sm:h-8 rounded-md bg-ink hover:bg-accent text-canvas text-xs font-semibold px-3.5 sm:px-3 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {firingId === r.id ? "..." : "Send"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void onCancelReminder(r.id)}
                        className="h-10 sm:h-8 rounded-md border border-white/[0.1] text-ink-muted hover:text-rose-300 text-xs px-3 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Right: Master Task List + Open Splits */}
      <div className="xl:col-span-5 bg-panel border-t xl:border-t-0 border-white/[0.08] divide-y divide-white/[0.08] min-w-0">
        <TasksSection
          tasks={tasks}
          onCreateTask={onCreateTask}
          onToggleTask={onToggleTask}
          onDeleteTask={onDeleteTask}
        />
        <ExpensesSection expenses={expenses} onSettleExpense={onSettleExpense} />
      </div>
    </div>
  );
}
