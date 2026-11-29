"use client";

import React, { useState } from "react";
import { Check, Clock, Pencil, Plus, Repeat, Target, Trash2 } from "lucide-react";
import { EmptyState } from "../ui/empty-state";
import { DashboardState } from "./dashboard-types";

interface RemindersTabProps {
  reminders: DashboardState["reminders"];
  tasks: DashboardState["tasks"];
  expenses: NonNullable<DashboardState["expenses"]>;
  chats: Array<{ chatId: string; name: string; isGroup: boolean }>;
  firingId: string | null;
  onCreateReminder: (payload: {
    taskDescription: string;
    triggerAt: string;
    recurrence: "none" | "daily" | "weekdays" | "weekly";
    chatId?: string;
    chatName?: string;
  }) => Promise<void>;
  onEditReminder: (id: string, currentTask: string) => void;
  onFireReminder: (id: string) => Promise<void>;
  onCancelReminder: (id: string) => Promise<void>;
  onCreateTask: (title: string) => Promise<void>;
  onToggleTask: (id: string) => Promise<void>;
  onDeleteTask: (id: string) => Promise<void>;
  onSettleExpense: (id: string) => Promise<void>;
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
  const [newRemTask, setNewRemTask] = useState("");
  const [newRemTime, setNewRemTime] = useState("");
  const [newRemRec, setNewRemRec] = useState<"none" | "daily" | "weekdays" | "weekly">("none");
  const [newRemChatId, setNewRemChatId] = useState("");
  const [newTaskTitle, setNewTaskTitle] = useState("");

  const pendingReminders = reminders.filter((r) => r.status === "pending");
  const pendingTasks = tasks.filter((t) => t.status === "pending");
  const openExpenses = expenses.filter((e) => e.status === "open");

