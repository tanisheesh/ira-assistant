"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Activity,
  Bell,
  Brain,
  Check,
  Clock,
  Fingerprint,
  ListTodo,
  LogOut,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Send,
  Shield,
  Sliders,
  Trash2,
  Upload,
} from "lucide-react";
import { DashboardState, NavSection } from "@/components/DashboardTypes";
import { IraCharacter3D } from "@/components/IraCharacter3D";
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
          className="mt-2.5 pl-3 border-l-2 border-[#E8925A]/70 text-[11px] font-mono text-[#9B948A]"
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
  // Auth state
  const [authChecking, setAuthChecking] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [ownerEmail, setOwnerEmail] = useState<string | null>(null);

  // Dashboard state
  const [data, setData] = useState<DashboardState | null>(null);
  const [section, setSection] = useState<NavSection>("overview");
  const [overviewFeedMode, setOverviewFeedMode] = useState<
    "reader" | "commands"
  >("reader");
  const [firingId, setFiringId] = useState<string | null>(null);

  // Quick private Ask Ira prompt bar on Overview
  const [promptInput, setPromptInput] = useState("");
  const [thinking, setThinking] = useState(false);
  const [webReplies, setWebReplies] = useState<WebReply[]>([]);

  // Voice DNA & Sample Trainer state
  const [voiceDraft, setVoiceDraft] = useState("");
  const [voiceDirty, setVoiceDirty] = useState(false);
  const [sampleBatch, setSampleBatch] = useState("");
  const [voiceBusy, setVoiceBusy] = useState(false);

  // Memory Vault & A-to-Z History Sync state
  const [memFilter, setMemFilter] = useState<string>("all");
  const [memKey, setMemKey] = useState("");
  const [memContent, setMemContent] = useState("");
  const [memCategory, setMemCategory] = useState<
    "owner_profile" | "people" | "chat_specific" | "general_notes"
  >("owner_profile");
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [txtUploading, setTxtUploading] = useState(false);

  const streamEndRef = useRef<HTMLDivElement | null>(null);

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
    } catch (err) {
      console.error("Dashboard poll error:", err);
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
    const t = setInterval(fetchDashboard, 4500);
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
      "This will generate a fresh WhatsApp QR code so your phone streams your FULL A-to-Z past chat history into Ira. Scan it once and Ira will read everything automatically. Continue?"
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
        json.message ||
          "Fresh QR requested! Scan the QR code appearing at the top in ~5 seconds."
      );
      await fetchDashboard();
    } catch {
      setSyncNotice("Could not reach worker. Try again in a moment.");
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
          payload: {
            chatName: file.name,
            rawText,
            isGroup: true,
          },
        }),
      });
      const json = await res.json();
      if (json.ok) {
        setSyncNotice(
          `Imported "${file.name}": ${json.messagesParsed} msgs parsed -> ${json.memoriesSaved} memories & ${json.styleSamplesAdded} style samples learned!`
        );
      } else {
        setSyncNotice(json.error || "Import failed.");
      }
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
        imageSrc="/ira-hero.png"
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
  const filteredMemories =
    data?.memories.filter(
      (m) => memFilter === "all" || m.category === memFilter
    ) || [];
  const chatsList = Object.values(data?.chatsMeta || {}).sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );

  const navItems: Array<{
    id: NavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: "overview", label: "Overview", icon: Activity },
    {
      id: "reminders",
      label: "Reminders",
      icon: Bell,
      badge: pendingReminders.length || undefined,
    },
    {
      id: "tasks",
      label: "Tasks",
      icon: ListTodo,
      badge: pendingTasks.length || undefined,
    },
    {
      id: "memory",
      label: "Memory",
      icon: Brain,
      badge: data?.memories?.length || undefined,
    },
    { id: "voice", label: "Voice", icon: Fingerprint },
    { id: "shield", label: "Shield", icon: Shield },
  ];

  return (
    <div className="min-h-screen bg-[#0D0C0B] text-[#F5F2EC] flex flex-col lg:flex-row">
      {/* ============================================================
          DESKTOP PERSISTENT LEFT COMPANION RAIL
         ============================================================ */}
      <aside className="hidden lg:flex lg:flex-col lg:w-[292px] lg:shrink-0 border-r border-[#F5F2EC]/8 bg-[#0D0C0B] sticky top-0 h-screen p-5 justify-between overflow-y-auto">
        <div className="space-y-6">
          {/* Interactive 3D Ira Companion Portrait */}
          <div className="space-y-3">
            <IraCharacter3D
              variant="companion"
              status={iraMood}
              imageSrc="/ira-companion.png"
              statusLabel={
                thinking
                  ? "Thinking..."
                  : isPaused
                    ? "Paused"
                    : isConnected
                      ? `Online · ${formatUptime(data?.workerStatus?.uptimeSeconds)}`
                      : data?.workerStatus?.state === "qr_ready"
                        ? "Scan QR to Link"
                        : "Connecting"
              }
            />

            <div className="flex items-center justify-between px-1">
              <div>
                <div className="font-serif text-xl leading-none text-[#F5F2EC]">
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
                title={isPaused ? "Resume Ira" : "Pause Ira (Kill Switch)"}
                className={`h-8 px-3 rounded-full text-xs font-medium flex items-center gap-1.5 border transition cursor-pointer ${
                  isPaused
                    ? "border-[#4ADE80]/30 bg-[#4ADE80]/10 text-[#4ADE80] hover:bg-[#4ADE80]/20"
                    : "border-[#F5F2EC]/12 bg-[#151311] text-[#9B948A] hover:text-[#F5F2EC] hover:border-[#F5F2EC]/25"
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

          {/* Primary Navigation */}
          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setSection(item.id)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm transition cursor-pointer ${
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

        {/* Footer Session Info */}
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
          MOBILE / TABLET STICKY TOP BAR
         ============================================================ */}
      <header className="lg:hidden sticky top-0 z-30 bg-[#0D0C0B]/90 backdrop-blur-xl border-b border-[#F5F2EC]/8 px-4 py-3 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <IraCharacter3D
            variant="mini"
            status={iraMood}
            imageSrc="/ira-companion.png"
          />
          <div>
            <div className="font-serif text-xl leading-none text-[#F5F2EC]">
              Ira
            </div>
            <div className="text-[10px] font-mono text-[#9B948A] mt-0.5">
              {isPaused
                ? "Paused"
                : isConnected
                  ? `Online · ${formatUptime(data?.workerStatus?.uptimeSeconds)}`
                  : "WhatsApp"}
            </div>
          </div>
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
          MAIN CONTENT STAGE (Generous Breathable Layout)
         ============================================================ */}
      <main className="flex-1 min-w-0 pb-24 lg:pb-12">
        <div className="max-w-4xl mx-auto px-5 sm:px-8 lg:px-12 py-8 lg:py-12 space-y-10">
          {/* QR Banner whenever WhatsApp needs linking */}
          {!isConnected &&
            data?.workerStatus?.state === "qr_ready" &&
            data.workerStatus.qrDataUrl && (
              <div className="rounded-2xl border border-[#E8925A]/30 bg-[#151311] p-6 flex flex-col sm:flex-row items-center gap-6">
                <div className="bg-white p-3 rounded-xl shrink-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={data.workerStatus.qrDataUrl}
                    alt="WhatsApp QR Code"
                    className="w-40 h-40"
                  />
                </div>
                <div className="space-y-1.5 text-center sm:text-left">
                  <p className="font-mono text-[11px] uppercase tracking-wider text-[#E8925A]">
                    Link WhatsApp
                  </p>
                  <h2 className="font-serif text-2xl text-[#F5F2EC]">
                    Scan once to connect Ira 24/7
                  </h2>
                  <p className="text-xs text-[#9B948A] leading-relaxed">
                    WhatsApp → Linked Devices → Link a Device. Session persists
                    in Upstash Redis across restarts.
                  </p>
                </div>
              </div>
            )}

          {/* ========================================================
              SECTION 1: OVERVIEW (Greeting + Live Activity + Ask Ira)
             ======================================================== */}
          {section === "overview" && (
            <div className="space-y-10">
              {/* Mobile Ira 3D Companion Card */}
              <div className="lg:hidden flex items-center gap-4 p-4 rounded-2xl border border-[#F5F2EC]/8 bg-[#151311]">
                <div className="w-20 shrink-0">
                  <IraCharacter3D
                    variant="companion"
                    status={iraMood}
                    hideOverlay
                    imageSrc="/ira-companion.png"
                  />
                </div>
                <div className="space-y-1 min-w-0">
                  <p className="font-mono text-[10px] uppercase tracking-widest text-[#E8925A]">
                    {getTimeGreeting()}, {data?.config?.ownerName || "Tanish"}
                  </p>
                  <h1 className="font-serif text-2xl leading-tight text-[#F5F2EC]">
                    {isPaused
                      ? "Ira is resting."
                      : isConnected
                        ? "Ira is listening on WhatsApp."
                        : "Ira is standing by."}
                  </h1>
                  <p className="text-xs text-[#9B948A]">
                    {pendingReminders.length} reminders ·{" "}
                    {data?.memories?.length || 0} memories · Shield active
                  </p>
                </div>
              </div>

              {/* Desktop Editorial Hero Header */}
              <div className="hidden lg:flex items-end justify-between gap-6 border-b border-[#F5F2EC]/8 pb-8">
                <div className="space-y-2">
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
                        on your WhatsApp.
                      </>
                    ) : (
                      <>
                        Ira is <span className="italic text-[#E8925A]">ready.</span>
                      </>
                    )}
                  </h1>
                </div>

                {/* Clean Typographic Telemetry Strip (No Box Soup!) */}
                <div className="flex items-center gap-7 shrink-0">
                  <div>
                    <div className="font-serif text-3xl text-[#F5F2EC] leading-none">
                      {data?.workerStatus?.totalMessagesRead ?? 0}
                    </div>
                    <div className="text-[11px] font-mono text-[#9B948A] mt-1">
                      Msgs Read
                    </div>
                  </div>
                  <div className="h-8 w-px bg-[#F5F2EC]/10" />
                  <div>
                    <div className="font-serif text-3xl text-[#F5F2EC] leading-none">
                      {chatsList.length}
                    </div>
                    <div className="text-[11px] font-mono text-[#9B948A] mt-1">
                      Chats Synced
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
                  <div className="h-8 w-px bg-[#F5F2EC]/10" />
                  <div>
                    <div className="font-serif text-3xl text-[#F5F2EC] leading-none">
                      {pendingReminders.length}
                    </div>
                    <div className="text-[11px] font-mono text-[#9B948A] mt-1">
                      Reminders
                    </div>
                  </div>
                </div>
              </div>

              {/* Direct Private Prompt Bar (Talk to Ira directly) */}
              <div className="space-y-4">
                <form
                  onSubmit={handleAskIra}
                  className="flex items-center gap-2 rounded-2xl bg-[#151311] border border-[#F5F2EC]/12 focus-within:border-[#E8925A]/70 p-2 pl-4 transition"
                >
                  <input
                    type="text"
                    value={promptInput}
                    onChange={(e) => setPromptInput(e.target.value)}
                    placeholder="Ask Ira directly (e.g. list reminders, yaad rakhna..., add task...)"
                    className="flex-1 bg-transparent text-sm text-[#F5F2EC] placeholder-[#9B948A]/60 focus:outline-none py-2"
                  />
                  <button
                    type="submit"
                    disabled={thinking || !promptInput.trim()}
                    className="rounded-xl bg-[#F5F2EC] hover:bg-[#E8925A] text-[#0D0C0B] font-semibold text-xs px-4 py-2.5 flex items-center gap-1.5 disabled:opacity-35 transition cursor-pointer shrink-0"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>{thinking ? "Thinking" : "Ask"}</span>
                  </button>
                </form>

                {webReplies.length > 0 && (
                  <div className="space-y-3">
                    {webReplies.slice(0, 4).map((w) => (
                      <div
                        key={w.id}
                        className="rounded-2xl bg-[#151311] border border-[#F5F2EC]/8 p-4 flex items-start gap-3.5"
                      >
                        <IraCharacter3D
                          variant="mini"
                          status="online"
                          imageSrc="/ira-companion.png"
                        />
                        <div className="flex-1 min-w-0 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs text-[#9B948A] truncate">
                              You: {w.prompt}
                            </span>
                            <span className="font-mono text-[10px] text-[#9B948A] shrink-0">
                              {w.latencyMs ? `${w.latencyMs}ms · ` : ""}
                              {w.time}
                            </span>
                          </div>
                          <div className="text-sm text-[#F5F2EC]">
                            {renderMessageBody(w.reply)}
                          </div>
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
                      onClick={() => setOverviewFeedMode("reader")}
                      className={`px-3.5 py-1.5 rounded-full text-xs font-mono transition cursor-pointer flex items-center gap-2 ${
                        overviewFeedMode === "reader"
                          ? "bg-[#F5F2EC] text-[#0D0C0B] font-medium"
                          : "bg-[#151311] text-[#9B948A] hover:text-[#F5F2EC] border border-[#F5F2EC]/8"
                      }`}
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-[#4ADE80]" />
                      Live Chat Reader ({data?.liveFeed?.length || 0})
                    </button>
                    <button
                      onClick={() => setOverviewFeedMode("commands")}
                      className={`px-3.5 py-1.5 rounded-full text-xs font-mono transition cursor-pointer ${
                        overviewFeedMode === "commands"
                          ? "bg-[#F5F2EC] text-[#0D0C0B] font-medium"
                          : "bg-[#151311] text-[#9B948A] hover:text-[#F5F2EC] border border-[#F5F2EC]/8"
                      }`}
                    >
                      Ira Commands ({data?.logs?.length || 0})
                    </button>
                  </div>

                  <button
                    onClick={fetchDashboard}
                    className="text-xs font-mono text-[#9B948A] hover:text-[#F5F2EC] flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="h-3 w-3" /> Sync
                  </button>
                </div>

                {overviewFeedMode === "reader" ? (
                  !data?.liveFeed || data.liveFeed.length === 0 ? (
                    <div className="rounded-2xl border border-[#F5F2EC]/8 bg-[#151311]/70 p-6 sm:p-8 space-y-3">
                      <p className="font-serif text-2xl text-[#F5F2EC]">
                        Listening continuously across all WhatsApp chats.
                      </p>
                      <p className="text-sm text-[#9B948A] leading-relaxed max-w-xl">
                        Every incoming and outgoing message across your groups
                        and DMs streams here automatically as Ira builds context,
                        learns your Voice DNA, and extracts memories in the
                        background.
                      </p>
                    </div>
                  ) : (
                    <div className="divide-y divide-[#F5F2EC]/8 border-y border-[#F5F2EC]/8">
                      {data.liveFeed.slice(0, 30).map((item) => (
                        <div key={item.id} className="py-3.5 space-y-1">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`font-mono text-[10px] uppercase tracking-wider shrink-0 ${
                                  item.fromMe
                                    ? "text-[#E8925A]"
                                    : "text-[#4ADE80]"
                                }`}
                              >
                                {item.fromMe ? "YOU" : item.senderName}
                              </span>
                              <span className="text-[#9B948A]">in</span>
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
                  <div className="rounded-2xl border border-[#F5F2EC]/8 bg-[#151311]/70 p-6 sm:p-8 space-y-4">
                    <p className="font-serif text-2xl text-[#F5F2EC]">
                      No Ira commands triggered yet.
                    </p>
                    <p className="text-sm text-[#9B948A] leading-relaxed max-w-xl">
                      Open any WhatsApp group, DM, or &quot;Message Yourself&quot; and
                      start a message with{" "}
                      <span className="font-mono text-[#E8925A]">Ira</span>.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 font-mono text-xs">
                      <div className="rounded-xl bg-[#0D0C0B] border border-[#F5F2EC]/8 px-3.5 py-2.5 text-[#F5F2EC]/85">
                        Ira remind me in 2 mins to test
                      </div>
                      <div className="rounded-xl bg-[#0D0C0B] border border-[#F5F2EC]/8 px-3.5 py-2.5 text-[#F5F2EC]/85">
                        Ira summarize this group
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="divide-y divide-[#F5F2EC]/8 border-y border-[#F5F2EC]/8">
                    {data.logs.slice(0, 20).map((log) => (
                      <div key={log.id} className="py-5 space-y-2.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2.5">
                            <span className="font-mono text-[10px] uppercase tracking-wider text-[#E8925A]">
                              {log.type.replace("_", " ")}
                            </span>
                            <span className="text-[#9B948A]">·</span>
                            <span className="text-xs font-medium text-[#F5F2EC]">
                              {log.chatName || log.chatId}
                            </span>
                          </div>
                          <span className="font-mono text-[11px] text-[#9B948A]">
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
                        <div className="text-sm text-[#F5F2EC]/95 pl-3.5 border-l border-[#F5F2EC]/12">
                          {renderMessageBody(log.output)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <div ref={streamEndRef} />
              </div>
            </div>
          )}

          {/* ========================================================
              SECTION 2: REMINDERS
             ======================================================== */}
          {section === "reminders" && (
            <div className="space-y-8">
              <div className="border-b border-[#F5F2EC]/8 pb-6 flex items-end justify-between gap-4">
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

              {(!data?.reminders || data.reminders.length === 0) ? (
                <div className="rounded-2xl border border-[#F5F2EC]/8 bg-[#151311]/70 p-8 text-center space-y-2">
                  <p className="font-serif text-2xl text-[#F5F2EC]">
                    No reminders scheduled
                  </p>
                  <p className="text-xs text-[#9B948A]">
                    Message{" "}
                    <code className="font-mono text-[#E8925A]">
                      Ira remind @name at 2PM...
                    </code>{" "}
                    or{" "}
                    <code className="font-mono text-[#E8925A]">
                      Ira har roz subah 9 baje...
                    </code>{" "}
                    on WhatsApp.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-[#F5F2EC]/8 border-y border-[#F5F2EC]/8">
                  {data.reminders.map((r) => (
                    <div
                      key={r.id}
                      className="py-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4"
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
                              <Repeat className="h-2.5 w-2.5" /> {r.recurrence}
                            </span>
                          )}
                          {r.targetChatName && (
                            <span className="text-[#9B948A]">
                              → {r.targetChatName}
                            </span>
                          )}
                        </div>
                        <h3 className="text-base font-medium text-[#F5F2EC]">
                          {r.taskDescription}
                        </h3>
                        <p className="text-xs text-[#9B948A] leading-relaxed">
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
                            {firingId === r.id ? "Sending..." : "Send now"}
                          </button>
                          <button
                            onClick={() =>
                              patchDashboard("cancel_reminder", { id: r.id })
                            }
                            className="rounded-lg border border-[#F5F2EC]/12 hover:border-[#F87171]/50 text-[#9B948A] hover:text-[#FCA5A5] text-xs px-3 py-1.5 transition cursor-pointer"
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
          )}

          {/* ========================================================
              SECTION 3: MASTER TASK LIST
             ======================================================== */}
          {section === "tasks" && (
            <div className="space-y-8">
              <div className="border-b border-[#F5F2EC]/8 pb-6 flex items-end justify-between">
                <div>
                  <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#E8925A]">
                    Execution
                  </p>
                  <h1 className="font-serif text-4xl text-[#F5F2EC] mt-1">
                    Master Task List
                  </h1>
                </div>
                <span className="font-mono text-xs text-[#9B948A]">
                  {pendingTasks.length} open
                </span>
              </div>

              {(!data?.tasks || data.tasks.length === 0) ? (
                <div className="rounded-2xl border border-[#F5F2EC]/8 bg-[#151311]/70 p-8 text-center space-y-2">
                  <p className="font-serif text-2xl text-[#F5F2EC]">
                    All clear
                  </p>
                  <p className="text-xs text-[#9B948A]">
                    Type{" "}
                    <code className="font-mono text-[#E8925A]">
                      Ira add task ...
                    </code>{" "}
                    in any WhatsApp chat to track items here.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-[#F5F2EC]/8 border-y border-[#F5F2EC]/8">
                  {data.tasks.map((t) => (
                    <div
                      key={t.id}
                      className="py-4 flex items-center justify-between gap-4"
                    >
                      <button
                        onClick={() => patchDashboard("toggle_task", { id: t.id })}
                        className="flex items-start gap-3.5 text-left flex-1 cursor-pointer group"
                      >
                        <span
                          className={`mt-0.5 h-5 w-5 rounded-md border flex items-center justify-center shrink-0 transition ${
                            t.status === "done"
                              ? "bg-[#E8925A] border-[#E8925A] text-[#0D0C0B]"
                              : "border-[#F5F2EC]/25 group-hover:border-[#E8925A]"
                          }`}
                        >
                          {t.status === "done" && <Check className="h-3.5 w-3.5" />}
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
                          <div className="flex items-center gap-2 mt-0.5 text-[11px] font-mono text-[#9B948A]">
                            {t.assigneeName && (
                              <span className="text-[#E8925A]">
                                @{t.assigneeName}
                              </span>
                            )}
                            {t.chatName && <span>{t.chatName}</span>}
                          </div>
                        </div>
                      </button>

                      <button
                        onClick={() => patchDashboard("delete_task", { id: t.id })}
                        className="p-2 text-[#9B948A] hover:text-[#FCA5A5] transition cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ========================================================
              SECTION 4: 3-LAYER MEMORY VAULT + A-TO-Z HISTORY SYNC
             ======================================================== */}
          {section === "memory" && (
            <div className="space-y-8">
              <div className="border-b border-[#F5F2EC]/8 pb-6 flex flex-wrap items-end justify-between gap-4">
                <div>
                  <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#E8925A]">
                    Second Brain & A-to-Z Archive
                  </p>
                  <h1 className="font-serif text-4xl text-[#F5F2EC] mt-1">
                    Long-Term Memory
                  </h1>
                </div>
                <span className="font-mono text-xs text-[#9B948A]">
                  {data?.memories?.length || 0} facts ·{" "}
                  {chatsList.filter((c) => c.historySummary).length} chats
                  digested
                </span>
              </div>

              {/* A-to-Z Full WhatsApp History Sync Engine Panel */}
              <div className="rounded-2xl border border-[#F5F2EC]/10 bg-[#151311] p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1 max-w-xl">
                    <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-[#E8925A]">
                      <span>Full A-to-Z WhatsApp History Sync</span>
                      {data?.historySync && data.historySync.phase !== "idle" && (
                        <span className="px-2 py-0.5 rounded-full bg-[#E8925A]/15 text-[#E8925A]">
                          {data.historySync.phase.replace("_", " ")}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[#9B948A] leading-relaxed">
                      Stream all past WhatsApp groups &amp; DMs from your phone so Ira builds a deep dossier for every chat, learns your exact Voice DNA from months of real texts, and automatically connects new messages to old history.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      disabled={syncBusy}
                      onClick={handleStartFullHistorySync}
                      className="rounded-xl bg-[#F5F2EC] hover:bg-[#E8925A] disabled:opacity-40 text-[#0D0C0B] font-semibold text-xs px-4 py-2.5 flex items-center gap-1.5 transition cursor-pointer"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${syncBusy ? "animate-spin" : ""}`}
                      />
                      <span>
                        {syncBusy
                          ? "Resetting for QR..."
                          : "Sync All Past Chats (Re-link QR Once)"}
                      </span>
                    </button>

                    <label className="rounded-xl border border-[#F5F2EC]/14 hover:border-[#E8925A]/60 bg-[#0D0C0B] text-[#F5F2EC] text-xs px-3.5 py-2.5 flex items-center gap-1.5 transition cursor-pointer">
                      <Upload className="h-3.5 w-3.5 text-[#E8925A]" />
                      <span>
                        {txtUploading ? "Importing..." : "Import .txt Export"}
                      </span>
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
                  <div className="rounded-xl border border-[#4ADE80]/25 bg-[#4ADE80]/10 px-3.5 py-2.5 text-xs text-[#BBF7D0]">
                    {syncNotice}
                  </div>
                )}

                {data?.historySync && data.historySync.phase !== "idle" && (
                  <div className="pt-3 border-t border-[#F5F2EC]/8 space-y-2">
                    <div className="flex items-center justify-between text-xs font-mono">
                      <span className="text-[#F5F2EC]">
                        {data.historySync.currentChatBeingRead
                          ? `Reading: ${data.historySync.currentChatBeingRead}`
                          : data.historySync.phase === "completed"
                            ? "Full history archive connected to live chats"
                            : "Waiting for WhatsApp history chunks..."}
                      </span>
                      <span className="text-[#E8925A]">
                        {data.historySync.totalMessagesReceived} msgs ·{" "}
                        {data.historySync.chatsDigested}/
                        {data.historySync.chatsQueuedForDigest} chats ·{" "}
                        {data.historySync.memoriesExtracted} memories
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-[#0D0C0B] overflow-hidden">
                      <div
                        className="h-full bg-[#E8925A] transition-all duration-500"
                        style={{
                          width: `${
                            data.historySync.phase === "completed"
                              ? 100
                              : data.historySync.chatsQueuedForDigest > 0
                                ? Math.max(
                                    12,
                                    Math.round(
                                      (data.historySync.chatsDigested /
                                        data.historySync.chatsQueuedForDigest) *
                                        100
                                    )
                                  )
                                : Math.max(10, data.historySync.waSyncProgress || 10)
                          }%`,
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Clean Add Memory Strip */}
              <form
                onSubmit={handleAddMemory}
                className="rounded-2xl border border-[#F5F2EC]/10 bg-[#151311] p-4 grid grid-cols-1 sm:grid-cols-12 gap-3"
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
                  className="sm:col-span-3 rounded-xl bg-[#0D0C0B] border border-[#F5F2EC]/10 px-3 py-2.5 text-xs text-[#F5F2EC]"
                >
                  <option value="owner_profile">Owner Profile</option>
                  <option value="people">People</option>
                  <option value="chat_specific">Chat Context</option>
                  <option value="general_notes">General Note</option>
                </select>
                <input
                  type="text"
                  value={memKey}
                  onChange={(e) => setMemKey(e.target.value)}
                  placeholder="Topic / Label"
                  className="sm:col-span-3 rounded-xl bg-[#0D0C0B] border border-[#F5F2EC]/10 px-3 py-2.5 text-xs text-[#F5F2EC] placeholder-[#9B948A]/60 focus:outline-none focus:border-[#E8925A]"
                />
                <input
                  type="text"
                  value={memContent}
                  onChange={(e) => setMemContent(e.target.value)}
                  placeholder="What should Ira remember forever?"
                  className="sm:col-span-4 rounded-xl bg-[#0D0C0B] border border-[#F5F2EC]/10 px-3 py-2.5 text-xs text-[#F5F2EC] placeholder-[#9B948A]/60 focus:outline-none focus:border-[#E8925A]"
                />
                <button
                  type="submit"
                  className="sm:col-span-2 rounded-xl bg-[#F5F2EC] hover:bg-[#E8925A] text-[#0D0C0B] font-semibold text-xs py-2.5 px-3 flex items-center justify-center gap-1 transition cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" /> Save
                </button>
              </form>

              {/* Filter Pills */}
              <div className="flex items-center gap-2 flex-wrap">
                {[
                  ["all", "All"],
                  ["owner_profile", "Owner"],
                  ["people", "People"],
                  ["chat_specific", "Chats"],
                  ["general_notes", "Notes"],
                ].map(([val, label]) => (
                  <button
                    key={val}
                    onClick={() => setMemFilter(val)}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-mono transition cursor-pointer ${
                      memFilter === val
                        ? "bg-[#F5F2EC] text-[#0D0C0B] font-medium"
                        : "bg-[#151311] text-[#9B948A] hover:text-[#F5F2EC] border border-[#F5F2EC]/8"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {filteredMemories.length === 0 ? (
                <div className="rounded-2xl border border-[#F5F2EC]/8 bg-[#151311]/70 p-8 text-center text-xs text-[#9B948A]">
                  Nothing stored here yet. Ira also quietly saves durable facts
                  from your conversations automatically.
                </div>
              ) : (
                <div className="divide-y divide-[#F5F2EC]/8 border-y border-[#F5F2EC]/8">
                  {filteredMemories.map((m) => (
                    <div
                      key={m.id}
                      className="py-4 flex items-start justify-between gap-4"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-wider">
                          <span className="text-[#E8925A]">
                            {m.category.replace("_", " ")}
                          </span>
                          <span className="text-[#9B948A]">·</span>
                          <span className="text-[#9B948A]">
                            {m.source === "auto" ? "Auto-learned" : "Saved"}
                          </span>
                        </div>
                        <div className="text-sm font-medium text-[#F5F2EC]">
                          {m.key}
                          {m.personName ? ` — ${m.personName}` : ""}
                        </div>
                        <p className="text-xs text-[#9B948A] leading-relaxed">
                          {m.content}
                        </p>
                      </div>
                      <button
                        onClick={() =>
                          patchDashboard("delete_memory", { id: m.id })
                        }
                        className="p-2 text-[#9B948A] hover:text-[#FCA5A5] transition cursor-pointer shrink-0"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ========================================================
              SECTION 5: VOICE DNA + REAL WHATSAPP CHATS TONE
             ======================================================== */}
          {section === "voice" && (
            <div className="space-y-10">
              <div className="border-b border-[#F5F2EC]/8 pb-6 flex flex-wrap items-end justify-between gap-4">
                <div>
                  <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#E8925A]">
                    Persona & Tone
                  </p>
                  <h1 className="font-serif text-4xl text-[#F5F2EC] mt-1">
                    {data?.config?.ownerName || "Tanish"}&apos;s Voice DNA
                  </h1>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs text-[#9B948A]">Default tone:</span>
                  <select
                    value={data?.persona?.defaultTone || "casual"}
                    onChange={(e) =>
                      patchDashboard("update_persona", {
                        payload: { defaultTone: e.target.value },
                      })
                    }
                    className="rounded-xl bg-[#151311] border border-[#F5F2EC]/12 px-3 py-1.5 text-xs text-[#F5F2EC]"
                  >
                    <option value="casual">Casual Hinglish</option>
                    <option value="professional">Professional</option>
                  </select>
                </div>
              </div>

              {/* Voice DNA Editor */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="font-mono text-xs uppercase tracking-wider text-[#9B948A]">
                    Distilled Speaking Style ({data?.persona?.styleSamples?.length || 0} / 80 samples learned)
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      disabled={voiceBusy}
                      onClick={() => patchDashboard("reanalyze_style")}
                      className="text-xs font-mono text-[#9B948A] hover:text-[#F5F2EC] px-2.5 py-1 cursor-pointer"
                    >
                      Re-analyze
                    </button>
                    <button
                      disabled={voiceBusy || !voiceDirty}
                      onClick={handleSaveVoice}
                      className="rounded-lg bg-[#F5F2EC] hover:bg-[#E8925A] disabled:opacity-30 text-[#0D0C0B] text-xs font-semibold px-3.5 py-1.5 transition cursor-pointer"
                    >
                      Save DNA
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

              {/* Fast-Train Paste Box */}
              <div className="space-y-3">
                <label className="font-mono text-xs uppercase tracking-wider text-[#9B948A] block">
                  Fast-Train with Your Real Messages (Optional)
                </label>
                <textarea
                  rows={3}
                  value={sampleBatch}
                  onChange={(e) => setSampleBatch(e.target.value)}
                  placeholder="Paste 5–10 of your own WhatsApp texts (one per line) so Ira picks up your exact slang & cadence right away..."
                  className="w-full rounded-2xl bg-[#151311] border border-[#F5F2EC]/10 p-4 text-xs text-[#F5F2EC] placeholder-[#9B948A]/50 focus:outline-none focus:border-[#E8925A]"
                />
                <button
                  disabled={voiceBusy || !sampleBatch.trim()}
                  onClick={handleTrainSamples}
                  className="rounded-xl bg-[#F5F2EC] hover:bg-[#E8925A] disabled:opacity-30 text-[#0D0C0B] font-semibold text-xs px-5 py-2.5 transition cursor-pointer"
                >
                  {voiceBusy ? "Analyzing..." : "Train Ira on these messages"}
                </button>
              </div>

              {/* Per-Chat Tone Override for Real WhatsApp Groups */}
              <div className="space-y-4 pt-4 border-t border-[#F5F2EC]/8">
                <div className="flex items-center gap-2">
                  <Sliders className="h-4 w-4 text-[#E8925A]" />
                  <h2 className="font-mono text-xs uppercase tracking-wider text-[#9B948A]">
                    Per-Chat Tone Rules ({chatsList.length} chats seen)
                  </h2>
                </div>

                {chatsList.length === 0 ? (
                  <p className="text-xs text-[#9B948A]">
                    Active WhatsApp groups & DMs appear here automatically as
                    you chat.
                  </p>
                ) : (
                  <div className="divide-y divide-[#F5F2EC]/8 border-y border-[#F5F2EC]/8">
                    {chatsList.map((chat) => (
                      <div
                        key={chat.chatId}
                        className="py-3.5 flex items-center justify-between gap-4"
                      >
                        <div className="min-w-0">
                          <div className="text-sm text-[#F5F2EC] truncate">
                            {chat.name}
                          </div>
                          <div className="font-mono text-[10px] text-[#9B948A] flex items-center gap-1.5 flex-wrap">
                            <span>{chat.isGroup ? "Group" : "Direct"}</span>
                            {chat.messageCount ? (
                              <>
                                <span>·</span>
                                <span className="text-[#E8925A]">
                                  {chat.messageCount} msgs read
                                </span>
                              </>
                            ) : null}
                            {chat.historySummary ? (
                              <>
                                <span>·</span>
                                <span className="text-[#4ADE80]">
                                  History connected
                                </span>
                              </>
                            ) : null}
                          </div>
                          {chat.historySummary ? (
                            <p className="text-xs text-[#9B948A] mt-1 leading-relaxed max-w-xl">
                              {chat.historySummary}
                            </p>
                          ) : chat.lastMessagePreview ? (
                            <p className="text-xs text-[#9B948A] truncate mt-0.5 max-w-md">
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
                          className="rounded-lg bg-[#151311] border border-[#F5F2EC]/12 px-3 py-1.5 text-xs text-[#F5F2EC] shrink-0"
                        >
                          <option value="auto">Auto</option>
                          <option value="casual">Casual Hinglish</option>
                          <option value="professional">Professional</option>
                        </select>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ========================================================
              SECTION 6: WHATSAPP LINK & 6-LAYER ANTI-BAN SHIELD
             ======================================================== */}
          {section === "shield" && (
            <div className="space-y-8">
              <div className="border-b border-[#F5F2EC]/8 pb-6 flex flex-wrap items-end justify-between gap-4">
                <div>
                  <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#E8925A]">
                    Safety & Infrastructure
                  </p>
                  <h1 className="font-serif text-4xl text-[#F5F2EC] mt-1">
                    WhatsApp Link & Anti-Ban Shield
                  </h1>
                </div>
                <span
                  className={`font-mono text-xs px-3 py-1 rounded-full border ${
                    isConnected
                      ? "border-[#4ADE80]/30 bg-[#4ADE80]/10 text-[#4ADE80]"
                      : "border-[#E8925A]/30 bg-[#E8925A]/10 text-[#E8925A]"
                  }`}
                >
                  {isConnected
                    ? "CONNECTED 24/7"
                    : data?.workerStatus?.state?.toUpperCase() || "OFFLINE"}
                </span>
              </div>

              {/* Connection Details */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 py-2">
                <div>
                  <div className="font-mono text-[11px] text-[#9B948A] uppercase">
                    Linked Account
                  </div>
                  <div className="text-base font-medium text-[#F5F2EC] mt-1">
                    {data?.workerStatus?.ownerName || "Not linked"}
                  </div>
                  <div className="font-mono text-[11px] text-[#9B948A] mt-0.5 truncate">
                    {data?.workerStatus?.ownerJid || "—"}
                  </div>
                </div>
                <div>
                  <div className="font-mono text-[11px] text-[#9B948A] uppercase">
                    Minute Rate Cap
                  </div>
                  <div className="font-serif text-3xl text-[#F5F2EC] mt-1">
                    {data?.antiBan?.sentLastMinute ?? 0}
                    <span className="text-lg text-[#9B948A]">
                      {" "}
                      / {data?.antiBan?.maxPerMinute ?? 6}
                    </span>
                  </div>
                </div>
                <div>
                  <div className="font-mono text-[11px] text-[#9B948A] uppercase">
                    Hourly Rate Cap
                  </div>
                  <div className="font-serif text-3xl text-[#F5F2EC] mt-1">
                    {data?.antiBan?.sentLastHour ?? 0}
                    <span className="text-lg text-[#9B948A]">
                      {" "}
                      / {data?.antiBan?.maxPerHour ?? 40}
                    </span>
                  </div>
                </div>
              </div>

              {/* 6-Layer Anti-Ban Checklist */}
              <div className="divide-y divide-[#F5F2EC]/8 border-y border-[#F5F2EC]/8 text-sm">
                {[
                  [
                    "Stealth Fingerprint",
                    "Standard Windows Chrome handshake (zero bot metadata)",
                  ],
                  [
                    "Human Pacing & Typing",
                    "Random reading jitter + proportional typing indicator",
                  ],
                  [
                    "Velocity Circuit Breaker",
                    "Hard 6/min & 40/hr ceiling + 3s per-chat cooldown",
                  ],
                  [
                    "Single-Instance Lock",
                    data?.antiBan?.workerLockOwner || "Active on Render Worker",
                  ],
                  [
                    "Session Persistence",
                    "Upstash Redis (Mumbai ap-south-1) + 10m QStash Keep-Alive",
                  ],
                  [
                    "Owner-Only & Loop Shield",
                    "Strict fromMe=true + Signature loop guard + Kill Switch",
                  ],
                ].map(([label, desc]) => (
                  <div
                    key={label}
                    className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-1"
                  >
                    <span className="font-medium text-[#F5F2EC]">{label}</span>
                    <span className="text-xs font-mono text-[#9B948A]">
                      {desc}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </main>

      {/* ============================================================
          MOBILE BOTTOM NAVIGATION BAR (App-Grade Ergonomics)
         ============================================================ */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-[#0D0C0B]/92 backdrop-blur-xl border-t border-[#F5F2EC]/10 px-2 py-2 grid grid-cols-6 gap-1">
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
              <span className="text-[10px] font-medium truncate">
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
