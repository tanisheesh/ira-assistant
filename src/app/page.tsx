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
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Send,
  Settings2,
  Trash2,
  Upload,
} from "lucide-react";
import { DashboardState, NavSection } from "@/components/DashboardTypes";
import { Ira3DModel } from "@/components/Ira3DModel";
import { LoginGate } from "@/components/LoginGate";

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
          className="mt-2 pl-3 border-l-2 border-[#E8925A]/70 text-[11px] font-mono text-[#9B948A]"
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
  // Auth
  const [authChecking, setAuthChecking] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [ownerEmail, setOwnerEmail] = useState<string | null>(null);

  // Core data & navigation
  const [data, setData] = useState<DashboardState | null>(null);
  const [section, setSection] = useState<NavSection>("overview");
  const [feedMode, setFeedMode] = useState<"reader" | "commands">("reader");
  const [firingId, setFiringId] = useState<string | null>(null);

  // Direct Ask Ira input
  const [promptInput, setPromptInput] = useState("");
  const [thinking, setThinking] = useState(false);
  const [webReplies, setWebReplies] = useState<WebReply[]>([]);

  // Chats search + pagination (prevents lag on 250+ chats!)
  const [chatQuery, setChatQuery] = useState("");
  const [chatTypeFilter, setChatTypeFilter] = useState<"all" | "groups" | "dms">(
    "all"
  );
  const [chatLimit, setChatLimit] = useState(25);

  // Memory search + pagination + history sync (prevents lag on 650+ memories!)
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

  // Setup: Voice DNA + Sample Trainer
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
    fetchDashboard();
    const t = setInterval(fetchDashboard, 6000);
    return () => clearInterval(t);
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

  const handleStartFullHistorySync = async () => {
    if (syncBusy) return;
    const confirmed = window.confirm(
      "This generates a fresh WhatsApp QR code so your phone streams ALL past chats A-to-Z into Ira. Continue?"
    );
    if (!confirmed) return;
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

  // Derived memoized lists for butter-smooth 60fps rendering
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
      <div className="min-h-screen bg-[#0D0C0B] flex items-center justify-center">
        <div className="flex items-center gap-3 font-mono text-xs text-[#9B948A]">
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
      label: "Remind",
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

  return (
    <div className="min-h-screen bg-[#0D0C0B] text-[#F5F2EC] flex flex-col lg:flex-row">
      {/* ============================================================
          DESKTOP LEFT RAIL WITH REAL INTERACTIVE 3D WEBGL IRA MODEL
         ============================================================ */}
      <aside className="hidden lg:flex lg:flex-col lg:w-[296px] lg:shrink-0 border-r border-[#F5F2EC]/8 bg-[#0D0C0B] sticky top-0 h-screen p-5 justify-between overflow-y-auto">
        <div className="space-y-6">
          <div className="space-y-3">
            <Ira3DModel
              variant="companion"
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
                <div className="font-serif text-2xl leading-none text-[#F5F2EC]">
                  Ira
                </div>
                <div className="text-[11px] font-mono text-[#9B948A] mt-1">
                  {data?.config?.ownerName || "Tanish"}&apos;s Assistant
                </div>
              </div>
              <button
                onClick={() =>
                  patchDashboard("toggle_pause", {
                    payload: { paused: !isPaused },
                  })
                }
                className={`h-8 px-3 rounded-full text-xs font-medium flex items-center gap-1.5 border transition cursor-pointer ${
                  isPaused
                    ? "border-[#4ADE80]/30 bg-[#4ADE80]/10 text-[#4ADE80]"
                    : "border-[#F5F2EC]/12 bg-[#151311] text-[#9B948A] hover:text-[#F5F2EC]"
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
          </div>

          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setSection(item.id)}
                  className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm transition cursor-pointer ${
                    active
                      ? "bg-[#151311] text-[#F5F2EC] font-medium border border-[#F5F2EC]/10"
                      : "text-[#9B948A] hover:text-[#F5F2EC] hover:bg-[#151311]/50 border border-transparent"
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Icon
                      className={`h-4 w-4 ${
                        active ? "text-[#E8925A]" : "text-[#9B948A]"
                      }`}
                    />
                    <span>{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span
                      className={`text-[11px] font-mono px-2 py-0.5 rounded-full ${
                        active
                          ? "bg-[#E8925A]/15 text-[#E8925A]"
                          : "bg-[#F5F2EC]/6 text-[#9B948A]"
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

        <div className="pt-4 border-t border-[#F5F2EC]/8 flex items-center justify-between gap-2 px-1">
          <div className="min-w-0">
            <div className="text-xs text-[#F5F2EC] truncate">
              {ownerEmail || "Owner"}
            </div>
            <div className="text-[10px] font-mono text-[#9B948A]">
              {data?.config?.groqModel || "gpt-oss-120b"}
            </div>
          </div>
          <button
            onClick={handleLogout}
            title="Sign out"
            className="p-2 rounded-lg text-[#9B948A] hover:text-[#F5F2EC] hover:bg-[#151311] transition cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </aside>

      {/* ============================================================
          MOBILE / TABLET HEADER
         ============================================================ */}
      <header className="lg:hidden sticky top-0 z-30 bg-[#0D0C0B]/92 backdrop-blur-xl border-b border-[#F5F2EC]/8 px-4 py-3 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <span
            className={`h-2.5 w-2.5 rounded-full ${
              isPaused
                ? "bg-[#F87171]"
                : isConnected
                  ? "bg-[#4ADE80]"
                  : "bg-[#FBBF24]"
            }`}
          />
          <span className="font-serif text-2xl leading-none text-[#F5F2EC]">
            Ira
          </span>
          <span className="font-mono text-[10px] text-[#9B948A] ml-1">
            {isPaused
              ? "Paused"
              : isConnected
                ? formatUptime(data?.workerStatus?.uptimeSeconds)
                : "Offline"}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() =>
              patchDashboard("toggle_pause", {
                payload: { paused: !isPaused },
              })
            }
            className={`px-3 py-1.5 rounded-full text-xs font-medium border cursor-pointer ${
              isPaused
                ? "border-[#4ADE80]/30 bg-[#4ADE80]/10 text-[#4ADE80]"
                : "border-[#F5F2EC]/12 bg-[#151311] text-[#9B948A]"
            }`}
          >
            {isPaused ? "Resume" : "Pause"}
          </button>
          <button
            onClick={handleLogout}
            aria-label="Logout"
            className="p-2 rounded-full border border-[#F5F2EC]/10 text-[#9B948A]"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* ============================================================
          MAIN STAGE
         ============================================================ */}
      <main className="flex-1 min-w-0 pb-24 lg:pb-14">
        <div className="max-w-4xl mx-auto px-4 sm:px-8 lg:px-12 py-6 sm:py-8 lg:py-12 space-y-8">
          {/* Live QR Banner (only shown if WhatsApp needs scanning) */}
          {!isConnected &&
            data?.workerStatus?.state === "qr_ready" &&
            data.workerStatus.qrDataUrl && (
              <div className="rounded-2xl border border-[#E8925A]/30 bg-[#151311] p-5 flex flex-col sm:flex-row items-center gap-6">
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
                  <h2 className="font-serif text-2xl text-[#F5F2EC]">
                    Scan once to connect Ira &amp; sync A-to-Z history
                  </h2>
                  <p className="text-xs text-[#9B948A] leading-relaxed">
                    Open WhatsApp → Linked Devices → Link a Device. Your session
                    persists automatically in Upstash Redis.
                  </p>
                </div>
              </div>
            )}

          {/* ========================================================
              1. OVERVIEW (HOME)
             ======================================================== */}
          {section === "overview" && (
            <div className="space-y-8">
              {/* Mobile Interactive 3D Ira Card */}
              <div className="lg:hidden rounded-2xl border border-[#F5F2EC]/10 bg-[#151311] p-4 flex items-center gap-4">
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
                  <h1 className="font-serif text-2xl leading-tight text-[#F5F2EC]">
                    {isPaused
                      ? "Ira is resting."
                      : isConnected
                        ? "Ira is live on WhatsApp."
                        : "Ira is standing by."}
                  </h1>
                  <p className="font-mono text-[11px] text-[#9B948A]">
                    {(data?.workerStatus?.totalMessagesRead ?? 0).toLocaleString()}{" "}
                    msgs · {allChats.length} chats · {data?.memories?.length || 0}{" "}
                    memories
                  </p>
                </div>
              </div>

              {/* Desktop Editorial Hero + Key Metrics */}
              <div className="hidden lg:flex items-end justify-between gap-6 border-b border-[#F5F2EC]/8 pb-7">
                <div className="space-y-1.5">
                  <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#E8925A]">
                    {getTimeGreeting()}, {data?.config?.ownerName || "Tanish"}
                  </p>
                  <h1 className="font-serif text-5xl text-[#F5F2EC] tracking-tight leading-none">
                    {isPaused ? (
                      <>
                        Ira is <span className="italic text-[#9B948A]">paused.</span>
                      </>
                    ) : isConnected ? (
                      <>
                        Ira is <span className="italic text-[#E8925A]">live</span>{" "}
                        on WhatsApp.
                      </>
                    ) : (
                      <>
                        Ira is <span className="italic text-[#E8925A]">ready.</span>
                      </>
                    )}
                  </h1>
                </div>

                <div className="flex items-center gap-7 shrink-0">
                  <div>
                    <div className="font-serif text-3xl text-[#F5F2EC] leading-none">
                      {(data?.workerStatus?.totalMessagesRead ?? 0).toLocaleString()}
                    </div>
                    <div className="text-[11px] font-mono text-[#9B948A] mt-1">
                      Msgs Read
                    </div>
                  </div>
                  <div className="h-8 w-px bg-[#F5F2EC]/10" />
                  <div>
                    <div className="font-serif text-3xl text-[#F5F2EC] leading-none">
                      {allChats.length}
                    </div>
                    <div className="text-[11px] font-mono text-[#9B948A] mt-1">
                      Chats
                    </div>
                  </div>
                  <div className="h-8 w-px bg-[#F5F2EC]/10" />
                  <div>
                    <div className="font-serif text-3xl text-[#F5F2EC] leading-none">
                      {data?.memories?.length || 0}
                    </div>
                    <div className="text-[11px] font-mono text-[#9B948A] mt-1">
                      Memories
                    </div>
                  </div>
                </div>
              </div>

              {/* Direct Ask Ira Bar */}
              <div className="space-y-3">
                <form
                  onSubmit={handleAskIra}
                  className="flex items-center gap-2 rounded-2xl bg-[#151311] border border-[#F5F2EC]/12 focus-within:border-[#E8925A]/70 p-2 pl-4 transition"
                >
                  <input
                    type="text"
                    value={promptInput}
                    onChange={(e) => setPromptInput(e.target.value)}
                    placeholder="Ask Ira privately (e.g. list reminders, show tasks, what did we discuss...)"
                    className="flex-1 min-w-0 bg-transparent text-sm text-[#F5F2EC] placeholder-[#9B948A]/60 focus:outline-none py-2"
                  />
                  <button
                    type="submit"
                    disabled={thinking || !promptInput.trim()}
                    className="rounded-xl bg-[#F5F2EC] hover:bg-[#E8925A] text-[#0D0C0B] font-semibold text-xs px-4 py-2.5 flex items-center gap-1.5 disabled:opacity-35 transition cursor-pointer shrink-0"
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
                        className="rounded-2xl bg-[#151311] border border-[#F5F2EC]/8 p-4 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs text-[#9B948A]">
                          <span className="truncate">You: {w.prompt}</span>
                          <span className="font-mono text-[10px] shrink-0">
                            {w.latencyMs ? `${w.latencyMs}ms · ` : ""}
                            {w.time}
                          </span>
                        </div>
                        <div className="text-sm text-[#F5F2EC]">
                          {renderMessageBody(w.reply)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Continuous Live Chat Stream & Ira Commands */}
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setFeedMode("reader")}
                      className={`px-3.5 py-1.5 rounded-full text-xs font-mono transition cursor-pointer flex items-center gap-2 ${
                        feedMode === "reader"
                          ? "bg-[#F5F2EC] text-[#0D0C0B] font-medium"
                          : "bg-[#151311] text-[#9B948A] hover:text-[#F5F2EC] border border-[#F5F2EC]/8"
                      }`}
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-[#4ADE80]" />
                      Live Stream ({data?.liveFeed?.length || 0})
                    </button>
                    <button
                      onClick={() => setFeedMode("commands")}
                      className={`px-3.5 py-1.5 rounded-full text-xs font-mono transition cursor-pointer ${
                        feedMode === "commands"
                          ? "bg-[#F5F2EC] text-[#0D0C0B] font-medium"
                          : "bg-[#151311] text-[#9B948A] hover:text-[#F5F2EC] border border-[#F5F2EC]/8"
                      }`}
                    >
                      Ira Replies ({data?.logs?.length || 0})
                    </button>
                  </div>

                  <button
                    onClick={fetchDashboard}
                    className="text-xs font-mono text-[#9B948A] hover:text-[#F5F2EC] flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="h-3 w-3" /> Sync
                  </button>
                </div>

                {feedMode === "reader" ? (
                  !data?.liveFeed || data.liveFeed.length === 0 ? (
                    <div className="rounded-2xl border border-[#F5F2EC]/8 bg-[#151311]/70 p-6 text-sm text-[#9B948A]">
                      Listening continuously across your WhatsApp chats. New
                      messages stream here automatically.
                    </div>
                  ) : (
                    <div className="divide-y divide-[#F5F2EC]/8 border-y border-[#F5F2EC]/8">
                      {data.liveFeed.slice(0, 25).map((item) => (
                        <div key={item.id} className="py-3.5 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`font-mono text-[11px] font-medium shrink-0 ${
                                  item.fromMe
                                    ? "text-[#E8925A]"
                                    : "text-[#4ADE80]"
                                }`}
                              >
                                {item.fromMe ? "You" : item.senderName}
                              </span>
                              <span className="text-[11px] text-[#9B948A] shrink-0">
                                in
                              </span>
                              <span className="text-xs font-medium text-[#F5F2EC] truncate">
                                {item.chatName}
                              </span>
                            </div>
                            <span className="font-mono text-[10px] text-[#9B948A] shrink-0">
                              {new Date(item.timestamp).toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                          </div>
                          <p className="text-sm text-[#F5F2EC]/85 leading-relaxed break-words">
                            {item.text}
                          </p>
                        </div>
                      ))}
                    </div>
                  )
                ) : !data?.logs || data.logs.length === 0 ? (
                  <div className="rounded-2xl border border-[#F5F2EC]/8 bg-[#151311]/70 p-6 space-y-2">
                    <p className="font-serif text-xl text-[#F5F2EC]">
                      No Ira commands triggered yet.
                    </p>
                    <p className="text-xs text-[#9B948A]">
                      Type{" "}
                      <span className="font-mono text-[#E8925A]">
                        ira remind @name at 2pm...
                      </span>{" "}
                      in any WhatsApp group or DM.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-[#F5F2EC]/8 border-y border-[#F5F2EC]/8">
                    {data.logs.slice(0, 20).map((log) => (
                      <div key={log.id} className="py-4 space-y-2">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[10px] uppercase tracking-wider text-[#E8925A]">
                              {log.type.replace("_", " ")}
                            </span>
                            <span className="text-[#9B948A]">·</span>
                            <span className="text-xs font-medium text-[#F5F2EC]">
                              {log.chatName || log.chatId}
                            </span>
                          </div>
                          <span className="font-mono text-[10px] text-[#9B948A]">
                            {log.latencyMs ? `${log.latencyMs}ms · ` : ""}
                            {new Date(log.timestamp).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </span>
                        </div>
                        {log.input && (
                          <p className="text-xs text-[#9B948A]">
                            &ldquo;{log.input}&rdquo;
                          </p>
                        )}
                        <div className="text-sm text-[#F5F2EC]/95 pl-3 border-l border-[#F5F2EC]/12">
                          {renderMessageBody(log.output)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ========================================================
              2. CHATS DIRECTORY (SEARCHABLE + DOSSIERS + TONE)
             ======================================================== */}
          {section === "chats" && (
            <div className="space-y-6">
              <div className="border-b border-[#F5F2EC]/8 pb-5 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#E8925A]">
                    WhatsApp Context
                  </p>
                  <h1 className="font-serif text-4xl text-[#F5F2EC] mt-1">
                    Synced Chats
                  </h1>
                </div>
                <span className="font-mono text-xs text-[#9B948A]">
                  {filteredChats.length} of {allChats.length} chats ·{" "}
                  {allChats.filter((c) => c.historySummary).length} dossiers
                </span>
              </div>

              {/* Search & Filter Bar */}
              <div className="flex flex-col sm:flex-row gap-3">
                <div className="flex-1 flex items-center gap-2 rounded-xl bg-[#151311] border border-[#F5F2EC]/10 px-3.5 py-2.5">
                  <Search className="h-4 w-4 text-[#9B948A] shrink-0" />
                  <input
                    type="text"
                    value={chatQuery}
                    onChange={(e) => {
                      setChatQuery(e.target.value);
                      setChatLimit(25);
                    }}
                    placeholder="Search chats, contacts, or past topics..."
                    className="flex-1 bg-transparent text-sm text-[#F5F2EC] placeholder-[#9B948A]/60 focus:outline-none"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  {(["all", "groups", "dms"] as const).map((f) => (
                    <button
                      key={f}
                      onClick={() => {
                        setChatTypeFilter(f);
                        setChatLimit(25);
                      }}
                      className={`px-3.5 py-2 rounded-xl text-xs font-mono capitalize cursor-pointer transition ${
                        chatTypeFilter === f
                          ? "bg-[#F5F2EC] text-[#0D0C0B] font-medium"
                          : "bg-[#151311] text-[#9B948A] border border-[#F5F2EC]/8"
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>

              <div className="divide-y divide-[#F5F2EC]/8 border-y border-[#F5F2EC]/8">
                {filteredChats.slice(0, chatLimit).map((chat) => (
                  <div
                    key={chat.chatId}
                    className="py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-medium text-[#F5F2EC] truncate">
                          {chat.name}
                        </span>
                        <span className="font-mono text-[10px] text-[#9B948A]">
                          {chat.isGroup ? "Group" : "Direct"}
                        </span>
                        {chat.messageCount ? (
                          <span className="font-mono text-[10px] text-[#E8925A]">
                            · {chat.messageCount} msgs
                          </span>
                        ) : null}
                        {chat.historySummary && (
                          <span className="font-mono text-[10px] text-[#4ADE80]">
                            · Dossier ready
                          </span>
                        )}
                      </div>
                      {chat.historySummary ? (
                        <p className="text-xs text-[#9B948A] leading-relaxed">
                          {chat.historySummary}
                        </p>
                      ) : chat.lastMessagePreview ? (
                        <p className="text-xs text-[#9B948A] truncate">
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
                          payload: { chatId: chat.chatId, tone: e.target.value },
                        })
                      }
                      className="rounded-lg bg-[#151311] border border-[#F5F2EC]/12 px-3 py-1.5 text-xs text-[#F5F2EC] shrink-0 self-start"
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
                  className="w-full py-2.5 rounded-xl border border-[#F5F2EC]/10 bg-[#151311] hover:border-[#E8925A]/50 text-xs font-mono text-[#F5F2EC] transition cursor-pointer"
                >
                  Load more chats ({filteredChats.length - chatLimit} remaining)
                </button>
              )}
            </div>
          )}

          {/* ========================================================
              3. REMINDERS & MASTER TASK LIST
             ======================================================== */}
          {section === "reminders" && (
            <div className="space-y-10">
              <div className="space-y-6">
                <div className="border-b border-[#F5F2EC]/8 pb-5 flex items-end justify-between">
                  <div>
                    <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#E8925A]">
                      Schedule
                    </p>
                    <h1 className="font-serif text-4xl text-[#F5F2EC] mt-1">
                      Reminders
                    </h1>
                  </div>
                  <span className="font-mono text-xs text-[#9B948A]">
                    {pendingReminders.length} pending
                  </span>
                </div>

                {!data?.reminders || data.reminders.length === 0 ? (
                  <div className="rounded-2xl border border-[#F5F2EC]/8 bg-[#151311]/70 p-7 text-center space-y-1.5">
                    <p className="font-serif text-2xl text-[#F5F2EC]">
                      No reminders yet
                    </p>
                    <p className="text-xs text-[#9B948A]">
                      Type{" "}
                      <code className="font-mono text-[#E8925A]">
                        ira remind @name at 2pm...
                      </code>{" "}
                      on WhatsApp.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-[#F5F2EC]/8 border-y border-[#F5F2EC]/8">
                    {data.reminders.map((r) => (
                      <div
                        key={r.id}
                        className="py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                      >
                        <div className="space-y-1.5 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap font-mono text-[11px]">
                            <span
                              className={
                                r.status === "pending"
                                  ? "text-[#E8925A]"
                                  : r.status === "sent"
                                    ? "text-[#4ADE80]"
                                    : "text-[#9B948A]"
                              }
                            >
                              {r.status.toUpperCase()}
                            </span>
                            <span className="text-[#9B948A]">·</span>
                            <span className="text-[#F5F2EC] flex items-center gap-1">
                              <Clock className="h-3 w-3 text-[#9B948A]" />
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
                            {r.targetChatName && (
                              <span className="text-[#9B948A]">
                                → {r.targetChatName}
                              </span>
                            )}
                          </div>
                          <h3 className="text-sm font-medium text-[#F5F2EC]">
                            {r.taskDescription}
                          </h3>
                          <p className="text-xs text-[#9B948A]">
                            {r.reminderMessage}
                          </p>
                        </div>

                        {r.status === "pending" && (
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              disabled={firingId === r.id}
                              onClick={() => handleFireReminder(r.id)}
                              className="rounded-lg bg-[#F5F2EC] hover:bg-[#E8925A] text-[#0D0C0B] text-xs font-semibold px-3 py-1.5 transition cursor-pointer"
                            >
                              {firingId === r.id ? "..." : "Send now"}
                            </button>
                            <button
                              onClick={() =>
                                patchDashboard("cancel_reminder", { id: r.id })
                              }
                              className="rounded-lg border border-[#F5F2EC]/12 text-[#9B948A] hover:text-[#FCA5A5] text-xs px-3 py-1.5 transition cursor-pointer"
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
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-mono text-xs uppercase tracking-[0.18em] text-[#9B948A]">
                    Master Task List ({pendingTasks.length} open)
                  </h2>
                </div>
                {!data?.tasks || data.tasks.length === 0 ? (
                  <p className="text-xs text-[#9B948A]">
                    No tasks yet. Type{" "}
                    <code className="font-mono text-[#E8925A]">
                      ira add task ...
                    </code>{" "}
                    in any WhatsApp chat.
                  </p>
                ) : (
                  <div className="divide-y divide-[#F5F2EC]/8 border-y border-[#F5F2EC]/8">
                    {data.tasks.map((t) => (
                      <div
                        key={t.id}
                        className="py-3.5 flex items-center justify-between gap-3"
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
                                ? "bg-[#E8925A] border-[#E8925A] text-[#0D0C0B]"
                                : "border-[#F5F2EC]/25"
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
                                  ? "line-through text-[#9B948A]"
                                  : "text-[#F5F2EC]"
                              }`}
                            >
                              {t.title}
                            </p>
                            {(t.assigneeName || t.chatName) && (
                              <div className="text-[11px] font-mono text-[#9B948A] mt-0.5">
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
                          className="p-2 text-[#9B948A] hover:text-[#FCA5A5] cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ========================================================
              4. MEMORY VAULT (SEARCHABLE + PAGINATED + A-TO-Z SYNC)
             ======================================================== */}
          {section === "memory" && (
            <div className="space-y-7">
              <div className="border-b border-[#F5F2EC]/8 pb-5 flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#E8925A]">
                    Second Brain
                  </p>
                  <h1 className="font-serif text-4xl text-[#F5F2EC] mt-1">
                    Long-Term Memory
                  </h1>
                </div>
                <span className="font-mono text-xs text-[#9B948A]">
                  {data?.memories?.length || 0} facts learned
                </span>
              </div>

              {/* A-to-Z History Sync Compact Bar */}
              <div className="rounded-2xl border border-[#F5F2EC]/10 bg-[#151311] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="font-mono text-[11px] uppercase tracking-wider text-[#E8925A]">
                      A-to-Z History Sync ·{" "}
                      {data?.historySync?.phase || "ready"}
                    </div>
                    <p className="text-xs text-[#9B948A]">
                      {data?.historySync?.totalMessagesReceived
                        ? `${data.historySync.totalMessagesReceived.toLocaleString()} historical msgs · ${data.historySync.chatsDigested} chats digested · ${data.historySync.memoriesExtracted} memories extracted`
                        : "Sync all past WhatsApp chats or import a .txt export."}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      disabled={syncBusy}
                      onClick={handleStartFullHistorySync}
                      className="rounded-xl bg-[#F5F2EC] hover:bg-[#E8925A] disabled:opacity-40 text-[#0D0C0B] font-semibold text-xs px-3.5 py-2 flex items-center gap-1.5 transition cursor-pointer"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${syncBusy ? "animate-spin" : ""}`}
                      />
                      <span>Re-sync A-to-Z</span>
                    </button>
                    <label className="rounded-xl border border-[#F5F2EC]/14 bg-[#0D0C0B] text-[#F5F2EC] text-xs px-3 py-2 flex items-center gap-1.5 cursor-pointer">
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
                  <p className="text-xs text-[#BBF7D0]">{syncNotice}</p>
                )}
              </div>

              {/* Add Memory Form */}
              <form
                onSubmit={handleAddMemory}
                className="rounded-2xl border border-[#F5F2EC]/10 bg-[#151311] p-3.5 grid grid-cols-1 sm:grid-cols-12 gap-2.5"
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
                  className="sm:col-span-3 rounded-xl bg-[#0D0C0B] border border-[#F5F2EC]/10 px-3 py-2 text-xs text-[#F5F2EC]"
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
                  className="sm:col-span-3 rounded-xl bg-[#0D0C0B] border border-[#F5F2EC]/10 px-3 py-2 text-xs text-[#F5F2EC] placeholder-[#9B948A]/60 focus:outline-none focus:border-[#E8925A]"
                />
                <input
                  type="text"
                  value={memContent}
                  onChange={(e) => setMemContent(e.target.value)}
                  placeholder="Fact to remember..."
                  className="sm:col-span-4 rounded-xl bg-[#0D0C0B] border border-[#F5F2EC]/10 px-3 py-2 text-xs text-[#F5F2EC] placeholder-[#9B948A]/60 focus:outline-none focus:border-[#E8925A]"
                />
                <button
                  type="submit"
                  className="sm:col-span-2 rounded-xl bg-[#F5F2EC] hover:bg-[#E8925A] text-[#0D0C0B] font-semibold text-xs py-2 px-3 flex items-center justify-center gap-1 transition cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" /> Save
                </button>
              </form>

              {/* Search + Category Pills */}
              <div className="space-y-3">
                <div className="flex items-center gap-2 rounded-xl bg-[#151311] border border-[#F5F2EC]/10 px-3.5 py-2.5">
                  <Search className="h-4 w-4 text-[#9B948A] shrink-0" />
                  <input
                    type="text"
                    value={memQuery}
                    onChange={(e) => {
                      setMemQuery(e.target.value);
                      setMemLimit(25);
                    }}
                    placeholder="Search across all memories..."
                    className="flex-1 bg-transparent text-sm text-[#F5F2EC] placeholder-[#9B948A]/60 focus:outline-none"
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
                      className={`px-3 py-1 rounded-full text-xs font-mono transition cursor-pointer ${
                        memFilter === val
                          ? "bg-[#F5F2EC] text-[#0D0C0B] font-medium"
                          : "bg-[#151311] text-[#9B948A] border border-[#F5F2EC]/8"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="divide-y divide-[#F5F2EC]/8 border-y border-[#F5F2EC]/8">
                {filteredMemories.slice(0, memLimit).map((m) => (
                  <div
                    key={m.id}
                    className="py-3.5 flex items-start justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-wider">
                        <span className="text-[#E8925A]">
                          {m.category.replace("_", " ")}
                        </span>
                        <span className="text-[#9B948A]">·</span>
                        <span className="text-[#9B948A]">
                          {m.source === "auto" ? "Auto" : "Saved"}
                        </span>
                      </div>
                      <div className="text-sm font-medium text-[#F5F2EC] break-words">
                        {m.key}
                        {m.personName ? ` — ${m.personName}` : ""}
                      </div>
                      <p className="text-xs text-[#9B948A] leading-relaxed break-words">
                        {m.content}
                      </p>
                    </div>
                    <button
                      onClick={() =>
                        patchDashboard("delete_memory", { id: m.id })
                      }
                      className="p-2 text-[#9B948A] hover:text-[#FCA5A5] shrink-0 cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>

              {filteredMemories.length > memLimit && (
                <button
                  onClick={() => setMemLimit((n) => n + 35)}
                  className="w-full py-2.5 rounded-xl border border-[#F5F2EC]/10 bg-[#151311] hover:border-[#E8925A]/50 text-xs font-mono text-[#F5F2EC] transition cursor-pointer"
                >
                  Load more memories ({filteredMemories.length - memLimit}{" "}
                  remaining)
                </button>
              )}
            </div>
          )}

          {/* ========================================================
              5. SETUP (VOICE DNA + ANTI-BAN SHIELD)
             ======================================================== */}
          {section === "setup" && (
            <div className="space-y-10">
              {/* Voice DNA */}
              <div className="space-y-5">
                <div className="border-b border-[#F5F2EC]/8 pb-5 flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#E8925A]">
                      Persona
                    </p>
                    <h1 className="font-serif text-4xl text-[#F5F2EC] mt-1">
                      Voice DNA &amp; Safety
                    </h1>
                  </div>
                  <select
                    value={data?.persona?.defaultTone || "casual"}
                    onChange={(e) =>
                      patchDashboard("update_persona", {
                        payload: { defaultTone: e.target.value },
                      })
                    }
                    className="rounded-xl bg-[#151311] border border-[#F5F2EC]/12 px-3 py-1.5 text-xs text-[#F5F2EC]"
                  >
                    <option value="casual">Default: Casual Hinglish</option>
                    <option value="professional">Default: Professional</option>
                  </select>
                </div>

                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs text-[#9B948A]">
                      Learned Style ({data?.persona?.styleSamples?.length || 0} /
                      80 samples)
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        disabled={voiceBusy}
                        onClick={() => patchDashboard("reanalyze_style")}
                        className="text-xs font-mono text-[#9B948A] hover:text-[#F5F2EC] px-2 py-1 cursor-pointer"
                      >
                        Re-analyze
                      </button>
                      <button
                        disabled={voiceBusy || !voiceDirty}
                        onClick={handleSaveVoice}
                        className="rounded-lg bg-[#F5F2EC] hover:bg-[#E8925A] disabled:opacity-30 text-[#0D0C0B] text-xs font-semibold px-3 py-1.5 cursor-pointer"
                      >
                        Save
                      </button>
                    </div>
                  </div>
                  <textarea
                    rows={4}
                    value={voiceDraft}
                    onChange={(e) => {
                      setVoiceDraft(e.target.value);
                      setVoiceDirty(true);
                    }}
                    className="w-full rounded-2xl bg-[#151311] border border-[#F5F2EC]/10 p-4 text-sm text-[#F5F2EC] leading-relaxed focus:outline-none focus:border-[#E8925A]"
                  />
                </div>

                <div className="space-y-2.5">
                  <textarea
                    rows={3}
                    value={sampleBatch}
                    onChange={(e) => setSampleBatch(e.target.value)}
                    placeholder="Optional: Paste 5-10 of your own WhatsApp texts (one per line) to train Ira faster..."
                    className="w-full rounded-2xl bg-[#151311] border border-[#F5F2EC]/10 p-3.5 text-xs text-[#F5F2EC] placeholder-[#9B948A]/50 focus:outline-none focus:border-[#E8925A]"
                  />
                  <button
                    disabled={voiceBusy || !sampleBatch.trim()}
                    onClick={handleTrainSamples}
                    className="rounded-xl bg-[#F5F2EC] hover:bg-[#E8925A] disabled:opacity-30 text-[#0D0C0B] font-semibold text-xs px-4 py-2 transition cursor-pointer"
                  >
                    {voiceBusy ? "Analyzing..." : "Train on these samples"}
                  </button>
                </div>
              </div>

              {/* Anti-Ban Shield */}
              <div className="space-y-5 pt-4 border-t border-[#F5F2EC]/8">
                <div className="flex items-center justify-between">
                  <h2 className="font-mono text-xs uppercase tracking-[0.18em] text-[#9B948A]">
                    6-Layer Anti-Ban Shield
                  </h2>
                  <span className="font-mono text-xs text-[#4ADE80]">
                    {data?.antiBan?.sentLastMinute ?? 0}/
                    {data?.antiBan?.maxPerMinute ?? 6} min ·{" "}
                    {data?.antiBan?.sentLastHour ?? 0}/
                    {data?.antiBan?.maxPerHour ?? 40} hr
                  </span>
                </div>

                <div className="divide-y divide-[#F5F2EC]/8 border-y border-[#F5F2EC]/8 text-xs">
                  {[
                    [
                      "Linked WhatsApp",
                      `${data?.workerStatus?.ownerName || "—"} (${data?.workerStatus?.ownerJid?.split("@")[0] || "offline"})`,
                    ],
                    [
                      "Browser Fingerprint",
                      "Standard Ubuntu Chrome (Stealth, zero bot metadata)",
                    ],
                    [
                      "Human Pacing",
                      "Reading pause + typing indicator + staggered reminders",
                    ],
                    [
                      "Velocity Circuit Breaker",
                      "6 msgs/min · 40 msgs/hr · 3s per-chat cooldown",
                    ],
                    [
                      "Single-Instance Lock",
                      data?.antiBan?.workerLockOwner || "Dedicated Render",
                    ],
                  ].map(([k, v]) => (
                    <div
                      key={k}
                      className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1"
                    >
                      <span className="text-[#F5F2EC] font-medium">{k}</span>
                      <span className="font-mono text-[#9B948A] break-all">
                        {v}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* ============================================================
          MOBILE 5-TAB BOTTOM BAR (Clean, Spacious, Zero Cramping)
         ============================================================ */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-[#0D0C0B]/95 backdrop-blur-xl border-t border-[#F5F2EC]/10 px-2 py-2 grid grid-cols-5">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setSection(item.id)}
              className={`flex flex-col items-center justify-center gap-1 py-1.5 rounded-xl transition cursor-pointer ${
                active ? "text-[#E8925A]" : "text-[#9B948A]"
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