  const handleReminderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRemTask.trim() || !newRemTime) return;
    const selectedChat = chats.find((c) => c.chatId === newRemChatId);
    await onCreateReminder({
      taskDescription: newRemTask.trim(),
      triggerAt: new Date(newRemTime).toISOString(),
      recurrence: newRemRec,
      chatId: selectedChat?.chatId,
      chatName: selectedChat?.name,
    });
    setNewRemTask("");
    setNewRemTime("");
  };

  const handleTaskSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim()) return;
    await onCreateTask(newTaskTitle.trim());
    setNewTaskTitle("");
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 min-h-full">
      {/* Left: Scheduled Reminders */}
      <section className="xl:col-span-7 xl:border-r border-white/[0.08] flex flex-col">
        <div className="p-4 sm:px-6 border-b border-white/[0.08] bg-[#0B0B0E] space-y-3">
          <h2 className="font-mono text-[11px] uppercase tracking-wider tabular-nums text-[#8B8A84]">
            Scheduled Reminders ({pendingReminders.length} pending)
          </h2>

          <form onSubmit={handleReminderSubmit} className="space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <input
                aria-label="New reminder description"
                type="text"
                value={newRemTask}
                onChange={(e) => setNewRemTask(e.target.value)}
                placeholder="New reminder..."
                className="sm:col-span-7 h-10 sm:h-9 rounded-md bg-[#141417] border border-white/[0.1] px-3 text-base sm:text-xs text-[#F5F4F0] placeholder:text-[#8B8A84] focus:border-[#E8925A]"
              />
              <select
                aria-label="Target WhatsApp chat"
                value={newRemChatId}
                onChange={(e) => setNewRemChatId(e.target.value)}
                className="sm:col-span-5 h-10 sm:h-9 rounded-md bg-[#141417] border border-white/[0.1] px-2.5 text-base sm:text-xs text-[#F5F4F0]"
              >
                <option value="">Deliver to: Personal Self-Chat</option>
                {chats.slice(0, 60).map((c) => (
                  <option key={c.chatId} value={c.chatId}>
                    {c.isGroup ? "[Group] " : ""}
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-12 gap-2">
              <input
                aria-label="Reminder date and time"
                type="datetime-local"
                value={newRemTime}
                onChange={(e) => setNewRemTime(e.target.value)}
                className="col-span-12 sm:col-span-6 h-10 sm:h-9 rounded-md bg-[#141417] border border-white/[0.1] px-2.5 text-base sm:text-xs text-[#F5F4F0] focus:border-[#E8925A]"
              />
              <select
                aria-label="Reminder recurrence"
                value={newRemRec}
                onChange={(e) =>
                  setNewRemRec(e.target.value as "none" | "daily" | "weekdays" | "weekly")
                }
                className="col-span-5 sm:col-span-3 h-10 sm:h-9 rounded-md bg-[#141417] border border-white/[0.1] px-2.5 text-base sm:text-xs text-[#F5F4F0]"
              >
                <option value="none">Once</option>
                <option value="daily">Daily</option>
                <option value="weekdays">Weekdays</option>
                <option value="weekly">Weekly</option>
              </select>
              <button
                type="submit"
                className="col-span-7 sm:col-span-3 h-10 sm:h-9 rounded-md bg-[#F5F4F0] hover:bg-[#E8925A] text-[#09090B] font-semibold text-xs px-3 flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> Add Reminder
              </button>
            </div>
          </form>
        </div>

        <div className="divide-y divide-white/[0.06]">
          {reminders.length === 0 ? (
            <EmptyState
              title="No reminders scheduled"
              description="Add one above or type on WhatsApp:"
              codeHint="ira remind @name at 2pm..."
            />
          ) : (
            reminders.map((r) => (
              <div
                key={r.id}
                className="px-4 sm:px-6 py-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap font-mono text-[10px] tabular-nums">
                    <span
                      className={
                        r.status === "pending"
                          ? "text-[#E8925A]"
                          : r.status === "sent"
                            ? "text-emerald-400"
                            : "text-[#8B8A84]"
                      }
                    >
                      {r.status.toUpperCase()}
                    </span>
                    <span className="text-white/20">·</span>
                    <span className="text-[#B4B2AC] inline-flex items-center gap-1">
                      <Clock className="h-2.5 w-2.5 text-[#8B8A84]" aria-hidden="true" />
                      {new Date(r.triggerAt).toLocaleString("en-IN", {
                        hour: "2-digit",
                        minute: "2-digit",
                        day: "numeric",
                        month: "short",
                      })}
                    </span>
                    {r.recurrence && r.recurrence !== "none" ? (
                      <span className="inline-flex items-center gap-1 text-[#E8925A] bg-[#E8925A]/12 px-1.5 py-0.5 rounded">
                        <Repeat className="h-2.5 w-2.5" aria-hidden="true" /> {r.recurrence}
                      </span>
                    ) : null}
                    {r.watchForReplyFromJid ? (
                      <span className="inline-flex items-center gap-1 text-sky-300 bg-sky-500/12 px-1.5 py-0.5 rounded">
                        <Target className="h-2.5 w-2.5" aria-hidden="true" />
                        Auto-cancels on {r.watchForReplyFromName || "reply"}
                      </span>
                    ) : null}
                    {r.targetChatName ? (
                      <span className="text-[#8B8A84] break-words">→ {r.targetChatName}</span>
                    ) : null}
                  </div>
                  <div className="text-sm font-medium text-[#F5F4F0] break-words">
                    {r.taskDescription}
                  </div>
                  <p className="text-xs text-[#8B8A84] break-words">{r.reminderMessage}</p>
                </div>

                {r.status === "pending" ? (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      aria-label={`Edit ${r.taskDescription}`}
                      onClick={() => onEditReminder(r.id, r.taskDescription)}
                      className="h-9 w-9 sm:h-8 sm:w-8 rounded-md border border-white/[0.1] text-[#B4B2AC] hover:text-white inline-flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={firingId === r.id}
                      onClick={() => void onFireReminder(r.id)}
                      className="h-9 sm:h-8 rounded-md bg-[#F5F4F0] hover:bg-[#E8925A] text-[#09090B] text-xs font-semibold px-3.5 sm:px-3 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {firingId === r.id ? "..." : "Send"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void onCancelReminder(r.id)}
                      className="h-9 sm:h-8 rounded-md border border-white/[0.1] text-[#8B8A84] hover:text-rose-300 text-xs px-3 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      Cancel
                    </button>
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>
      </section>

      {/* Right: Master Task List + Open Splits */}
      <div className="xl:col-span-5 bg-[#0B0B0E] border-t xl:border-t-0 border-white/[0.08] divide-y divide-white/[0.08]">
        <section className="p-4 sm:p-5 space-y-3">
          <h2 className="font-mono text-[11px] uppercase tracking-wider tabular-nums text-[#8B8A84]">
            Master Task List ({pendingTasks.length} open)
          </h2>

          <form
            onSubmit={handleTaskSubmit}
            className="flex items-center gap-2 rounded-md border border-white/[0.1] focus-within:border-[#E8925A] focus-within:ring-1 focus-within:ring-[#E8925A]/25 bg-[#141417] p-1.5 pl-3 transition-all"
          >
            <input
              aria-label="New task title"
              data-no-focus-ring="true"
              type="text"
              value={newTaskTitle}
              onChange={(e) => setNewTaskTitle(e.target.value)}
              placeholder="Add task..."
              className="flex-1 min-w-0 bg-transparent text-base sm:text-xs text-[#F5F4F0] placeholder:text-[#8B8A84] py-0.5 focus:outline-none"
            />
            <button
              type="submit"
              className="h-8 rounded bg-[#F5F4F0] hover:bg-[#E8925A] text-[#09090B] font-semibold text-xs px-3 flex items-center gap-1 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            >
              <Plus className="h-3 w-3" aria-hidden="true" /> Add
            </button>
          </form>

          {tasks.length === 0 ? (
            <EmptyState
              title="Task list is empty"
              description="Add above or type"
              codeHint="ira add task ..."
            />
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {tasks.map((t) => (
                <div key={t.id} className="py-2.5 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => void onToggleTask(t.id)}
                    className="flex items-start gap-2.5 text-left flex-1 cursor-pointer min-w-0"
                  >
                    <span
                      className={`mt-0.5 h-4 w-4 rounded border flex items-center justify-center shrink-0 ${
                        t.status === "done"
                          ? "bg-[#E8925A] border-[#E8925A] text-[#09090B]"
                          : "border-white/25"
                      }`}
                    >
                      {t.status === "done" ? (
                        <Check className="h-3 w-3" aria-hidden="true" />
                      ) : null}
                    </span>
                    <div className="min-w-0">
                      <p
                        className={`text-xs ${
                          t.status === "done" ? "line-through text-[#8B8A84]" : "text-[#F5F4F0]"
                        }`}
                      >
                        {t.title}
                      </p>
                      {t.assigneeName || t.chatName ? (
                        <div className="text-[10px] font-mono text-[#8B8A84] mt-0.5">
                          {t.assigneeName ? (
                            <span className="text-[#E8925A] mr-2">@{t.assigneeName}</span>
                          ) : null}
                          {t.chatName}
                        </div>
                      ) : null}
                    </div>
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete task ${t.title}`}
                    onClick={() => void onDeleteTask(t.id)}
                    className="p-1.5 text-[#8B8A84] hover:text-rose-400 cursor-pointer shrink-0"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="p-4 sm:p-5 space-y-3">
          <h2 className="font-mono text-[11px] uppercase tracking-wider tabular-nums text-[#8B8A84]">
            Open Splits &amp; Expenses ({openExpenses.length})
          </h2>
          {openExpenses.length === 0 ? (
            <EmptyState
              title="No open splits"
              description="Track group bills on WhatsApp:"
              codeHint="ira note 335 split with @Name"
            />
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {openExpenses.map((e) => (
                <div key={e.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold tabular-nums text-[#F5F4F0]">
                      ₹{e.amount.toLocaleString("en-IN")} · {e.personName}
                    </div>
                    <div className="text-[11px] text-[#8B8A84] truncate">
                      {e.description} ({e.direction.replace(/_/g, " ")})
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onSettleExpense(e.id)}
                    className="rounded-md bg-emerald-500/12 border border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20 text-[11px] font-medium px-2.5 py-1 cursor-pointer shrink-0"
                  >
                    Settle
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
