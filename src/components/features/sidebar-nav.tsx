"use client";

import React from "react";
import {
  Activity,
  Bell,
  Brain,
  LogOut,
  MessageSquare,
  Pause,
  Play,
  RefreshCw,
  Settings2,
} from "lucide-react";
import { DashboardState, NavSection } from "./dashboard-types";
import { formatUptime } from "./formatters";
import { Ira3DModel } from "./ira-3d-model";

interface SidebarNavProps {
  section: NavSection;
  setSection: (s: NavSection) => void;
  data: DashboardState | null;
  ownerEmail: string | null;
  isPaused: boolean;
  isConnected: boolean;
  thinking: boolean;
  iraMood: "online" | "thinking" | "paused" | "qr_ready" | "offline";
  allChatsCount: number;
  pendingRemindersCount: number;
  onTogglePause: () => void;
  onLogout: () => void;
}

const SECTION_TITLE: Record<NavSection, string> = {
  overview: "Overview",
  chats: "Synced Chats",
  reminders: "Reminders & Tasks",
  memory: "Long-Term Memory",
  setup: "Voice DNA & Shield",
};

export function SidebarNav({
  section,
  setSection,
  data,
  ownerEmail,
  isPaused,
  isConnected,
  thinking,
  iraMood,
  allChatsCount,
  pendingRemindersCount,
  onTogglePause,
  onLogout,
}: SidebarNavProps) {
  const navItems: Array<{
    id: NavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: "overview", label: "Home", icon: Activity },
    { id: "chats", label: "Chats", icon: MessageSquare, badge: allChatsCount || undefined },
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
    { id: "setup", label: "Setup", icon: Settings2 },
  ];

  return (
    <>
      <aside className="hidden lg:flex lg:flex-col lg:w-[260px] lg:h-screen lg:shrink-0 border-r border-white/[0.07] bg-[#0E0E11] p-4 justify-between overflow-hidden">
        <div className="space-y-4">
          <Ira3DModel
            variant="sidebar"
            status={iraMood}
            statusLabel={
              thinking
                ? "Thinking..."
                : isPaused
                  ? "Paused"
                  : isConnected
                    ? `Online · ${formatUptime(data?.workerStatus?.uptimeSeconds)}`
                    : data?.workerStatus?.state === "qr_ready"
                      ? "Scan QR"
                      : "Connecting"
            }
          />

          <div className="flex items-center justify-between px-1">
            <div>
              <div className="text-base font-bold tracking-tight text-white leading-none">Ira</div>
              <div className="text-[11px] font-mono text-zinc-400 mt-1">
                {data?.config?.ownerName || "Tanish"}&apos;s Assistant
              </div>
            </div>
            <button
              type="button"
              onClick={onTogglePause}
              className={`h-7 px-2.5 rounded-lg text-[11px] font-medium flex items-center gap-1.5 border transition cursor-pointer ${
                isPaused
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                  : "border-white/10 bg-[#18181C] text-zinc-300 hover:text-white"
              }`}
            >
              {isPaused ? (
                <>
                  <Play className="h-3 w-3 fill-current" aria-hidden="true" /> Resume
                </>
              ) : (
                <>
                  <Pause className="h-3 w-3" aria-hidden="true" /> Pause
                </>
              )}
            </button>
          </div>

          <nav aria-label="Primary navigation" className="space-y-1 pt-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => setSection(item.id)}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] transition cursor-pointer ${
                    active
                      ? "bg-white/[0.08] text-white font-semibold"
                      : "text-zinc-400 hover:text-white hover:bg-white/[0.04]"
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className={`h-4 w-4 ${active ? "text-[#E8925A]" : "text-zinc-400"}`} />
                    <span>{item.label}</span>
                  </span>
                  {item.badge !== undefined ? (
                    <span
                      className={`text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded-md ${
                        active ? "bg-[#E8925A]/15 text-[#E8925A]" : "bg-white/[0.05] text-zinc-400"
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

        <div className="pt-3 border-t border-white/[0.07] flex items-center justify-between gap-2 px-1">
          <div className="min-w-0">
            <div className="text-xs font-medium text-zinc-200 truncate">
              {ownerEmail || "Owner"}
            </div>
            <div className="text-[10px] font-mono text-zinc-400 truncate">
              {data?.config?.groqModel || "gpt-oss-120b"}
            </div>
          </div>
          <button
            type="button"
            onClick={onLogout}
            aria-label="Sign out"
            title="Sign out"
            className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.06] transition cursor-pointer shrink-0"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </aside>

      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-[#0B0B0D]/95 backdrop-blur-xl border-t border-white/[0.08] px-2 py-2 grid grid-cols-5"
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
              className={`flex flex-col items-center justify-center gap-1 py-1.5 rounded-lg text-[10px] font-medium transition cursor-pointer ${
                active ? "text-[#E8925A]" : "text-zinc-400"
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
    <header className="h-14 shrink-0 sticky top-0 z-30 bg-[#0B0B0D]/92 backdrop-blur-xl border-b border-white/[0.07] px-4 sm:px-8 flex items-center justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        <span
          aria-hidden="true"
          className={`lg:hidden h-2 w-2 rounded-full shrink-0 ${
            isPaused ? "bg-rose-400" : isConnected ? "bg-emerald-400" : "bg-amber-400"
          }`}
        />
        <span className="text-sm sm:text-base font-semibold tracking-tight text-white truncate">
          {SECTION_TITLE[section]}
        </span>
        <span className="hidden sm:inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums text-zinc-300 bg-white/[0.04] border border-white/[0.07] px-2.5 py-1 rounded-full">
          <span
            aria-hidden="true"
            className={`h-1.5 w-1.5 rounded-full ${
              isConnected ? "bg-emerald-400" : "bg-amber-400"
            }`}
          />
          {totalMessagesRead.toLocaleString()} msgs · {allChatsCount} chats
        </span>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onRefresh}
          className="h-8 px-2.5 rounded-lg border border-white/[0.08] bg-[#141416] hover:bg-white/[0.06] text-zinc-200 text-xs font-mono flex items-center gap-1.5 transition cursor-pointer"
        >
          <RefreshCw className="h-3 w-3" aria-hidden="true" />
          <span className="hidden sm:inline">Sync</span>
        </button>
        <button
          type="button"
          onClick={onTogglePause}
          className={`lg:hidden h-8 px-2.5 rounded-lg text-xs font-medium border cursor-pointer ${
            isPaused
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
              : "border-white/10 bg-[#141416] text-zinc-200"
          }`}
        >
          {isPaused ? "Resume" : "Pause"}
        </button>
        <button
          type="button"
          onClick={onLogout}
          aria-label="Sign out"
          className="lg:hidden h-8 w-8 rounded-lg border border-white/[0.08] bg-[#141416] text-zinc-300 flex items-center justify-center"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}
