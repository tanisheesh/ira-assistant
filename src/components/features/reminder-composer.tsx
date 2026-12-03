"use client";

import React, { useState } from "react";
import { Calendar, Clock, Plus } from "lucide-react";
import { openNativePicker } from "@/lib/native-picker";
import { findOptionValue, SelectOption } from "@/lib/select-options";
import type { RecurrenceRule } from "@/lib/types";

const RECURRENCE_OPTIONS: SelectOption<RecurrenceRule>[] = [
  { value: "none", label: "Once" },
  { value: "daily", label: "Daily" },
  { value: "weekdays", label: "Weekdays" },
  { value: "weekly", label: "Weekly" },
];

interface ReminderComposerProps {
  chats: Array<{ chatId: string; name: string; isGroup: boolean }>;
  onCreateReminder: (payload: {
    taskDescription: string;
    triggerAt: string;
    recurrence: RecurrenceRule;
    chatId?: string;
    chatName?: string;
  }) => Promise<void>;
}

function toLocalDateValue(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function toLocalTimeValue(date: Date): string {
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function formatDateLabel(dateVal: string): string {
  const [y, m, d] = dateVal.split("-").map(Number);
  if (!y || !m || !d) return dateVal;
  return new Date(y, m - 1, d).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatTimeLabel(timeVal: string): string {
  const [hh, mm] = timeVal.split(":").map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return timeVal;
  const dt = new Date();
  dt.setHours(hh, mm, 0, 0);
  return dt.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

export function ReminderComposer({ chats, onCreateReminder }: ReminderComposerProps) {
  const [task, setTask] = useState("");
  const [dateVal, setDateVal] = useState("");
  const [timeVal, setTimeVal] = useState("");
  const [recurrence, setRecurrence] = useState<RecurrenceRule>("none");
  const [chatId, setChatId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const applyPreset = (kind: "30m" | "1h" | "tonight" | "tomorrow") => {
    const now = new Date();
    const target = new Date(now);
    if (kind === "30m") {
      target.setMinutes(target.getMinutes() + 30);
    } else if (kind === "1h") {
      target.setHours(target.getHours() + 1);
    } else if (kind === "tonight") {
      target.setHours(21, 0, 0, 0);
      if (target.getTime() <= now.getTime()) {
        target.setDate(target.getDate() + 1);
      }
    } else {
      target.setDate(target.getDate() + 1);
      target.setHours(9, 0, 0, 0);
    }
    setDateVal(toLocalDateValue(target));
    setTimeVal(toLocalTimeValue(target));
    setFormError(null);
  };

  const handleDateChange = (nextDate: string) => {
    setDateVal(nextDate);
    if (nextDate && !timeVal) {
      const nextHour = new Date();
      nextHour.setHours(nextHour.getHours() + 1, 0, 0, 0);
      setTimeVal(toLocalTimeValue(nextHour));
    }
    setFormError(null);
  };

  const handleTimeChange = (nextTime: string) => {
    setTimeVal(nextTime);
    if (nextTime && !dateVal) {
      setDateVal(toLocalDateValue(new Date()));
    }
    setFormError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!task.trim()) {
      setFormError("Enter what Ira should remind you about.");
      return;
    }
    if (!dateVal || !timeVal) {
      setFormError("Pick a date and time (or tap a quick preset below).");
      return;
    }
    const parsed = new Date(`${dateVal}T${timeVal}`);
    if (Number.isNaN(parsed.getTime())) {
      setFormError("Invalid date or time selected.");
      return;
    }

    setSubmitting(true);
    setFormError(null);
    try {
      const selectedChat = chats.find((c) => c.chatId === chatId);
      await onCreateReminder({
        taskDescription: task.trim(),
        triggerAt: parsed.toISOString(),
        recurrence,
        chatId: selectedChat?.chatId,
        chatName: selectedChat?.name,
      });
      setTask("");
      setDateVal("");
      setTimeVal("");
      setRecurrence("none");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-2.5">
      {/* Row 1: Reminder Description + Delivery Target */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
        <div className="sm:col-span-7 min-w-0">
          <label htmlFor="rem-task-input" className="sr-only">
            New reminder description
          </label>
          <input
            id="rem-task-input"
            type="text"
            value={task}
            onChange={(e) => {
              setTask(e.target.value);
              if (formError) setFormError(null);
            }}
            placeholder="Remind me to..."
            className="w-full h-10 sm:h-9 rounded-md bg-[#141417] border border-white/[0.1] px-3 text-base sm:text-xs text-[#F5F4F0] placeholder:text-[#8B8A84] focus:border-[#E8925A]"
          />
        </div>

        <div className="sm:col-span-5 min-w-0">
          <label htmlFor="rem-chat-select" className="sr-only">
            Target WhatsApp chat
          </label>
          <select
            id="rem-chat-select"
            value={chatId}
            onChange={(e) => setChatId(e.target.value)}
            className="w-full h-10 sm:h-9 rounded-md bg-[#141417] border border-white/[0.1] px-2.5 text-base sm:text-xs text-[#F5F4F0]"
          >
            <option value="">Deliver to: Self-Chat</option>
            {chats.slice(0, 60).map((c) => (
              <option key={c.chatId} value={c.chatId}>
                {c.isGroup ? "[Group] " : ""}
                {c.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Row 2: Cross-Platform Visible Date & Time Pickers + Recurrence + Submit */}
      <div className="grid grid-cols-2 sm:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_minmax(0,0.95fr)_auto] gap-2">
        <div className="min-w-0">
          <div className="relative h-10 sm:h-9 rounded-md bg-[#141417] border border-white/[0.1] focus-within:border-[#E8925A] focus-within:ring-1 focus-within:ring-[#E8925A]/25 px-3 flex items-center justify-between gap-2 transition-all">
            <span
              aria-hidden="true"
              className={`text-sm sm:text-xs tabular-nums truncate ${
                dateVal ? "text-[#F5F4F0] font-medium" : "text-[#8B8A84]"
              }`}
            >
              {dateVal ? formatDateLabel(dateVal) : "Pick date"}
            </span>
            <Calendar className="h-3.5 w-3.5 text-[#E8925A] shrink-0" aria-hidden="true" />
            <input
              aria-label="Reminder date"
              data-no-focus-ring="true"
              type="date"
              value={dateVal}
              onChange={(e) => handleDateChange(e.target.value)}
              onClick={(e) => openNativePicker(e.currentTarget)}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            />
          </div>
        </div>

        <div className="min-w-0">
          <div className="relative h-10 sm:h-9 rounded-md bg-[#141417] border border-white/[0.1] focus-within:border-[#E8925A] focus-within:ring-1 focus-within:ring-[#E8925A]/25 px-3 flex items-center justify-between gap-2 transition-all">
            <span
              aria-hidden="true"
              className={`text-sm sm:text-xs tabular-nums truncate ${
                timeVal ? "text-[#F5F4F0] font-medium" : "text-[#8B8A84]"
              }`}
            >
              {timeVal ? formatTimeLabel(timeVal) : "Pick time"}
            </span>
            <Clock className="h-3.5 w-3.5 text-[#E8925A] shrink-0" aria-hidden="true" />
            <input
              aria-label="Reminder time"
              data-no-focus-ring="true"
              type="time"
              value={timeVal}
              onChange={(e) => handleTimeChange(e.target.value)}
              onClick={(e) => openNativePicker(e.currentTarget)}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            />
          </div>
        </div>

        <div className="min-w-0">
          <select
            aria-label="Reminder recurrence"
            value={recurrence}
            onChange={(e) => {
              const next = findOptionValue(RECURRENCE_OPTIONS, e.target.value);
              if (next) setRecurrence(next);
            }}
            className="w-full h-10 sm:h-9 rounded-md bg-[#141417] border border-white/[0.1] px-2.5 text-base sm:text-xs text-[#F5F4F0]"
          >
            {RECURRENCE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="h-10 sm:h-9 rounded-md bg-[#F5F4F0] hover:bg-[#E8925A] disabled:opacity-40 text-[#09090B] font-semibold text-xs px-3.5 flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{submitting ? "Saving..." : "Schedule"}</span>
        </button>
      </div>

      {/* Quick Time Presets (1-tap mobile scheduling) */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0 py-0.5">
        <span className="font-mono text-[10px] text-[#8B8A84] shrink-0 mr-0.5">When:</span>
        {(
          [
            ["30m", "+30m"],
            ["1h", "+1 hr"],
            ["tonight", "Tonight 9 PM"],
            ["tomorrow", "Tomorrow 9 AM"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => applyPreset(id)}
            className="font-mono text-[11px] sm:text-[10px] text-[#B4B2AC] hover:text-white bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.08] px-2.5 py-1 sm:px-2 sm:py-0.5 rounded transition-colors cursor-pointer shrink-0 whitespace-nowrap"
          >
            {label}
          </button>
        ))}
      </div>

      {formError ? (
        <p role="alert" className="text-xs text-rose-300 font-mono">
          {formError}
        </p>
      ) : null}
    </form>
  );
}
