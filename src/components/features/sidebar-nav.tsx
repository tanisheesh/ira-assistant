"use client";

import React from "react";
import {
  Activity,
  Bell,
  Brain,
  LogOut,
  MessageSquare,
  MoonStar,
  Pause,
  Play,
  RefreshCw,
  Settings2,
} from "lucide-react";
import { DashboardState, NavSection } from "./dashboard-types";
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
  onTogglePause: () => void;
  onToggleFocus: () => void;
  onLogout: () => void;
}

const SECTION_TITLE: Record<NavSection, string> = {
  overview: "Overview",
  chats: "Inbox",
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
  onTogglePause,
  onToggleFocus,
  onLogout,
}: SidebarNavProps) {
  const focusActive = Boolean(data?.focusMode?.active);

  const navItems: Array<{
    id: NavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: "overview", label: "Overview", icon: Activity },
    { id: "chats", label: "Inbox", icon: MessageSquare, badge: allChatsCount || undefined },
    {
      id: "reminders",
      label: "Reminders",
      icon: Bell,
      badge: pendingRemindersCount || undefined,
    },
    {
      id: "memory",
      label: "Memory",
      icon: Brain,
      badge: data?.memories?.length || undefined,
    },
    { id: "setup", label: "Settings", icon: Settings2 },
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
      <aside className="hidden lg:flex lg:flex-col lg:w-[232px] lg:h-screen lg:shrink-0 border-r border-white/[0.08] bg-[#0D0D10] justify-between overflow-hidden">
        <div className="flex flex-col min-h-0">
          {/* Compact Ira Portrait Identity Header */}
          <div className="p-3.5 border-b border-white/[0.08] flex items-center gap-3">
            <div className="relative shrink-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/ira-companion.png"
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

          {/* Primary Navigation */}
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

          {/* Direct Quick Controls (Zero Extra Clicks) */}
          <div className="px-3 py-3 border-t border-white/[0.08] space-y-1.5">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[#8B8A84] px-1">
              Controls
            </div>
            <button
              type="button"
              onClick={onTogglePause}
              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-xs border border-white/[0.07] bg-[#141417] hover:bg-[#1C1C20] transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 text-[#B4B2AC]">
                {isPaused ? (
                  <Play className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                ) : (
                  <Pause className="h-3 w-3 text-[#8B8A84]" aria-hidden="true" />
                )}
                <span>Assistant</span>
              </span>
              <span
                className={`font-mono text-[10px] ${
                  isPaused ? "text-rose-400" : "text-emerald-400"
                }`}
              >
                {isPaused ? "Paused" : "Active"}
              </span>
            </button>

            <button
              type="button"
              onClick={onToggleFocus}
              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-xs border border-white/[0.07] bg-[#141417] hover:bg-[#1C1C20] transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 text-[#B4B2AC]">
                <MoonStar
                  className={`h-3 w-3 ${focusActive ? "text-[#E8925A]" : "text-[#8B8A84]"}`}
                  aria-hidden="true"
                />
                <span>Focus Mode</span>
              </span>
              <span
                className={`font-mono text-[10px] ${
                  focusActive ? "text-[#E8925A]" : "text-[#8B8A84]"
                }`}
              >
                {focusActive ? "ON · 2h" : "Off"}
              </span>
            </button>
          </div>
        </div>

        {/* Bottom Owner Row */}
        <div className="p-3 border-t border-white/[0.08] flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-medium text-[#F5F4F0] truncate">
              {ownerEmail || "Owner"}
            </div>
            <div className="text-[10px] font-mono text-[#8B8A84] truncate">
              {data?.config?.groqModel || "claude-haiku-4.5"}
            </div>
          </div>
          <button
            type="button"
            onClick={onLogout}
            aria-label="Sign out"
            title="Sign out"
            className="p-1.5 rounded-md text-[#8B8A84] hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </aside>

      {/* Mobile Bottom 5-Tab Bar */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-[#0D0D10]/95 backdrop-blur-xl border-t border-white/[0.08] px-2 py-1.5 grid grid-cols-5"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => setSection(item.id)}
              className={`flex flex-col items-center justify-center gap-1 py-1.5 rounded-md text-[10px] font-medium transition-colors cursor-pointer ${
                active ? "text-[#E8925A]" : "text-[#8B8A84]"
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{item.label}</span>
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
  onRefresh: () => void;
  onTogglePause: () => void;
  onLogout: () => void;
}

export function WorkspaceHeader({
  section,
  isPaused,
  isConnected,
  totalMessagesRead,
  allChatsCount,
  onRefresh,
  onTogglePause,
  onLogout,
}: WorkspaceHeaderProps) {
  return (
    <header className="h-13 shrink-0 bg-[#0D0D10] border-b border-white/[0.08] px-4 sm:px-6 flex items-center justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/ira-companion.png"
          alt="Ira"
          className="lg:hidden h-7 w-7 rounded-md object-cover border border-white/10 shrink-0"
        />
        <h1 className="text-sm font-semibold tracking-tight text-[#F5F4F0] truncate">
          {SECTION_TITLE[section]}
        </h1>
        <span className="hidden sm:inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums text-[#8B8A84]">
          <span
            aria-hidden="true"
            className={`h-1.5 w-1.5 rounded-full ${
              isPaused ? "bg-rose-400" : isConnected ? "bg-emerald-400" : "bg-amber-400"
            }`}
          />
          {totalMessagesRead.toLocaleString()} msgs · {allChatsCount} chats
        </span>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onRefresh}
          className="h-7 px-2.5 rounded-md border border-white/[0.08] bg-[#141417] hover:bg-[#1C1C20] text-[#B4B2AC] hover:text-white text-[11px] font-mono flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <RefreshCw className="h-3 w-3" aria-hidden="true" />
          <span className="hidden sm:inline">Sync</span>
        </button>
        <button
          type="button"
          onClick={onTogglePause}
          className={`lg:hidden h-7 px-2.5 rounded-md text-[11px] font-medium border cursor-pointer ${
            isPaused
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
              : "border-white/10 bg-[#141417] text-[#B4B2AC]"
          }`}
        >
          {isPaused ? "Resume" : "Pause"}
        </button>
        <button
          type="button"
          onClick={onLogout}
          aria-label="Sign out"
          className="lg:hidden h-7 w-7 rounded-md border border-white/[0.08] bg-[#141417] text-[#B4B2AC] flex items-center justify-center"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}
