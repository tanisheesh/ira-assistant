"use client";

import React from "react";
import {
  Activity,
  Bell,
  Brain,
  MessageCircle,
  MessageSquare,
  RefreshCw,
  Settings2,
} from "lucide-react";
import { SidebarCredits } from "../ui/sidebar-credits";
import { DashboardState, NavSection } from "@/lib/dashboard-state";
import { formatUptime } from "./formatters";

interface SidebarNavProps {
  section: NavSection;
  setSection: (s: NavSection) => void;
  data: DashboardState | null;
  ownerEmail: string | null;
  isPaused: boolean;
  isConnected: boolean;
  thinking: boolean;
  allChatsCount: number;
  pendingRemindersCount: number;
}

const SECTION_TITLE: Record<NavSection, string> = {
  overview: "Overview",
  ira: "Ask Ira",
  chats: "Chats",
  reminders: "Reminders & Tasks",
  memory: "Memory Vault",
  setup: "Settings",
};

export function SidebarNav({
  section,
  setSection,
  data,
  ownerEmail,
  isPaused,
  isConnected,
  thinking,
  allChatsCount,
  pendingRemindersCount,
}: SidebarNavProps) {
  const navItems: Array<{
    id: NavSection;
    label: string;
    mobileLabel: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: "overview", label: "Overview", mobileLabel: "Home", icon: Activity },
    { id: "ira", label: "Ask Ira", mobileLabel: "Ira", icon: MessageCircle },
    {
      id: "chats",
      label: "Chats",
      mobileLabel: "Chats",
      icon: MessageSquare,
      badge: allChatsCount || undefined,
    },
    {
      id: "reminders",
      label: "Reminders",
      mobileLabel: "Tasks",
      icon: Bell,
      badge: pendingRemindersCount || undefined,
    },
    {
      id: "memory",
      label: "Memory",
      mobileLabel: "Memory",
      icon: Brain,
      badge: data?.memories?.length || undefined,
    },
    { id: "setup", label: "Settings", mobileLabel: "Setup", icon: Settings2 },
  ];

  const statusDot = thinking
    ? "bg-[#E8925A]"
    : isPaused
      ? "bg-rose-400"
      : isConnected
        ? "bg-emerald-400"
        : "bg-amber-400";

  const statusText = thinking
    ? "Thinking..."
    : isPaused
      ? "Paused"
      : isConnected
        ? `Live · ${formatUptime(data?.workerStatus?.uptimeSeconds)}`
        : data?.workerStatus?.state === "qr_ready"
          ? "Scan QR"
          : "Connecting";

  return (
    <>
      <aside className="hidden lg:flex lg:flex-col lg:sticky lg:top-0 lg:w-[228px] lg:h-screen lg:shrink-0 border-r border-white/[0.08] bg-[#0D0D10] justify-between">
        <div>
          {/* Clean Ira Identity Header */}
          <div className="p-3.5 border-b border-white/[0.08] flex items-center gap-3">
            <div className="relative shrink-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/ira-companion.webp"
                alt="Ira"
                className="h-10 w-10 rounded-lg object-cover border border-white/10"
              />
              <span
                aria-hidden="true"
                className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[#0D0D10] ${statusDot}`}
              />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold tracking-tight text-[#F5F4F0] leading-none">
                Ira
              </div>
              <div className="text-[11px] font-mono tabular-nums text-[#8B8A84] mt-1 truncate">
                {statusText}
              </div>
            </div>
          </div>

          {/* Minimal Primary Navigation (Controls & Logout live cleanly in Settings!) */}
          <nav aria-label="Primary navigation" className="p-2.5 space-y-0.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => setSection(item.id)}
                  className={`w-full flex items-center justify-between px-2.5 py-2 rounded-md text-[13px] transition-colors cursor-pointer border ${
                    active
                      ? "bg-white/[0.06] border-white/[0.08] text-[#F5F4F0] font-medium"
                      : "border-transparent text-[#B4B2AC] hover:text-[#F5F4F0] hover:bg-white/[0.03]"
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon
                      className={`h-3.5 w-3.5 ${active ? "text-[#E8925A]" : "text-[#8B8A84]"}`}
                    />
                    <span>{item.label}</span>
                  </span>
                  {item.badge !== undefined ? (
                    <span
                      className={`text-[11px] font-mono tabular-nums ${
                        active ? "text-[#E8925A]" : "text-[#8B8A84]"
                      }`}
                    >
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="border-t border-white/[0.08]">
          {/* Quiet Owner Indicator (Clicking jumps to Settings) */}
          <button
            type="button"
            onClick={() => setSection("setup")}
            className="w-full p-3.5 pb-3 text-left hover:bg-white/[0.03] transition-colors cursor-pointer"
          >
            <div className="text-xs font-medium text-[#F5F4F0] truncate">
              {ownerEmail || "Owner"}
            </div>
            <div className="text-[10px] font-mono text-[#8B8A84] truncate mt-0.5">
              {data?.config?.groqModel || "claude-haiku-4.5"}
            </div>
          </button>
          <SidebarCredits className="px-3.5 pb-3.5" />
        </div>
      </aside>

      {/* Mobile Bottom 6-Tab Bar */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-[#0D0D10]/95 backdrop-blur-xl border-t border-white/[0.08] px-1 pt-1 pb-[max(0.375rem,env(safe-area-inset-bottom))] grid grid-cols-6"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          const showMobileBadge = item.id === "reminders" && pendingRemindersCount > 0;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => setSection(item.id)}
              className={`relative flex flex-col items-center justify-center gap-1 min-h-[48px] px-0.5 rounded-md text-[10px] font-medium transition-colors cursor-pointer ${
                active ? "text-[#E8925A]" : "text-[#8B8A84] active:text-[#F5F4F0]"
              }`}
            >
              {active ? (
                <span
                  aria-hidden="true"
                  className="absolute top-0 left-1/2 -translate-x-1/2 h-0.5 w-6 rounded-full bg-[#E8925A]"
                />
              ) : null}
              <span className="relative inline-flex items-center justify-center">
                <Icon className="h-4 w-4" aria-hidden="true" />
                {showMobileBadge ? (
                  <span
                    title="Pending reminders"
                    className="absolute -top-1 -right-2 min-w-[14px] h-[14px] px-1 rounded-full bg-[#E8925A] text-[#09090B] font-mono text-[9px] font-bold leading-none flex items-center justify-center tabular-nums"
                  >
                    {pendingRemindersCount > 9 ? "9+" : pendingRemindersCount}
                  </span>
                ) : null}
              </span>
              <span className="truncate max-w-full leading-none">{item.mobileLabel}</span>
              {item.mobileLabel !== item.label ? (
                <span className="sr-only"> ({item.label})</span>
              ) : null}
            </button>
          );
        })}
      </nav>
    </>
  );
}

interface WorkspaceHeaderProps {
  section: NavSection;
  isPaused: boolean;
  isConnected: boolean;
  totalMessagesRead: number;
  allChatsCount: number;
  refreshing?: boolean;
  onRefresh: () => void;
}

export function WorkspaceHeader({
  section,
  isPaused,
  isConnected,
  totalMessagesRead,
  allChatsCount,
  refreshing = false,
  onRefresh,
}: WorkspaceHeaderProps) {
  const statusDotColor = isPaused ? "bg-rose-400" : isConnected ? "bg-emerald-400" : "bg-amber-400";
  const mobileStatusLabel = isPaused ? "Paused" : isConnected ? "Live" : "Connecting";

  return (
    <header className="min-h-14 sm:min-h-13 shrink-0 sticky top-0 z-30 bg-[#0D0D10]/95 backdrop-blur-md border-b border-white/[0.08] px-4 sm:px-6 pt-[env(safe-area-inset-top)] flex items-center justify-between gap-3">
      <div className="flex items-center gap-3 min-w-0">
        <div className="relative lg:hidden shrink-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/ira-companion.webp"
            alt="Ira"
            className="h-8 w-8 rounded-md object-cover border border-white/10"
          />
          <span
            aria-hidden="true"
            className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[#0D0D10] ${statusDotColor}`}
          />
        </div>
        <div className="min-w-0 flex flex-col sm:flex-row sm:items-center sm:gap-3">
          <h1 className="text-sm font-semibold tracking-tight text-[#F5F4F0] truncate leading-tight">
            {SECTION_TITLE[section]}
          </h1>
          <span className="sm:hidden font-mono text-[10px] tabular-nums text-[#8B8A84] truncate mt-0.5">
            {mobileStatusLabel} · {totalMessagesRead.toLocaleString()} msgs · {allChatsCount} chats
          </span>
          <span className="hidden sm:inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums text-[#8B8A84]">
            <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${statusDotColor}`} />
            {totalMessagesRead.toLocaleString()} msgs · {allChatsCount} chats
          </span>
        </div>
      </div>

      <button
        type="button"
        disabled={refreshing}
        aria-label={refreshing ? "Syncing... dashboard" : "Sync dashboard"}
        onClick={onRefresh}
        className="h-9 w-9 sm:h-8 sm:w-auto sm:px-3 rounded-md border border-white/[0.08] bg-[#141417] hover:bg-[#1C1C20] disabled:opacity-60 text-[#B4B2AC] hover:text-white text-[11px] font-mono inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
      >
        <RefreshCw
          className={`h-3.5 w-3.5 sm:h-3 sm:w-3 ${refreshing ? "animate-spin text-[#E8925A]" : ""}`}
          aria-hidden="true"
        />
        <span className="hidden sm:inline">{refreshing ? "Syncing..." : "Sync"}</span>
      </button>
    </header>
  );
}
