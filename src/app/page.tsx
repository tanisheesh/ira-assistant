"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  Bell,
  Brain,
  Check,
  Clock,
  LogOut,
  MessageSquare,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Send,
  Settings2,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { DashboardState, NavSection } from "@/components/DashboardTypes";
import { Ira3DModel } from "@/components/Ira3DModel";
import { LoginGate } from "@/components/LoginGate";
import {
  ActionDialog,
  ActionDialogConfig,
} from "@/components/ui/action-dialog";
import { SiteFooter } from "@/components/ui/site-footer";

interface WebReply {
  id: string;
  prompt: string;
  reply: string;
  latencyMs?: number;
  time: string;
}

function formatUptime(sec?: number): string {
  if (!sec || sec < 0) return "0m";
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  if (hrs >= 24) return `${Math.floor(hrs / 24)}d ${hrs % 24}h`;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m`;
}

function getTimeGreeting(): string {
  const hr = new Date().getHours();
  if (hr < 12) return "Good morning";
  if (hr < 17) return "Good afternoon";
  return "Good evening";
}

function renderMessageBody(raw: string) {
  return raw.split("\n").map((line, i) => {
    if (line.trim().startsWith(">")) {
      return (
        <div
          key={i}
          className="mt-2 pl-3 border-l-2 border-[#E8925A]/70 text-[11px] font-mono text-zinc-400"
        >
          {line.replace(/^>\s*/, "")}
        </div>
      );
    }
    return (
      <p key={i} className="leading-relaxed min-h-[1rem] break-words">
        {line}
      </p>
    );
  });
}

export default function IraAppPage() {
  const [authChecking, setAuthChecking] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [ownerEmail, setOwnerEmail] = useState<string | null>(null);

  const [data, setData] = useState<DashboardState | null>(null);
  const [section, setSection] = useState<NavSection>("overview");
  const [feedMode, setFeedMode] = useState<"reader" | "commands">("reader");
  const [firingId, setFiringId] = useState<string | null>(null);

  // Ask Ira bar
  const [promptInput, setPromptInput] = useState("");
  const [thinking, setThinking] = useState(false);
  const [webReplies, setWebReplies] = useState<WebReply[]>([]);

  // Chats search + pagination + contact sync
  const [chatQuery, setChatQuery] = useState("");
  const [chatTypeFilter, setChatTypeFilter] = useState<"all" | "groups" | "dms">(
    "all"
  );
  const [chatLimit, setChatLimit] = useState(25);
  const [contactsSyncing, setContactsSyncing] = useState(false);
  const [contactsNotice, setContactsNotice] = useState<string | null>(null);

  // Slide-over Full Chat Thread Drawer
  const [drawerChatId, setDrawerChatId] = useState<string | null>(null);
  const [drawerMessages, setDrawerMessages] = useState<
    Array<{ senderName: string; text: string; timestamp: string; fromMe: boolean }>
  >([]);
  const [drawerDossierDraft, setDrawerDossierDraft] = useState("");
  const [drawerLoading, setDrawerLoading] = useState(false);

  // Inline New Reminder & New Task forms
  const [newRemTask, setNewRemTask] = useState("");
  const [newRemTime, setNewRemTime] = useState("");
  const [newRemRec, setNewRemRec] = useState<"none" | "daily" | "weekdays" | "weekly">("none");
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [compacting, setCompacting] = useState(false);
  const [dialogConfig, setDialogConfig] = useState<ActionDialogConfig | null>(
    null
  );

  // Memory search + pagination + sync
  const [memFilter, setMemFilter] = useState<string>("all");
  const [memQuery, setMemQuery] = useState("");
  const [memLimit, setMemLimit] = useState(25);
  const [memKey, setMemKey] = useState("");
  const [memContent, setMemContent] = useState("");
  const [memCategory, setMemCategory] = useState<
    "owner_profile" | "people" | "chat_specific" | "general_notes"
  >("owner_profile");
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [txtUploading, setTxtUploading] = useState(false);

  // Setup: Voice DNA
  const [voiceDraft, setVoiceDraft] = useState("");
  const [voiceDirty, setVoiceDirty] = useState(false);
  const [sampleBatch, setSampleBatch] = useState("");
  const [voiceBusy, setVoiceBusy] = useState(false);

  const fetchDashboard = async () => {
    try {
      const res = await fetch("/api/dashboard");
      if (res.status === 401) {
        setAuthenticated(false);
        setOwnerEmail(null);
        return;
      }
      const json = await res.json();
      if (json.ok) {
        setData(json);
        if (!voiceDirty && json.persona?.voiceDna) {
          setVoiceDraft(json.persona.voiceDna);
        }
      }
    } catch {
      // ignore transient poll errors
    }
  };

  useEffect(() => {
    const check = async () => {
      try {
        const res = await fetch("/api/auth/me");
        const json = await res.json();
        if (json.authenticated) {
          setAuthenticated(true);
          setOwnerEmail(json.email || null);
        }
      } finally {
        setAuthChecking(false);
      }
    };
    check();
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    const initialTimer = setTimeout(() => {
      void fetchDashboard();
    }, 0);
    const t = setInterval(() => {
      void fetchDashboard();
    }, 6000);
    return () => {
      clearTimeout(initialTimer);
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticated]);

  const patchDashboard = async (
    type: string,
    extra: { id?: string; payload?: Record<string, unknown> } = {}
  ) => {
    await fetch("/api/dashboard", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type, ...extra }),
    });
    await fetchDashboard();
  };

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    setAuthenticated(false);
    setOwnerEmail(null);
    setData(null);
  };

  const handleAskIra = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = promptInput.trim();
    if (!raw || thinking) return;

    const assistantName = data?.config?.assistantName || "Ira";
    const fullText = new RegExp(`^[@/]?${assistantName}\\b`, "i").test(raw)
      ? raw
      : `${assistantName} ${raw}`;

    setPromptInput("");
    setThinking(true);
    try {
      const ownerJid = data?.workerStatus?.ownerJid || "web_console@local";
      const res = await fetch("/api/webhook", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chatId: ownerJid,
          chatName: "Private Console",
          isGroup: false,
          senderJid: ownerJid,
          senderName: data?.config?.ownerName || "Tanish",
          ownerJid,
          fromMe: true,
          text: fullText,
          mentionedJids: [],
          simulateOnly: true,
        }),
      });
      const json = await res.json();
      if (json.triggered && json.replyText) {
        setWebReplies((prev) => [
          {
            id: `w_${Date.now()}`,
            prompt: raw,
            reply: json.replyText,
            latencyMs: json.latencyMs,
            time: new Date().toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            }),
          },
          ...prev,
        ]);
      }
      await fetchDashboard();
    } finally {
      setThinking(false);
    }
  };

  const handleFireReminder = async (id: string) => {
    setFiringId(id);
    try {
      await fetch("/api/remind", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reminderId: id }),
      });
      await fetchDashboard();
    } finally {
      setFiringId(null);
    }
  };

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memKey.trim() || !memContent.trim()) return;
    await patchDashboard("add_memory", {
      payload: {
        category: memCategory,
        key: memKey.trim(),
        content: memContent.trim(),
      },
    });
    setMemKey("");
    setMemContent("");
  };

  const executeFullHistorySync = async () => {
    setSyncBusy(true);
    setSyncNotice(null);
    try {
      const res = await fetch("/api/dashboard", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "start_full_history_sync" }),
      });
      const json = await res.json();
      setSyncNotice(
        json.message || "Fresh QR requested — it will appear at the top in ~5s."
      );
      await fetchDashboard();
    } catch {
      setSyncNotice("Could not reach worker. Try again.");
    } finally {
      setSyncBusy(false);
    }
  };

  const handleStartFullHistorySync = () => {
    if (syncBusy) return;
    setDialogConfig({
      mode: "confirm",
      title: "Start Full A-to-Z History Sync?",
      description:
        "This generates a fresh WhatsApp QR code so your phone streams all past chats and saved contact names A-to-Z into Ira.",
      confirmLabel: "Generate Fresh QR",
      onConfirm: executeFullHistorySync,
    });
  };

  const handleUploadTxtExport = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setTxtUploading(true);
    setSyncNotice(null);
    try {
      const rawText = await file.text();
      const res = await fetch("/api/dashboard", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "import_chat_txt",
          payload: { chatName: file.name, rawText, isGroup: true },
        }),
      });
      const json = await res.json();
      setSyncNotice(
        json.ok
          ? `Imported "${file.name}": ${json.messagesParsed} msgs -> ${json.memoriesSaved} memories & ${json.styleSamplesAdded} style samples.`
          : json.error || "Import failed."
      );
      await fetchDashboard();
    } finally {
      setTxtUploading(false);
      e.target.value = "";
    }
  };

  const handleSaveVoice = async () => {
    setVoiceBusy(true);
    try {
      await patchDashboard("update_persona", {
        payload: { voiceDna: voiceDraft },
      });
      setVoiceDirty(false);
    } finally {
      setVoiceBusy(false);
    }
  };

  const handleSyncContacts = async () => {
    if (contactsSyncing) return;
    setContactsSyncing(true);
    setContactsNotice(null);
    try {
      const res = await fetch("/api/dashboard", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "sync_contacts" }),
      });
      const json = await res.json();
      if (json.ok) {
        setContactsNotice(
          `Synced ${json.savedPhonebookNames || 0} phonebook contacts (${json.chatsHealed || 0} chats updated)!`
        );
      } else {
        setContactsNotice(json.error || "Sync failed");
      }
      await fetchDashboard();
    } finally {
      setContactsSyncing(false);
    }
  };

  const handleRenameChat = (chatId: string, currentName: string) => {
    setDialogConfig({
      mode: "prompt",
      title: "Save contact name",
      description: "Update the saved display name for this chat across Ira.",
      initialValue: currentName,
      placeholder: "Contact name",
      confirmLabel: "Save Name",
      onConfirm: async (next) => {
        if (!next || next === currentName) return;
        await patchDashboard("rename_chat", {
          payload: { chatId, name: next },
        });
      },
    });
  };

  const handleOpenChatDrawer = async (chatId: string, existingDossier?: string) => {
    setDrawerChatId(chatId);
    setDrawerDossierDraft(existingDossier || "");
    setDrawerLoading(true);
    setDrawerMessages([]);
    try {
      const res = await fetch(
        `/api/dashboard?chatHistory=${encodeURIComponent(chatId)}`
      );
      const json = await res.json();
      if (json.ok) {
        setDrawerMessages(json.messages || []);
        if (json.meta?.historySummary) {
          setDrawerDossierDraft(json.meta.historySummary);
        }
      }
    } finally {
      setDrawerLoading(false);
    }
  };

  const handleSaveDrawerDossier = async () => {
    if (!drawerChatId) return;
    await patchDashboard("update_dossier", {
      payload: { chatId: drawerChatId, historySummary: drawerDossierDraft },
    });
  };

  const handleCreateReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRemTask.trim() || !newRemTime) return;
    await patchDashboard("create_reminder", {
      payload: {
        taskDescription: newRemTask.trim(),
        triggerAt: new Date(newRemTime).toISOString(),
        recurrence: newRemRec,
      },
    });
    setNewRemTask("");
    setNewRemTime("");
  };

  const handleEditReminder = (id: string, currentTask: string) => {
    setDialogConfig({
      mode: "prompt",
      title: "Edit reminder description",
      initialValue: currentTask,
      placeholder: "Reminder description",
      confirmLabel: "Update Reminder",
      onConfirm: async (nextTask) => {
        if (!nextTask || nextTask === currentTask) return;
        await patchDashboard("edit_reminder", {
          id,
          payload: { taskDescription: nextTask },
        });
      },
    });
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim()) return;
    await patchDashboard("add_task", {
      payload: { title: newTaskTitle.trim() },
    });
    setNewTaskTitle("");
  };

  const handleCompactMemories = async () => {
    if (compacting) return;
    setCompacting(true);
    try {
      const res = await fetch("/api/dashboard", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "compact_memories" }),
      });
      const json = await res.json();
      if (json.ok) {
        setSyncNotice(
          `Compacted memories: removed ${json.removed} duplicates (${json.before} → ${json.after}).`
        );
      }
      await fetchDashboard();
    } finally {
      setCompacting(false);
    }
  };

  const handleTrainSamples = async () => {
    if (!sampleBatch.trim()) return;
    setVoiceBusy(true);
    try {
      await patchDashboard("train_style_samples", {
        payload: { samplesText: sampleBatch },
      });
      setSampleBatch("");
      setVoiceDirty(false);
    } finally {
      setVoiceBusy(false);
    }
  };

  const allChats = useMemo(() => {
    return Object.values(data?.chatsMeta || {}).sort(
      (a, b) =>
        new Date(b.lastMessageAt || b.updatedAt).getTime() -
        new Date(a.lastMessageAt || a.updatedAt).getTime()
    );
  }, [data?.chatsMeta]);

  const filteredChats = useMemo(() => {
    const q = chatQuery.trim().toLowerCase();
    return allChats.filter((c) => {
      if (chatTypeFilter === "groups" && !c.isGroup) return false;
      if (chatTypeFilter === "dms" && c.isGroup) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.historySummary || "").toLowerCase().includes(q) ||
        (c.lastMessagePreview || "").toLowerCase().includes(q)
      );
    });
  }, [allChats, chatQuery, chatTypeFilter]);

  const filteredMemories = useMemo(() => {
    const q = memQuery.trim().toLowerCase();
    return (data?.memories || []).filter((m) => {
      if (memFilter !== "all" && m.category !== memFilter) return false;
      if (!q) return true;
      return (
        m.key.toLowerCase().includes(q) ||
        m.content.toLowerCase().includes(q) ||
        (m.personName || "").toLowerCase().includes(q)
      );
    });
  }, [data?.memories, memFilter, memQuery]);

  if (authChecking) {
    return (
      <div className="min-h-screen bg-[#0B0B0D] flex items-center justify-center">
        <div className="flex items-center gap-3 font-mono text-xs text-zinc-400">
          <span className="h-2 w-2 rounded-full bg-[#E8925A] animate-pulse" />
          <span>Loading Ira...</span>
        </div>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <LoginGate
        onAuthenticated={(email) => {
          setOwnerEmail(email);
          setAuthenticated(true);
        }}
      />
    );
  }

  const isPaused = Boolean(data?.settings?.paused);
  const isConnected = data?.workerStatus?.state === "connected";
  const iraMood = thinking
    ? "thinking"
    : isPaused
      ? "paused"
      : isConnected
        ? "online"
        : data?.workerStatus?.state === "qr_ready"
          ? "qr_ready"
          : "offline";

  const pendingReminders =
    data?.reminders.filter((r) => r.status === "pending") || [];
  const pendingTasks =
    data?.tasks.filter((t) => t.status === "pending") || [];

  const navItems: Array<{
    id: NavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: "overview", label: "Home", icon: Activity },
    {
      id: "chats",
      label: "Chats",
      icon: MessageSquare,
      badge: allChats.length || undefined,
    },
    {
      id: "reminders",
      label: "Reminders",
      icon: Bell,
      badge: pendingReminders.length || undefined,
    },
    {
      id: "memory",
      label: "Memory",
      icon: Brain,
      badge: data?.memories?.length || undefined,
    },
    { id: "setup", label: "Setup", icon: Settings2 },
  ];

  const sectionTitleMap: Record<NavSection, string> = {
    overview: "Overview",
    chats: "Synced Chats",
    reminders: "Reminders & Tasks",
    memory: "Long-Term Memory",
    setup: "Voice DNA & Shield",
  };

  return (
    <div className="min-h-screen lg:h-screen lg:overflow-hidden bg-[#0B0B0D] text-[#F4F4F5] flex flex-col lg:flex-row">
      {/* ============================================================
          DESKTOP FIXED NON-SCROLLING SIDEBAR (Fits 100% cleanly on every laptop!)
         ============================================================ */}
      <aside className="hidden lg:flex lg:flex-col lg:w-[260px] lg:h-screen lg:shrink-0 border-r border-white/[0.07] bg-[#0E0E11] p-4 justify-between overflow-hidden">
        <div className="space-y-4">
          {/* Real 360° Three.js GLB Model of Ira */}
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

          {/* Compact Identity + Kill Switch */}
          <div className="flex items-center justify-between px-1">
            <div>
              <div className="text-base font-bold tracking-tight text-white leading-none">
                Ira
              </div>
              <div className="text-[11px] font-mono text-zinc-500 mt-1">
                {data?.config?.ownerName || "Tanish"}&apos;s Assistant
              </div>
            </div>
            <button
              onClick={() =>
                patchDashboard("toggle_pause", {
                  payload: { paused: !isPaused },
                })
              }
              className={`h-7 px-2.5 rounded-lg text-[11px] font-medium flex items-center gap-1.5 border transition cursor-pointer ${
                isPaused
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                  : "border-white/10 bg-[#18181C] text-zinc-400 hover:text-white"
              }`}
            >
              {isPaused ? (
                <>
                  <Play className="h-3 w-3 fill-current" /> Resume
                </>
              ) : (
                <>
                  <Pause className="h-3 w-3" /> Pause
                </>
              )}
            </button>
          </div>

          {/* Clean Fixed Navigation */}
          <nav className="space-y-1 pt-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setSection(item.id)}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] transition cursor-pointer ${
                    active
                      ? "bg-white/[0.08] text-white font-semibold"
                      : "text-zinc-400 hover:text-white hover:bg-white/[0.04]"
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon
                      className={`h-4 w-4 ${
                        active ? "text-[#E8925A]" : "text-zinc-500"
                      }`}
                    />
                    <span>{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span
                      className={`text-[11px] font-mono px-1.5 py-0.5 rounded-md ${
                        active
                          ? "bg-[#E8925A]/15 text-[#E8925A]"
                          : "bg-white/[0.05] text-zinc-500"
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Pinned Bottom Account Row */}
        <div className="pt-3 border-t border-white/[0.07] flex items-center justify-between gap-2 px-1">
          <div className="min-w-0">
            <div className="text-xs font-medium text-zinc-200 truncate">
              {ownerEmail || "Owner"}
            </div>
            <div className="text-[10px] font-mono text-zinc-500 truncate">
              {data?.config?.groqModel || "gpt-oss-120b"}
            </div>
          </div>
          <button
            onClick={handleLogout}
            title="Sign out"
            className="p-2 rounded-lg text-zinc-500 hover:text-white hover:bg-white/[0.06] transition cursor-pointer shrink-0"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </aside>

      {/* ============================================================
          RIGHT WORKSPACE PANE (Sticky Top Bar + Independent Smooth Scroll)
         ============================================================ */}
      <div className="flex-1 min-w-0 flex flex-col lg:h-screen lg:overflow-hidden">
        {/* Sticky Top Bar (Desktop + Mobile) */}
        <header className="h-14 shrink-0 sticky top-0 z-30 bg-[#0B0B0D]/92 backdrop-blur-xl border-b border-white/[0.07] px-4 sm:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span
              className={`lg:hidden h-2 w-2 rounded-full shrink-0 ${
                isPaused
                  ? "bg-rose-400"
                  : isConnected
                    ? "bg-emerald-400"
                    : "bg-amber-400"
              }`}
            />
            <h2 className="text-sm sm:text-base font-semibold tracking-tight text-white truncate">
              {sectionTitleMap[section]}
            </h2>
            <span className="hidden sm:inline-flex items-center gap-1.5 font-mono text-[11px] text-zinc-400 bg-white/[0.04] border border-white/[0.07] px-2.5 py-1 rounded-full">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  isConnected ? "bg-emerald-400" : "bg-amber-400"
                }`}
              />
              {(data?.workerStatus?.totalMessagesRead ?? 0).toLocaleString()} msgs
              · {allChats.length} chats
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={fetchDashboard}
              className="h-8 px-2.5 rounded-lg border border-white/[0.08] bg-[#141416] hover:bg-white/[0.06] text-zinc-300 text-xs font-mono flex items-center gap-1.5 transition cursor-pointer"
            >
              <RefreshCw className="h-3 w-3" />
              <span className="hidden sm:inline">Sync</span>
            </button>
            <button
              onClick={() =>
                patchDashboard("toggle_pause", {
                  payload: { paused: !isPaused },
                })
              }
              className={`lg:hidden h-8 px-2.5 rounded-lg text-xs font-medium border cursor-pointer ${
                isPaused
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                  : "border-white/10 bg-[#141416] text-zinc-300"
              }`}
            >
              {isPaused ? "Resume" : "Pause"}
            </button>
            <button
              onClick={handleLogout}
              aria-label="Logout"
              className="lg:hidden h-8 w-8 rounded-lg border border-white/[0.08] bg-[#141416] text-zinc-400 flex items-center justify-center"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </header>

        {/* Independent Scrollable Content Body */}
        <main className="flex-1 lg:overflow-y-auto pb-24 lg:pb-10">
          <div className="max-w-4xl mx-auto px-4 sm:px-8 py-6 sm:py-8 space-y-7">
            {/* Live QR Banner (only when awaiting scan) */}
            {!isConnected &&
              data?.workerStatus?.state === "qr_ready" &&
              data.workerStatus.qrDataUrl && (
                <div className="rounded-2xl border border-[#E8925A]/30 bg-[#141416] p-5 flex flex-col sm:flex-row items-center gap-6">
                  <div className="bg-white p-3 rounded-xl shrink-0">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={data.workerStatus.qrDataUrl}
                      alt="WhatsApp QR Code"
                      className="w-44 h-44"
                    />
                  </div>
                  <div className="space-y-1.5 text-center sm:text-left">
                    <p className="font-mono text-[11px] uppercase tracking-wider text-[#E8925A]">
                      Link WhatsApp
                    </p>
                    <h3 className="text-xl font-bold text-white">
                      Scan once to connect Ira &amp; sync A-to-Z history
                    </h3>
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      WhatsApp → Linked Devices → Link a Device. Session &amp;
                      contact book persist automatically in Upstash Redis.
                    </p>
                  </div>
                </div>
              )}

            {/* ======================================================
                1. OVERVIEW
               ====================================================== */}
            {section === "overview" && (
              <div className="space-y-6">
                {/* Mobile Compact 3D Ira Greeting Card */}
                <div className="lg:hidden rounded-2xl border border-white/[0.08] bg-[#141416] p-4 flex items-center gap-4">
                  <Ira3DModel
                    variant="compact"
                    status={iraMood}
                    hideCaption
                    className="shrink-0"
                  />
                  <div className="min-w-0 space-y-1">
                    <p className="font-mono text-[10px] uppercase tracking-widest text-[#E8925A]">
                      {getTimeGreeting()}, {data?.config?.ownerName || "Tanish"}
                    </p>
                    <h1 className="text-xl font-bold tracking-tight text-white">
                      {isPaused
                        ? "Ira is paused"
                        : isConnected
                          ? "Ira is live on WhatsApp"
                          : "Ira is standing by"}
                    </h1>
                    <p className="font-mono text-[11px] text-zinc-400">
                      {data?.memories?.length || 0} memories ·{" "}
                      {pendingReminders.length} reminders
                    </p>
                  </div>
                </div>

                {/* Desktop Greeting + Clean 4-Metric Row */}
                <div className="hidden lg:block space-y-5">
                  <div>
                    <p className="font-mono text-xs uppercase tracking-widest text-[#E8925A]">
                      {getTimeGreeting()}, {data?.config?.ownerName || "Tanish"}
                    </p>
                    <h1 className="text-3xl font-bold tracking-tight text-white mt-1">
                      {isPaused
                        ? "Ira is currently paused."
                        : isConnected
                          ? "Ira is continuously reading & ready on WhatsApp."
                          : "Ira is standing by."}
                    </h1>
                  </div>

                  <div className="grid grid-cols-4 gap-3">
                    {[
                      [
                        "Messages Read",
                        (
                          data?.workerStatus?.totalMessagesRead ?? 0
                        ).toLocaleString(),
                      ],
                      ["Synced Chats", String(allChats.length)],
                      ["Memories", String(data?.memories?.length || 0)],
                      ["Pending Reminders", String(pendingReminders.length)],
                    ].map(([label, val]) => (
                      <div
                        key={label}
                        className="rounded-xl border border-white/[0.07] bg-[#141416] px-4 py-3.5"
                      >
                        <div className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                          {label}
                        </div>
                        <div className="text-2xl font-bold tracking-tight text-white mt-1">
                          {val}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Direct Private Ask Ira Bar */}
                <div className="space-y-3">
                  <form
                    onSubmit={handleAskIra}
                    className="flex items-center gap-2 rounded-xl bg-[#141416] border border-white/[0.09] focus-within:border-[#E8925A]/70 p-1.5 pl-4 transition"
                  >
                    <input
                      type="text"
                      value={promptInput}
                      onChange={(e) => setPromptInput(e.target.value)}
                      placeholder="Ask Ira privately (e.g. list reminders, show tasks, what did we plan...)"
                      className="flex-1 min-w-0 bg-transparent text-sm text-white placeholder-zinc-500 focus:outline-none py-2"
                    />
                    <button
                      type="submit"
                      disabled={thinking || !promptInput.trim()}
                      className="rounded-lg bg-white hover:bg-[#E8925A] text-[#0B0B0D] font-semibold text-xs px-4 py-2 flex items-center gap-1.5 disabled:opacity-35 transition cursor-pointer shrink-0"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>{thinking ? "..." : "Ask"}</span>
                    </button>
                  </form>

                  {webReplies.length > 0 && (
                    <div className="space-y-2.5">
                      {webReplies.slice(0, 3).map((w) => (
                        <div
                          key={w.id}
                          className="rounded-xl bg-[#141416] border border-white/[0.07] p-4 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs text-zinc-400">
                            <span className="truncate">You: {w.prompt}</span>
                            <span className="font-mono text-[10px] shrink-0">
                              {w.latencyMs ? `${w.latencyMs}ms · ` : ""}
                              {w.time}
                            </span>
                          </div>
                          <div className="text-sm text-zinc-100">
                            {renderMessageBody(w.reply)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Live Chat Stream vs Ira Replies */}
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setFeedMode("reader")}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer flex items-center gap-2 ${
                        feedMode === "reader"
                          ? "bg-white text-[#0B0B0D]"
                          : "bg-[#141416] text-zinc-400 hover:text-white border border-white/[0.07]"
                      }`}
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                      Live Stream ({data?.liveFeed?.length || 0})
                    </button>
                    <button
                      onClick={() => setFeedMode("commands")}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
                        feedMode === "commands"
                          ? "bg-white text-[#0B0B0D]"
                          : "bg-[#141416] text-zinc-400 hover:text-white border border-white/[0.07]"
                      }`}
                    >
                      Ira Replies ({data?.logs?.length || 0})
                    </button>
                  </div>

                  {feedMode === "reader" ? (
                    !data?.liveFeed || data.liveFeed.length === 0 ? (
                      <div className="rounded-xl border border-white/[0.07] bg-[#141416] p-6 text-sm text-zinc-400">
                        Listening continuously across your WhatsApp chats. New
                        messages appear here automatically.
                      </div>
                    ) : (
                      <div className="rounded-xl border border-white/[0.07] bg-[#141416] divide-y divide-white/[0.06]">
                        {data.liveFeed.slice(0, 25).map((item) => (
                          <div key={item.id} className="px-4 py-3 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0 text-xs">
                                <span
                                  className={`font-semibold shrink-0 ${
                                    item.fromMe
                                      ? "text-[#E8925A]"
                                      : "text-emerald-400"
                                  }`}
                                >
                                  {item.fromMe ? "You" : item.senderName}
                                </span>
                                <span className="text-zinc-500 shrink-0">in</span>
                                <span className="font-medium text-zinc-200 truncate">
                                  {item.chatName}
                                </span>
                              </div>
                              <span className="font-mono text-[10px] text-zinc-500 shrink-0">
                                {new Date(item.timestamp).toLocaleTimeString(
                                  [],
                                  { hour: "2-digit", minute: "2-digit" }
                                )}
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
                    <div className="rounded-xl border border-white/[0.07] bg-[#141416] p-6 space-y-1.5">
                      <p className="text-sm font-semibold text-white">
                        No Ira commands triggered yet
                      </p>
                      <p className="text-xs text-zinc-400">
                        Type{" "}
                        <span className="font-mono text-[#E8925A]">
                          ira remind @name at 2pm...
                        </span>{" "}
                        in any WhatsApp group or DM.
                      </p>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-white/[0.07] bg-[#141416] divide-y divide-white/[0.06]">
                      {data.logs.slice(0, 20).map((log) => (
                        <div key={log.id} className="p-4 space-y-2">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-2 text-xs">
                              <span className="font-mono text-[10px] uppercase tracking-wider text-[#E8925A]">
                                {log.type.replace("_", " ")}
                              </span>
                              <span className="text-zinc-600">·</span>
                              <span className="font-medium text-white">
                                {log.chatName || log.chatId}
                              </span>
                            </div>
                            <span className="font-mono text-[10px] text-zinc-500">
                              {log.modelUsed ? `${log.modelUsed} · ` : ""}
                              {log.latencyMs ? `${log.latencyMs}ms · ` : ""}
                              {new Date(log.timestamp).toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                          </div>
                          {log.input && (
                            <p className="text-xs text-zinc-400">
                              &ldquo;{log.input}&rdquo;
                            </p>
                          )}
                          <div className="text-[13px] text-zinc-200 pl-3 border-l border-white/10">
                            {renderMessageBody(log.output)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ======================================================
                2. CHATS DIRECTORY
               ====================================================== */}
            {section === "chats" && (
              <div className="space-y-5">
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <div className="flex-1 flex items-center gap-2 rounded-xl bg-[#141416] border border-white/[0.08] px-3.5 py-2.5">
                    <Search className="h-4 w-4 text-zinc-500 shrink-0" />
                    <input
                      type="text"
                      value={chatQuery}
                      onChange={(e) => {
                        setChatQuery(e.target.value);
                        setChatLimit(25);
                      }}
                      placeholder="Search chats, saved contacts, or history..."
                      className="flex-1 bg-transparent text-sm text-white placeholder-zinc-500 focus:outline-none"
                    />
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {(["all", "groups", "dms"] as const).map((f) => (
                      <button
                        key={f}
                        onClick={() => {
                          setChatTypeFilter(f);
                          setChatLimit(25);
                        }}
                        className={`px-3.5 py-2 rounded-xl text-xs font-medium capitalize cursor-pointer transition ${
                          chatTypeFilter === f
                            ? "bg-white text-[#0B0B0D]"
                            : "bg-[#141416] text-zinc-400 border border-white/[0.07]"
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                    <button
                      disabled={contactsSyncing}
                      onClick={handleSyncContacts}
                      className="px-3 py-2 rounded-xl text-xs font-mono border border-[#E8925A]/40 bg-[#E8925A]/10 text-[#E8925A] hover:bg-[#E8925A]/20 flex items-center gap-1.5 cursor-pointer transition disabled:opacity-40"
                    >
                      <RefreshCw
                        className={`h-3 w-3 ${contactsSyncing ? "animate-spin" : ""}`}
                      />
                      <span>{contactsSyncing ? "Syncing..." : "Sync Contacts"}</span>
                    </button>
                  </div>
                </div>

                {contactsNotice && (
                  <p className="text-xs text-emerald-300 font-mono">
                    {contactsNotice}
                  </p>
                )}

                <div className="rounded-xl border border-white/[0.07] bg-[#141416] divide-y divide-white/[0.06]">
                  {filteredChats.slice(0, chatLimit).map((chat) => (
                    <div
                      key={chat.chatId}
                      className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <button
                            type="button"
                            onClick={() =>
                              handleOpenChatDrawer(chat.chatId, chat.historySummary)
                            }
                            className="text-sm font-semibold text-white hover:text-[#E8925A] truncate transition cursor-pointer text-left"
                          >
                            {chat.name}
                          </button>
                          {!chat.isGroup && (
                            <button
                              type="button"
                              title="Rename contact"
                              onClick={() =>
                                handleRenameChat(chat.chatId, chat.name)
                              }
                              className="p-1 rounded text-zinc-500 hover:text-[#E8925A] transition cursor-pointer"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                          )}
                          <span className="font-mono text-[10px] text-zinc-500">
                            {chat.isGroup ? "Group" : "DM"}
                          </span>
                          {chat.messageCount ? (
                            <span className="font-mono text-[10px] text-[#E8925A]">
                              · {chat.messageCount} msgs
                            </span>
                          ) : null}
                          {chat.historySummary && (
                            <span className="font-mono text-[10px] text-emerald-400">
                              · Dossier
                            </span>
                          )}
                        </div>
                        {chat.historySummary ? (
                          <p className="text-xs text-zinc-400 leading-relaxed">
                            {chat.historySummary}
                          </p>
                        ) : chat.lastMessagePreview ? (
                          <p className="text-xs text-zinc-500 truncate">
                            {chat.lastSenderName
                              ? `${chat.lastSenderName}: `
                              : ""}
                            {chat.lastMessagePreview}
                          </p>
                        ) : null}
                      </div>

                      <select
                        value={chat.tone}
                        onChange={(e) =>
                          patchDashboard("set_chat_tone", {
                            payload: {
                              chatId: chat.chatId,
                              tone: e.target.value,
                            },
                          })
                        }
                        className="rounded-lg bg-[#0B0B0D] border border-white/10 px-2.5 py-1.5 text-xs text-zinc-200 shrink-0 self-start"
                      >
                        <option value="auto">Auto tone</option>
                        <option value="casual">Casual Hinglish</option>
                        <option value="professional">Professional</option>
                      </select>
                    </div>
                  ))}
                </div>

                {filteredChats.length > chatLimit && (
                  <button
                    onClick={() => setChatLimit((n) => n + 30)}
                    className="w-full py-2.5 rounded-xl border border-white/[0.08] bg-[#141416] hover:border-[#E8925A]/50 text-xs font-mono text-zinc-200 transition cursor-pointer"
                  >
                    Load more ({filteredChats.length - chatLimit} remaining)
                  </button>
                )}
              </div>
            )}

            {/* ======================================================
                3. REMINDERS & TASKS
               ====================================================== */}
            {section === "reminders" && (
              <div className="space-y-8">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-mono text-xs uppercase tracking-wider text-zinc-400">
                      Scheduled Reminders ({pendingReminders.length} pending)
                    </h3>
                  </div>

                  {/* Inline Create Reminder Form */}
                  <form
                    onSubmit={handleCreateReminder}
                    className="rounded-xl border border-white/[0.08] bg-[#141416] p-3 grid grid-cols-1 sm:grid-cols-12 gap-2"
                  >
                    <input
                      type="text"
                      value={newRemTask}
                      onChange={(e) => setNewRemTask(e.target.value)}
                      placeholder="New personal reminder..."
                      className="sm:col-span-5 rounded-lg bg-[#0B0B0D] border border-white/10 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-[#E8925A]"
                    />
                    <input
                      type="datetime-local"
                      value={newRemTime}
                      onChange={(e) => setNewRemTime(e.target.value)}
                      className="sm:col-span-3 rounded-lg bg-[#0B0B0D] border border-white/10 px-2.5 py-2 text-xs text-zinc-200 focus:outline-none focus:border-[#E8925A]"
                    />
                    <select
                      value={newRemRec}
                      onChange={(e) =>
                        setNewRemRec(
                          e.target.value as "none" | "daily" | "weekdays" | "weekly"
                        )
                      }
                      className="sm:col-span-2 rounded-lg bg-[#0B0B0D] border border-white/10 px-2 py-2 text-xs text-zinc-200"
                    >
                      <option value="none">Once</option>
                      <option value="daily">Daily</option>
                      <option value="weekdays">Weekdays</option>
                      <option value="weekly">Weekly</option>
                    </select>
                    <button
                      type="submit"
                      className="sm:col-span-2 rounded-lg bg-white hover:bg-[#E8925A] text-[#0B0B0D] font-semibold text-xs py-2 px-3 flex items-center justify-center gap-1 transition cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add
                    </button>
                  </form>

                  {!data?.reminders || data.reminders.length === 0 ? (
                    <div className="rounded-xl border border-white/[0.07] bg-[#141416] p-6 text-center space-y-1">
                      <p className="text-sm font-semibold text-white">
                        No reminders scheduled
                      </p>
                      <p className="text-xs text-zinc-400">
                        Type{" "}
                        <code className="font-mono text-[#E8925A]">
                          ira remind @name at 2pm...
                        </code>{" "}
                        on WhatsApp.
                      </p>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-white/[0.07] bg-[#141416] divide-y divide-white/[0.06]">
                      {data.reminders.map((r) => (
                        <div
                          key={r.id}
                          className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap font-mono text-[11px]">
                              <span
                                className={
                                  r.status === "pending"
                                    ? "text-[#E8925A]"
                                    : r.status === "sent"
                                      ? "text-emerald-400"
                                      : "text-zinc-500"
                                }
                              >
                                {r.status.toUpperCase()}
                              </span>
                              <span className="text-zinc-600">·</span>
                              <span className="text-zinc-200 flex items-center gap-1">
                                <Clock className="h-3 w-3 text-zinc-500" />
                                {new Date(r.triggerAt).toLocaleString("en-IN", {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                  day: "numeric",
                                  month: "short",
                                })}
                              </span>
                              {r.recurrence && r.recurrence !== "none" && (
                                <span className="inline-flex items-center gap-1 text-[#E8925A] bg-[#E8925A]/10 px-2 py-0.5 rounded-full">
                                  <Repeat className="h-2.5 w-2.5" />{" "}
                                  {r.recurrence}
                                </span>
                              )}
                              {r.watchForReplyFromJid && (
                                <span className="inline-flex items-center gap-1 text-sky-300 bg-sky-500/15 px-2 py-0.5 rounded-full">
                                  🎯 Auto-cancels on{" "}
                                  {r.watchForReplyFromName || "reply"}
                                </span>
                              )}
                              {r.targetChatName && (
                                <span className="text-zinc-500">
                                  → {r.targetChatName}
                                </span>
                              )}
                            </div>
                            <div className="text-sm font-semibold text-white">
                              {r.taskDescription}
                            </div>
                            <p className="text-xs text-zinc-400">
                              {r.reminderMessage}
                            </p>
                          </div>

                          {r.status === "pending" && (
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                onClick={() =>
                                  handleEditReminder(r.id, r.taskDescription)
                                }
                                title="Edit reminder"
                                className="rounded-lg border border-white/10 text-zinc-400 hover:text-white p-1.5 transition cursor-pointer"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                disabled={firingId === r.id}
                                onClick={() => handleFireReminder(r.id)}
                                className="rounded-lg bg-white hover:bg-[#E8925A] text-[#0B0B0D] text-xs font-semibold px-3 py-1.5 transition cursor-pointer"
                              >
                                {firingId === r.id ? "..." : "Send now"}
                              </button>
                              <button
                                onClick={() =>
                                  patchDashboard("cancel_reminder", {
                                    id: r.id,
                                  })
                                }
                                className="rounded-lg border border-white/10 text-zinc-400 hover:text-rose-300 text-xs px-3 py-1.5 transition cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Master Task List */}
                <div className="space-y-3">
                  <h3 className="font-mono text-xs uppercase tracking-wider text-zinc-400">
                    Master Task List ({pendingTasks.length} open)
                  </h3>
                  <form
                    onSubmit={handleCreateTask}
                    className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-[#141416] p-2 pl-3.5"
                  >
                    <input
                      type="text"
                      value={newTaskTitle}
                      onChange={(e) => setNewTaskTitle(e.target.value)}
                      placeholder="Add a task to Master Task List..."
                      className="flex-1 bg-transparent text-xs text-white placeholder-zinc-500 focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-white hover:bg-[#E8925A] text-[#0B0B0D] font-semibold text-xs px-3 py-1.5 flex items-center gap-1 transition cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add
                    </button>
                  </form>
                  {!data?.tasks || data.tasks.length === 0 ? (
                    <div className="rounded-xl border border-white/[0.07] bg-[#141416] p-5 text-xs text-zinc-400">
                      No tasks yet. Type{" "}
                      <code className="font-mono text-[#E8925A]">
                        ira add task ...
                      </code>{" "}
                      in any chat.
                    </div>
                  ) : (
                    <div className="rounded-xl border border-white/[0.07] bg-[#141416] divide-y divide-white/[0.06]">
                      {data.tasks.map((t) => (
                        <div
                          key={t.id}
                          className="px-4 py-3.5 flex items-center justify-between gap-3"
                        >
                          <button
                            onClick={() =>
                              patchDashboard("toggle_task", { id: t.id })
                            }
                            className="flex items-start gap-3 text-left flex-1 cursor-pointer"
                          >
                            <span
                              className={`mt-0.5 h-4 w-4 rounded border flex items-center justify-center shrink-0 ${
                                t.status === "done"
                                  ? "bg-[#E8925A] border-[#E8925A] text-[#0B0B0D]"
                                  : "border-white/25"
                              }`}
                            >
                              {t.status === "done" && (
                                <Check className="h-3 w-3" />
                              )}
                            </span>
                            <div>
                              <p
                                className={`text-sm ${
                                  t.status === "done"
                                    ? "line-through text-zinc-500"
                                    : "text-white"
                                }`}
                              >
                                {t.title}
                              </p>
                              {(t.assigneeName || t.chatName) && (
                                <div className="text-[11px] font-mono text-zinc-500 mt-0.5">
                                  {t.assigneeName && (
                                    <span className="text-[#E8925A] mr-2">
                                      @{t.assigneeName}
                                    </span>
                                  )}
                                  {t.chatName}
                                </div>
                              )}
                            </div>
                          </button>
                          <button
                            onClick={() =>
                              patchDashboard("delete_task", { id: t.id })
                            }
                            className="p-2 text-zinc-500 hover:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Group Expense / Split Ledger */}
                <div className="space-y-3">
                  <h3 className="font-mono text-xs uppercase tracking-wider text-zinc-400">
                    Open Splits &amp; Expenses (
                    {(data?.expenses || []).filter((e) => e.status === "open").length}{" "}
                    open)
                  </h3>
                  {(data?.expenses || []).filter((e) => e.status === "open")
                    .length === 0 ? (
                    <div className="rounded-xl border border-white/[0.07] bg-[#141416] p-5 text-xs text-zinc-400">
                      No open splits. Type{" "}
                      <code className="font-mono text-[#E8925A]">
                        ira note 335 printing bill split with @Name
                      </code>{" "}
                      on WhatsApp.
                    </div>
                  ) : (
                    <div className="rounded-xl border border-white/[0.07] bg-[#141416] divide-y divide-white/[0.06]">
                      {(data?.expenses || [])
                        .filter((e) => e.status === "open")
                        .map((e) => (
                          <div
                            key={e.id}
                            className="px-4 py-3.5 flex items-center justify-between gap-3"
                          >
                            <div>
                              <div className="text-sm font-semibold text-white">
                                ₹{e.amount} · {e.personName}
                              </div>
                              <div className="text-xs text-zinc-400">
                                {e.description} ({e.direction.replace(/_/g, " ")})
                              </div>
                            </div>
                            <button
                              onClick={() =>
                                patchDashboard("settle_expense", { id: e.id })
                              }
                              className="rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/25 text-xs font-medium px-3 py-1.5 cursor-pointer"
                            >
                              Settle
                            </button>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ======================================================
                4. MEMORY VAULT
               ====================================================== */}
            {section === "memory" && (
              <div className="space-y-5">
                {/* A-to-Z History Sync Bar */}
                <div className="rounded-xl border border-white/[0.08] bg-[#141416] p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="font-mono text-[11px] uppercase tracking-wider text-[#E8925A]">
                        A-to-Z History Sync ·{" "}
                        {data?.historySync?.phase || "ready"}
                      </div>
                      <p className="text-xs text-zinc-400">
                        {data?.historySync?.totalMessagesReceived
                          ? `${data.historySync.totalMessagesReceived.toLocaleString()} historical msgs · ${data.historySync.chatsDigested} chats digested · ${data.historySync.memoriesExtracted} memories`
                          : "Sync all past WhatsApp chats & phonebook names or import a .txt export."}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        disabled={compacting}
                        onClick={handleCompactMemories}
                        className="rounded-lg border border-white/10 bg-[#0B0B0D] hover:border-[#E8925A]/50 text-zinc-200 text-xs px-3 py-2 transition cursor-pointer disabled:opacity-40"
                      >
                        {compacting ? "Compacting..." : "Compact Duplicates"}
                      </button>
                      <button
                        disabled={syncBusy}
                        onClick={handleStartFullHistorySync}
                        className="rounded-lg bg-white hover:bg-[#E8925A] disabled:opacity-40 text-[#0B0B0D] font-semibold text-xs px-3 py-2 flex items-center gap-1.5 transition cursor-pointer"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${syncBusy ? "animate-spin" : ""}`}
                        />
                        <span>Re-sync A-to-Z</span>
                      </button>
                      <label className="rounded-lg border border-white/10 bg-[#0B0B0D] text-zinc-200 text-xs px-3 py-2 flex items-center gap-1.5 cursor-pointer">
                        <Upload className="h-3.5 w-3.5 text-[#E8925A]" />
                        <span>{txtUploading ? "..." : "Import .txt"}</span>
                        <input
                          type="file"
                          accept=".txt"
                          disabled={txtUploading}
                          onChange={handleUploadTxtExport}
                          className="hidden"
                        />
                      </label>
                    </div>
                  </div>
                  {syncNotice && (
                    <p className="text-xs text-emerald-300">{syncNotice}</p>
                  )}
                </div>

                {/* Add Memory */}
                <form
                  onSubmit={handleAddMemory}
                  className="rounded-xl border border-white/[0.08] bg-[#141416] p-3.5 grid grid-cols-1 sm:grid-cols-12 gap-2.5"
                >
                  <select
                    value={memCategory}
                    onChange={(e) =>
                      setMemCategory(
                        e.target.value as
                          | "owner_profile"
                          | "people"
                          | "chat_specific"
                          | "general_notes"
                      )
                    }
                    className="sm:col-span-3 rounded-lg bg-[#0B0B0D] border border-white/10 px-2.5 py-2 text-xs text-white"
                  >
                    <option value="owner_profile">Owner</option>
                    <option value="people">People</option>
                    <option value="chat_specific">Chat</option>
                    <option value="general_notes">Note</option>
                  </select>
                  <input
                    type="text"
                    value={memKey}
                    onChange={(e) => setMemKey(e.target.value)}
                    placeholder="Label"
                    className="sm:col-span-3 rounded-lg bg-[#0B0B0D] border border-white/10 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-[#E8925A]"
                  />
                  <input
                    type="text"
                    value={memContent}
                    onChange={(e) => setMemContent(e.target.value)}
                    placeholder="Fact to remember..."
                    className="sm:col-span-4 rounded-lg bg-[#0B0B0D] border border-white/10 px-3 py-2 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-[#E8925A]"
                  />
                  <button
                    type="submit"
                    className="sm:col-span-2 rounded-lg bg-white hover:bg-[#E8925A] text-[#0B0B0D] font-semibold text-xs py-2 px-3 flex items-center justify-center gap-1 transition cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" /> Save
                  </button>
                </form>

                {/* Search + Filter */}
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <div className="flex-1 flex items-center gap-2 rounded-xl bg-[#141416] border border-white/[0.08] px-3.5 py-2.5">
                    <Search className="h-4 w-4 text-zinc-500 shrink-0" />
                    <input
                      type="text"
                      value={memQuery}
                      onChange={(e) => {
                        setMemQuery(e.target.value);
                        setMemLimit(25);
                      }}
                      placeholder={`Search ${data?.memories?.length || 0} memories...`}
                      className="flex-1 bg-transparent text-sm text-white placeholder-zinc-500 focus:outline-none"
                    />
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {[
                      ["all", "All"],
                      ["owner_profile", "Owner"],
                      ["people", "People"],
                      ["chat_specific", "Chats"],
                      ["general_notes", "Notes"],
                    ].map(([val, label]) => (
                      <button
                        key={val}
                        onClick={() => {
                          setMemFilter(val);
                          setMemLimit(25);
                        }}
                        className={`px-3 py-2 rounded-xl text-xs font-medium transition cursor-pointer ${
                          memFilter === val
                            ? "bg-white text-[#0B0B0D]"
                            : "bg-[#141416] text-zinc-400 border border-white/[0.07]"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-white/[0.07] bg-[#141416] divide-y divide-white/[0.06]">
                  {filteredMemories.slice(0, memLimit).map((m) => (
                    <div
                      key={m.id}
                      className="px-4 py-3.5 flex items-start justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-wider">
                          <span className="text-[#E8925A]">
                            {m.category.replace("_", " ")}
                          </span>
                          <span className="text-zinc-600">·</span>
                          <span className="text-zinc-500">
                            {m.source === "auto" ? "Auto" : "Saved"}
                          </span>
                        </div>
                        <div className="text-sm font-semibold text-white break-words">
                          {m.key}
                          {m.personName ? ` — ${m.personName}` : ""}
                        </div>
                        <p className="text-xs text-zinc-400 leading-relaxed break-words">
                          {m.content}
                        </p>
                      </div>
                      <button
                        onClick={() =>
                          patchDashboard("delete_memory", { id: m.id })
                        }
                        className="p-2 text-zinc-500 hover:text-rose-400 shrink-0 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>

                {filteredMemories.length > memLimit && (
                  <button
                    onClick={() => setMemLimit((n) => n + 35)}
                    className="w-full py-2.5 rounded-xl border border-white/[0.08] bg-[#141416] hover:border-[#E8925A]/50 text-xs font-mono text-zinc-200 transition cursor-pointer"
                  >
                    Load more ({filteredMemories.length - memLimit} remaining)
                  </button>
                )}
              </div>
            )}

            {/* ======================================================
                5. SETUP (VOICE DNA + ANTI-BAN SHIELD)
               ====================================================== */}
            {section === "setup" && (
              <div className="space-y-6">
                {/* Focus Mode & Daily Morning Brief Controls */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="rounded-xl border border-white/[0.08] bg-[#141416] p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <h3 className="text-sm font-bold text-white">
                          Focus / Exam Mode
                        </h3>
                        <p className="text-xs text-zinc-400 mt-0.5">
                          Collects urgent DMs &amp; @mentions silently while you focus.
                        </p>
                      </div>
                      <button
                        onClick={() =>
                          patchDashboard("toggle_focus", {
                            payload: {
                              active: !data?.focusMode?.active,
                              durationMinutes: 120,
                              reason: "focusing",
                              autoReplyInDms: false,
                            },
                          })
                        }
                        className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                          data?.focusMode?.active
                            ? "bg-[#E8925A] text-[#0B0B0D]"
                            : "bg-white/[0.07] text-zinc-200 hover:bg-white/[0.12]"
                        }`}
                      >
                        {data?.focusMode?.active ? "ON (2h)" : "Turn ON"}
                      </button>
                    </div>
                    {(data?.missedPings?.length || 0) > 0 && (
                      <p className="font-mono text-[11px] text-[#E8925A]">
                        {data?.missedPings?.length} missed ping(s) collected
                      </p>
                    )}
                  </div>

                  <div className="rounded-xl border border-white/[0.08] bg-[#141416] p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <h3 className="text-sm font-bold text-white">
                          Daily Morning Brief
                        </h3>
                        <p className="text-xs text-zinc-400 mt-0.5">
                          Auto-sent to your Self-Chat at{" "}
                          {String(data?.morningBrief?.hour ?? 8).padStart(2, "0")}:
                          {String(data?.morningBrief?.minute ?? 30).padStart(2, "0")}{" "}
                          IST
                        </p>
                      </div>
                      <button
                        onClick={() =>
                          patchDashboard("update_morning_brief", {
                            payload: {
                              enabled: !(data?.morningBrief?.enabled ?? true),
                            },
                          })
                        }
                        className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                          (data?.morningBrief?.enabled ?? true)
                            ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                            : "bg-white/[0.07] text-zinc-400"
                        }`}
                      >
                        {(data?.morningBrief?.enabled ?? true) ? "Enabled" : "Off"}
                      </button>
                    </div>
                    <p className="font-mono text-[10px] text-zinc-500">
                      Voice Notes (Whisper) · Vision · Follow-Up Radar · GitHub PRs{" "}
                      {data?.config?.githubConfigured ? "ON" : "—"}
                    </p>
                  </div>
                </div>

                <div className="rounded-xl border border-white/[0.08] bg-[#141416] p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-base font-bold text-white">
                        {data?.config?.ownerName || "Tanish"}&apos;s Voice DNA
                      </h3>
                      <p className="font-mono text-[11px] text-zinc-500 mt-0.5">
                        {data?.persona?.styleSamples?.length || 0} / 80 real
                        WhatsApp samples learned
                      </p>
                    </div>
                    <select
                      value={data?.persona?.defaultTone || "casual"}
                      onChange={(e) =>
                        patchDashboard("update_persona", {
                          payload: { defaultTone: e.target.value },
                        })
                      }
                      className="rounded-lg bg-[#0B0B0D] border border-white/10 px-3 py-1.5 text-xs text-zinc-200"
                    >
                      <option value="casual">Default: Casual Hinglish</option>
                      <option value="professional">Default: Professional</option>
                    </select>
                  </div>

                  <textarea
                    rows={4}
                    value={voiceDraft}
                    onChange={(e) => {
                      setVoiceDraft(e.target.value);
                      setVoiceDirty(true);
                    }}
                    className="w-full rounded-xl bg-[#0B0B0D] border border-white/10 p-3.5 text-sm text-zinc-100 leading-relaxed focus:outline-none focus:border-[#E8925A]"
                  />

                  <div className="flex items-center justify-end gap-2">
                    <button
                      disabled={voiceBusy}
                      onClick={() => patchDashboard("reanalyze_style")}
                      className="text-xs font-mono text-zinc-400 hover:text-white px-3 py-1.5 cursor-pointer"
                    >
                      Re-analyze
                    </button>
                    <button
                      disabled={voiceBusy || !voiceDirty}
                      onClick={handleSaveVoice}
                      className="rounded-lg bg-white hover:bg-[#E8925A] disabled:opacity-30 text-[#0B0B0D] text-xs font-semibold px-4 py-1.5 cursor-pointer"
                    >
                      Save DNA
                    </button>
                  </div>

                  <div className="pt-4 border-t border-white/[0.07] space-y-2.5">
                    <textarea
                      rows={3}
                      value={sampleBatch}
                      onChange={(e) => setSampleBatch(e.target.value)}
                      placeholder="Paste 5-10 of your own WhatsApp texts (one per line) to train Ira faster..."
                      className="w-full rounded-xl bg-[#0B0B0D] border border-white/10 p-3 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-[#E8925A]"
                    />
                    <button
                      disabled={voiceBusy || !sampleBatch.trim()}
                      onClick={handleTrainSamples}
                      className="rounded-lg bg-white hover:bg-[#E8925A] disabled:opacity-30 text-[#0B0B0D] font-semibold text-xs px-4 py-2 transition cursor-pointer"
                    >
                      {voiceBusy ? "Analyzing..." : "Train on samples"}
                    </button>
                  </div>
                </div>

                {/* Anti-Ban Shield */}
                <div className="rounded-xl border border-white/[0.08] bg-[#141416] p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-bold text-white">
                      6-Layer Anti-Ban Shield
                    </h3>
                    <span className="font-mono text-xs text-emerald-400">
                      {data?.antiBan?.sentLastMinute ?? 0}/
                      {data?.antiBan?.maxPerMinute ?? 6} min ·{" "}
                      {data?.antiBan?.sentLastHour ?? 0}/
                      {data?.antiBan?.maxPerHour ?? 40} hr
                    </span>
                  </div>

                  <div className="divide-y divide-white/[0.06] text-xs">
                    {[
                      [
                        "Linked Account",
                        `${data?.workerStatus?.ownerName || "—"} (${data?.workerStatus?.ownerJid?.split("@")[0] || "offline"})`,
                      ],
                      [
                        "Browser Fingerprint",
                        "Ubuntu Chrome (Stealth, zero bot metadata)",
                      ],
                      [
                        "Human Pacing",
                        "Reading pause + typing indicator + staggered reminders",
                      ],
                      [
                        "Velocity Cap",
                        "6 msgs/min · 40 msgs/hr · 3s per-chat cooldown",
                      ],
                      [
                        "Single-Instance Lock",
                        data?.antiBan?.workerLockOwner || "Dedicated Render",
                      ],
                    ].map(([k, v]) => (
                      <div
                        key={k}
                        className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1"
                      >
                        <span className="text-zinc-200 font-medium">{k}</span>
                        <span className="font-mono text-zinc-400 break-all">
                          {v}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            <SiteFooter apiDocsHref="/api-docs" className="mt-10 px-0" />
          </div>
        </main>
      </div>

      <ActionDialog
        config={dialogConfig}
        onClose={() => setDialogConfig(null)}
      />

      {/* ============================================================
          SLIDE-OVER FULL CHAT THREAD & DOSSIER DRAWER
         ============================================================ */}
      {drawerChatId && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex justify-end">
          <div className="w-full max-w-lg bg-[#0E0E11] border-l border-white/[0.08] h-full flex flex-col">
            <div className="h-14 px-5 border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="text-sm font-bold text-white truncate">
                  {data?.chatsMeta?.[drawerChatId]?.name || drawerChatId}
                </div>
                <div className="font-mono text-[10px] text-zinc-500">
                  Last {drawerMessages.length} synced messages &amp; dossier
                </div>
              </div>
              <button
                onClick={() => setDrawerChatId(null)}
                className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-4 border-b border-white/[0.08] space-y-2 shrink-0 bg-[#141416]">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] uppercase tracking-wider text-[#E8925A]">
                  A-to-Z Chat Dossier (Editable)
                </span>
                <button
                  onClick={handleSaveDrawerDossier}
                  className="text-[11px] font-semibold bg-white hover:bg-[#E8925A] text-[#0B0B0D] px-2.5 py-1 rounded-md cursor-pointer"
                >
                  Save Dossier
                </button>
              </div>
              <textarea
                rows={3}
                value={drawerDossierDraft}
                onChange={(e) => setDrawerDossierDraft(e.target.value)}
                placeholder="No dossier yet — Ira writes this automatically as messages arrive, or add notes here..."
                className="w-full rounded-lg bg-[#0B0B0D] border border-white/10 p-2.5 text-xs text-zinc-200 leading-relaxed focus:outline-none focus:border-[#E8925A]"
              />
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {drawerLoading ? (
                <div className="text-xs font-mono text-zinc-500 py-8 text-center">
                  Loading chat history...
                </div>
              ) : drawerMessages.length === 0 ? (
                <div className="text-xs text-zinc-500 py-8 text-center">
                  No cached recent messages for this chat yet.
                </div>
              ) : (
                drawerMessages.map((m, idx) => (
                  <div
                    key={idx}
                    className={`flex flex-col ${
                      m.fromMe ? "items-end" : "items-start"
                    }`}
                  >
                    <div
                      className={`max-w-[85%] rounded-xl px-3 py-2 text-xs space-y-0.5 ${
                        m.fromMe
                          ? "bg-[#E8925A]/15 border border-[#E8925A]/30 text-zinc-100"
                          : "bg-[#18181C] border border-white/[0.06] text-zinc-200"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3 text-[10px] font-mono text-zinc-400">
                        <span className={m.fromMe ? "text-[#E8925A]" : "text-emerald-400"}>
                          {m.fromMe ? "You" : m.senderName}
                        </span>
                        <span>
                          {new Date(m.timestamp).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>
                      <p className="leading-relaxed break-words">{m.text}</p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* ============================================================
          MOBILE FIXED 5-TAB BOTTOM BAR
         ============================================================ */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-[#0B0B0D]/95 backdrop-blur-xl border-t border-white/[0.08] px-2 py-2 grid grid-cols-5">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setSection(item.id)}
              className={`flex flex-col items-center justify-center gap-1 py-1.5 rounded-xl transition cursor-pointer ${
                active ? "text-[#E8925A]" : "text-zinc-500"
              }`}
            >
              <Icon className="h-4 w-4" />
              <span className="text-[10px] font-medium">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
