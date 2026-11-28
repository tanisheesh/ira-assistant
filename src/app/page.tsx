"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Activity,
  Bell,
  Brain,
  CheckCircle2,
  Clock,
  Cpu,
  Fingerprint,
  KeyRound,
  ListTodo,
  Lock,
  LogOut,
  Mail,
  MessageSquare,
  PauseCircle,
  Play,
  PlayCircle,
  Plus,
  QrCode,
  RefreshCw,
  Repeat,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  Zap,
} from "lucide-react";

interface WebChatMessage {
  id: string;
  fromMe: boolean;
  isIraReply?: boolean;
  text: string;
  time: string;
  latencyMs?: number;
}

interface DashboardState {
  ownerEmail?: string;
  config: {
    assistantName: string;
    ownerName: string;
    timezone: string;
    groqConfigured: boolean;
    groqModel: string;
    groqFastModel: string;
    redisConfigured: boolean;
    qstashConfigured: boolean;
  };
  settings: {
    paused: boolean;
    updatedAt: string;
  };
  antiBan: {
    paused: boolean;
    sentLastMinute: number;
    sentLastHour: number;
    maxPerMinute: number;
    maxPerHour: number;
    chatCooldownMs: number;
    circuitTripped: boolean;
    lastSendAt: string | null;
    workerLockOwner: string | null;
  };
  workerStatus: {
    state: "connected" | "connecting" | "qr_ready" | "disconnected" | "standby";
    qrDataUrl?: string | null;
    ownerJid?: string | null;
    ownerName?: string | null;
    lastHeartbeat: string;
    uptimeSeconds: number;
    reconnectCount?: number;
  };
  chatsMeta: Record<
    string,
    {
      chatId: string;
      name: string;
      isGroup: boolean;
      tone: "auto" | "casual" | "professional";
      updatedAt: string;
    }
  >;
  persona: {
    voiceDna: string;
    defaultTone: "casual" | "professional";
    styleSamples: Array<{
      text: string;
      capturedAt: string;
      chatType: "group" | "dm";
    }>;
    samplesSinceAnalysis: number;
    lastAnalyzedAt: string | null;
    customRules: string[];
  };
  reminders: Array<{
    id: string;
    chatId: string;
    chatName?: string;
    targetChatName?: string;
    triggerAt: string;
    recurrence: "none" | "daily" | "weekdays" | "weekly" | "monthly";
    taskDescription: string;
    reminderMessage: string;
    mentionedJids: string[];
    status: "pending" | "sent" | "cancelled" | "failed";
  }>;
  tasks: Array<{
    id: string;
    title: string;
    chatName?: string;
    assigneeName?: string;
    status: "pending" | "done";
    createdAt: string;
  }>;
  memories: Array<{
    id: string;
    category: "owner_profile" | "people" | "chat_specific" | "general_notes";
    key: string;
    content: string;
    personName?: string;
    source: "explicit" | "auto";
    tags: string[];
  }>;
  logs: Array<{
    id: string;
    timestamp: string;
    type: string;
    chatId: string;
    chatName?: string;
    input?: string;
    output: string;
    latencyMs?: number;
  }>;
}

function formatUptime(sec?: number): string {
  if (!sec || sec < 0) return "0m";
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  if (hrs >= 24) {
    const days = Math.floor(hrs / 24);
    return `${days}d ${hrs % 24}h`;
  }
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m`;
}

function renderFormattedText(raw: string) {
  const lines = raw.split("\n");
  return lines.map((line, i) => {
    if (line.trim().startsWith(">")) {
      const quoteContent = line.replace(/^>\s*/, "");
      return (
        <div
          key={i}
          className="mt-2 border-l-4 border-[#00a884] bg-black/25 px-2.5 py-1 text-xs italic text-emerald-300/90 rounded-r"
        >
          {quoteContent}
        </div>
      );
    }
    return (
      <p key={i} className="leading-relaxed min-h-[1.05rem] break-words">
        {line}
      </p>
    );
  });
}

export default function IraDashboardPage() {
  // Owner-Only Email Login Gate
  const [authChecking, setAuthChecking] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [ownerEmail, setOwnerEmail] = useState<string | null>(null);
  const [loginEmail, setLoginEmail] = useState("");
  const [loginCode, setLoginCode] = useState("");
  const [otpStep, setOtpStep] = useState<"email" | "code">("email");
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authInfo, setAuthInfo] = useState<string | null>(null);

  const [data, setData] = useState<DashboardState | null>(null);
  const [leftTab, setLeftTab] = useState<"activity" | "chats" | "console">(
    "activity"
  );
  const [activeTab, setActiveTab] = useState<
    "reminders" | "tasks" | "memories" | "persona" | "shield"
  >("reminders");

  // Private Web Console (talks directly to Ira's real brain without sending fake group messages)
  const [consoleInput, setConsoleInput] = useState("");
  const [consoleSending, setConsoleSending] = useState(false);
  const [consoleMessages, setConsoleMessages] = useState<WebChatMessage[]>([]);
  const [firingId, setFiringId] = useState<string | null>(null);

  // Persona tab state
  const [voiceDnaDraft, setVoiceDnaDraft] = useState("");
  const [voiceDnaDirty, setVoiceDnaDirty] = useState(false);
  const [sampleBatchText, setSampleBatchText] = useState("");
  const [personaBusy, setPersonaBusy] = useState(false);

  // Memory tab state
  const [memCategoryFilter, setMemCategoryFilter] = useState<string>("all");
  const [newMemKey, setNewMemKey] = useState("");
  const [newMemContent, setNewMemContent] = useState("");
  const [newMemCategory, setNewMemCategory] = useState<
    "owner_profile" | "people" | "chat_specific" | "general_notes"
  >("owner_profile");

  const consoleEndRef = useRef<HTMLDivElement | null>(null);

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
        if (!voiceDnaDirty && json.persona?.voiceDna) {
          setVoiceDnaDraft(json.persona.voiceDna);
        }
      }
    } catch (err) {
      console.error("Failed to fetch dashboard:", err);
    }
  };

  useEffect(() => {
    const checkSession = async () => {
      try {
        const res = await fetch("/api/auth/me");
        const json = await res.json();
        if (json.authenticated) {
          setAuthenticated(true);
          setOwnerEmail(json.email || null);
        } else {
          setAuthenticated(false);
        }
      } catch {
        setAuthenticated(false);
      } finally {
        setAuthChecking(false);
      }
    };
    checkSession();
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    fetchDashboard();
    const timer = setInterval(fetchDashboard, 4000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticated]);

  useEffect(() => {
    consoleEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [consoleMessages]);

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loginEmail.trim() || authLoading) return;
    setAuthLoading(true);
    setAuthError(null);
    setAuthInfo(null);
    try {
      const res = await fetch("/api/auth/request-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: loginEmail.trim() }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setAuthError(json.message || "Access denied.");
      } else {
        setAuthInfo(json.message);
        setOtpStep("code");
      }
    } catch {
      setAuthError("Network error. Please try again.");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loginCode.trim() || authLoading) return;
    setAuthLoading(true);
    setAuthError(null);
    try {
      const res = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: loginEmail.trim(),
          code: loginCode.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setAuthError(json.message || "Invalid login code.");
      } else {
        setAuthenticated(true);
        setOwnerEmail(json.email || loginEmail.trim());
        setLoginCode("");
        setOtpStep("email");
      }
    } catch {
      setAuthError("Verification failed. Please try again.");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    setAuthenticated(false);
    setOwnerEmail(null);
    setData(null);
  };

  const handleSendConsolePrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = consoleInput.trim();
    if (!raw || consoleSending) return;

    const assistantName = data?.config?.assistantName || "Ira";
    // Automatically prefix wake word in the private web console if user omitted it
    const textWithWake = new RegExp(`^[@/]?${assistantName}\\b`, "i").test(raw)
      ? raw
      : `${assistantName} ${raw}`;

    const nowTime = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });

    setConsoleMessages((prev) => [
      ...prev,
      { id: `u_${Date.now()}`, fromMe: true, text: raw, time: nowTime },
    ]);
    setConsoleInput("");
    setConsoleSending(true);

    try {
      const ownerJid = data?.workerStatus?.ownerJid || "web_console@local";
      const res = await fetch("/api/webhook", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chatId: ownerJid,
          chatName: "Private Web Console",
          isGroup: false,
          senderJid: ownerJid,
          senderName: data?.config?.ownerName || "Tanish",
          ownerJid,
          fromMe: true,
          text: textWithWake,
          mentionedJids: [],
          simulateOnly: true,
        }),
      });
      const result = await res.json();
      if (result.triggered && result.replyText) {
        setConsoleMessages((prev) => [
          ...prev,
          {
            id: `ira_${Date.now()}`,
            fromMe: false,
            isIraReply: true,
            text: result.replyText,
            time: new Date().toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            }),
            latencyMs: result.latencyMs,
          },
        ]);
      }
      await fetchDashboard();
    } finally {
      setConsoleSending(false);
    }
  };

  const handleFireReminderNow = async (reminderId: string) => {
    setFiringId(reminderId);
    try {
      await fetch("/api/remind", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reminderId }),
      });
      await fetchDashboard();
    } finally {
      setFiringId(null);
    }
  };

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

  const handleSavePersona = async () => {
    setPersonaBusy(true);
    try {
      await patchDashboard("update_persona", {
        payload: { voiceDna: voiceDnaDraft },
      });
      setVoiceDnaDirty(false);
    } finally {
      setPersonaBusy(false);
    }
  };

  const handleTrainSamples = async () => {
    if (!sampleBatchText.trim()) return;
    setPersonaBusy(true);
    try {
      await patchDashboard("train_style_samples", {
        payload: { samplesText: sampleBatchText },
      });
      setSampleBatchText("");
      setVoiceDnaDirty(false);
    } finally {
      setPersonaBusy(false);
    }
  };

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMemKey.trim() || !newMemContent.trim()) return;
    await patchDashboard("add_memory", {
      payload: {
        category: newMemCategory,
        key: newMemKey.trim(),
        content: newMemContent.trim(),
      },
    });
    setNewMemKey("");
    setNewMemContent("");
  };

  const pendingReminders =
    data?.reminders.filter((r) => r.status === "pending") || [];
  const filteredMemories =
    data?.memories.filter(
      (m) => memCategoryFilter === "all" || m.category === memCategoryFilter
    ) || [];
  const chatsList = Object.values(data?.chatsMeta || {}).sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
  const isPaused = Boolean(data?.settings?.paused);
  const isConnected = data?.workerStatus?.state === "connected";

  // Loading session check
  if (authChecking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#0b141a] text-[#8696a0]">
        <div className="flex items-center gap-3 text-sm">
          <Sparkles className="h-5 w-5 text-[#00a884] animate-pulse" />
          <span>Verifying owner session...</span>
        </div>
      </div>
    );
  }

  // Owner-Only Email Login Gate
  if (!authenticated) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#0b141a] p-6">
        <div className="w-full max-w-md rounded-2xl border border-[#222e35] bg-[#111b21] p-7 shadow-2xl space-y-6">
          <div className="flex flex-col items-center text-center space-y-2.5">
            <div className="h-12 w-12 rounded-2xl bg-gradient-to-br from-[#00a884] to-[#005c4b] flex items-center justify-center shadow-lg shadow-[#00a884]/25">
              <Lock className="h-6 w-6 text-white" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white">
                Ira Command Center
              </h1>
              <p className="text-xs text-[#8696a0] mt-1">
                Private Owner-Only Access • Verified via Email OTP
              </p>
            </div>
          </div>

          {authError && (
            <div className="rounded-xl bg-rose-950/50 border border-rose-700/50 px-3.5 py-2.5 text-xs text-rose-200">
              {authError}
            </div>
          )}

          {authInfo && (
            <div className="rounded-xl bg-emerald-950/50 border border-emerald-700/50 px-3.5 py-2.5 text-xs text-emerald-200">
              {authInfo}
            </div>
          )}

          {otpStep === "email" ? (
            <form onSubmit={handleRequestOtp} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#d1d7db] flex items-center gap-1.5">
                  <Mail className="h-3.5 w-3.5 text-[#00a884]" />
                  Owner Email Address
                </label>
                <input
                  type="email"
                  required
                  autoFocus
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="Enter your authorized email..."
                  className="w-full bg-[#202c33] text-sm text-white placeholder-[#8696a0] px-4 py-3 rounded-xl border border-[#2a3942] focus:outline-none focus:border-[#00a884]"
                />
              </div>

              <button
                type="submit"
                disabled={authLoading || !loginEmail.trim()}
                className="w-full bg-[#00a884] hover:bg-[#029072] disabled:opacity-50 text-[#0b141a] font-semibold py-3 rounded-xl text-sm transition cursor-pointer"
              >
                {authLoading ? "Sending 6-digit code..." : "Send Email Login Code"}
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#d1d7db] flex items-center gap-1.5">
                  <KeyRound className="h-3.5 w-3.5 text-[#00a884]" />
                  6-Digit Login Code (sent to {loginEmail})
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  autoFocus
                  value={loginCode}
                  onChange={(e) =>
                    setLoginCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  placeholder="000000"
                  className="w-full bg-[#202c33] text-center text-2xl tracking-[0.35em] font-bold text-[#00a884] placeholder-[#8696a0]/40 px-4 py-3 rounded-xl border border-[#2a3942] focus:outline-none focus:border-[#00a884]"
                />
              </div>

              <button
                type="submit"
                disabled={authLoading || loginCode.length !== 6}
                className="w-full bg-[#00a884] hover:bg-[#029072] disabled:opacity-50 text-[#0b141a] font-semibold py-3 rounded-xl text-sm transition cursor-pointer"
              >
                {authLoading ? "Verifying..." : "Unlock Ira Dashboard"}
              </button>

              <button
                type="button"
                onClick={() => {
                  setOtpStep("email");
                  setLoginCode("");
                  setAuthError(null);
                  setAuthInfo(null);
                }}
                className="w-full text-xs text-[#8696a0] hover:text-white py-1 cursor-pointer"
              >
                ← Change email or request a new code
              </button>
            </form>
          )}

          <div className="pt-2 border-t border-[#222e35] text-center text-[11px] text-[#8696a0]">
            Protected by HttpOnly HMAC Session • Strict Email Allowlist • 30-day persistence
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#0b141a] text-[#e9edef]">
      {/* Top Navbar */}
      <header className="border-b border-[#222e35] bg-[#111b21] px-6 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-[#00a884] to-[#005c4b] flex items-center justify-center shadow-lg shadow-[#00a884]/20">
            <Sparkles className="h-5 w-5 text-white" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg font-bold tracking-tight text-white">
                {data?.config?.assistantName || "Ira"} — Command Center
              </h1>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#00a884]/15 px-2.5 py-0.5 text-xs font-medium text-[#00a884] border border-[#00a884]/30">
                <Lock className="h-3 w-3" /> {data?.config?.ownerName || "Tanish"} Only
              </span>
              {isPaused && (
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-2.5 py-0.5 text-xs font-semibold text-rose-300 border border-rose-500/40">
                  <PauseCircle className="h-3 w-3" /> PAUSED
                </span>
              )}
            </div>
            <p className="text-xs text-[#8696a0]">
              {isConnected
                ? `Connected to ${data?.workerStatus?.ownerName || "WhatsApp"} (${data?.workerStatus?.ownerJid?.split("@")[0]}) • Uptime ${formatUptime(data?.workerStatus?.uptimeSeconds)}`
                : "24/7 Personal WhatsApp AI • Full Context • Style Cloning • Anti-Ban Shield"}
            </p>
          </div>
        </div>

        {/* Status Controls */}
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <button
            onClick={() =>
              patchDashboard("toggle_pause", { payload: { paused: !isPaused } })
            }
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 border font-medium transition cursor-pointer ${
              isPaused
                ? "bg-emerald-950/60 border-emerald-600/60 text-emerald-300 hover:bg-emerald-900/60"
                : "bg-rose-950/40 border-rose-700/50 text-rose-300 hover:bg-rose-950/70"
            }`}
          >
            {isPaused ? (
              <>
                <PlayCircle className="h-3.5 w-3.5" /> Resume Ira
              </>
            ) : (
              <>
                <PauseCircle className="h-3.5 w-3.5" /> Kill Switch
              </>
            )}
          </button>

          <div className="hidden md:flex items-center gap-1.5 rounded-lg px-3 py-1.5 border bg-emerald-950/40 border-emerald-700/50 text-emerald-300">
            <Cpu className="h-3.5 w-3.5" />
            <span>{data?.config?.groqModel || "openai/gpt-oss-120b"}</span>
          </div>

          <button
            onClick={() => setActiveTab("shield")}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 border transition cursor-pointer ${
              isConnected
                ? "bg-emerald-950/40 border-emerald-700/50 text-emerald-300"
                : data?.workerStatus?.state === "qr_ready"
                  ? "bg-sky-950/40 border-sky-700/50 text-sky-300 animate-pulse"
                  : "bg-[#202c33] border-[#2a3942] text-[#8696a0]"
            }`}
          >
            <Shield className="h-3.5 w-3.5" />
            <span>
              {isConnected
                ? "WhatsApp Live"
                : data?.workerStatus?.state === "qr_ready"
                  ? "Scan QR Code"
                  : data?.workerStatus?.state || "Connecting..."}
            </span>
          </button>

          <button
            onClick={handleLogout}
            title={ownerEmail ? `Signed in as ${ownerEmail}` : "Sign out"}
            className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 border border-[#2a3942] bg-[#202c33] hover:bg-[#2a3942] text-[#d1d7db] transition cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Logout</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1650px] w-full mx-auto p-6 space-y-5">
        {/* Live QR Banner (only shown if WhatsApp needs linking!) */}
        {!isConnected && data?.workerStatus?.state === "qr_ready" && data.workerStatus.qrDataUrl && (
          <div className="rounded-2xl border border-sky-700/50 bg-[#111b21] p-5 flex flex-col sm:flex-row items-center gap-6 shadow-xl">
            <div className="bg-white p-3 rounded-xl shrink-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={data.workerStatus.qrDataUrl}
                alt="WhatsApp QR Code"
                className="w-44 h-44"
              />
            </div>
            <div className="space-y-2 text-sm">
              <div className="text-xs font-bold uppercase tracking-wider text-sky-300">
                Link Your WhatsApp Account
              </div>
              <h2 className="text-lg font-bold text-white">
                Scan this QR code from your phone to activate Ira 24/7
              </h2>
              <p className="text-xs text-[#8696a0] leading-relaxed">
                Open <strong>WhatsApp → Linked Devices → Link a Device</strong> and scan. Once linked, your session is permanently saved in Upstash Redis — you won&apos;t have to scan again!
              </p>
            </div>
          </div>
        )}

        {/* Top 4 Live Telemetry KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-xl border border-[#222e35] bg-[#111b21] p-4">
            <div className="text-[11px] uppercase tracking-wider text-[#8696a0] flex items-center justify-between">
              <span>WhatsApp Bridge</span>
              <Activity className="h-3.5 w-3.5 text-[#00a884]" />
            </div>
            <div className="mt-1.5 text-lg font-bold text-white flex items-center gap-2">
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  isConnected ? "bg-emerald-400" : "bg-amber-400"
                }`}
              />
              {isConnected ? "Online 24/7" : data?.workerStatus?.state || "Offline"}
            </div>
            <div className="text-[11px] text-[#8696a0] mt-0.5">
              Uptime: {formatUptime(data?.workerStatus?.uptimeSeconds)} • Active Chats: {chatsList.length}
            </div>
          </div>

          <div className="rounded-xl border border-[#222e35] bg-[#111b21] p-4">
            <div className="text-[11px] uppercase tracking-wider text-[#8696a0] flex items-center justify-between">
              <span>Pending Reminders</span>
              <Bell className="h-3.5 w-3.5 text-amber-400" />
            </div>
            <div className="mt-1.5 text-lg font-bold text-white">
              {pendingReminders.length}
            </div>
            <div className="text-[11px] text-[#8696a0] mt-0.5">
              Total scheduled: {data?.reminders?.length || 0}
            </div>
          </div>

          <div className="rounded-xl border border-[#222e35] bg-[#111b21] p-4">
            <div className="text-[11px] uppercase tracking-wider text-[#8696a0] flex items-center justify-between">
              <span>Long-Term Memory</span>
              <Brain className="h-3.5 w-3.5 text-sky-400" />
            </div>
            <div className="mt-1.5 text-lg font-bold text-white">
              {data?.memories?.length || 0} facts
            </div>
            <div className="text-[11px] text-[#8696a0] mt-0.5">
              Style samples learned: {data?.persona?.styleSamples?.length || 0} / 80
            </div>
          </div>

          <div className="rounded-xl border border-[#222e35] bg-[#111b21] p-4">
            <div className="text-[11px] uppercase tracking-wider text-[#8696a0] flex items-center justify-between">
              <span>Anti-Ban Shield</span>
              <ShieldCheck className="h-3.5 w-3.5 text-[#00a884]" />
            </div>
            <div className="mt-1.5 text-lg font-bold text-emerald-300">
              {data?.antiBan?.circuitTripped ? "Cooldown" : "Protected"}
            </div>
            <div className="text-[11px] text-[#8696a0] mt-0.5">
              {data?.antiBan?.sentLastMinute ?? 0}/{data?.antiBan?.maxPerMinute ?? 6} min • {data?.antiBan?.sentLastHour ?? 0}/{data?.antiBan?.maxPerHour ?? 40} hr
            </div>
          </div>
        </div>

        {/* Main 12-Col Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* LEFT 7 COLS: Live WhatsApp Activity + Active Chats Tone Control + Direct Private Console */}
          <section className="lg:col-span-7 flex flex-col rounded-2xl border border-[#222e35] bg-[#111b21] overflow-hidden shadow-2xl">
            <div className="grid grid-cols-3 bg-[#202c33] border-b border-[#2a3942] text-xs font-medium">
              <button
                onClick={() => setLeftTab("activity")}
                className={`py-3.5 flex items-center justify-center gap-1.5 border-b-2 transition cursor-pointer ${
                  leftTab === "activity"
                    ? "border-[#00a884] text-[#00a884] bg-[#111b21]/60"
                    : "border-transparent text-[#8696a0] hover:text-white"
                }`}
              >
                <Activity className="h-4 w-4" />
                <span>Live Activity ({data?.logs?.length || 0})</span>
              </button>

              <button
                onClick={() => setLeftTab("chats")}
                className={`py-3.5 flex items-center justify-center gap-1.5 border-b-2 transition cursor-pointer ${
                  leftTab === "chats"
                    ? "border-[#00a884] text-[#00a884] bg-[#111b21]/60"
                    : "border-transparent text-[#8696a0] hover:text-white"
                }`}
              >
                <Sliders className="h-4 w-4" />
                <span>WhatsApp Chats ({chatsList.length})</span>
              </button>

              <button
                onClick={() => setLeftTab("console")}
                className={`py-3.5 flex items-center justify-center gap-1.5 border-b-2 transition cursor-pointer ${
                  leftTab === "console"
                    ? "border-[#00a884] text-[#00a884] bg-[#111b21]/60"
                    : "border-transparent text-[#8696a0] hover:text-white"
                }`}
              >
                <MessageSquare className="h-4 w-4" />
                <span>Ask Ira (Web)</span>
              </button>
            </div>

            {/* LEFT TAB 1: REAL LIVE WHATSAPP ACTIVITY LOGS */}
            {leftTab === "activity" && (
              <div className="flex-1 p-5 overflow-y-auto max-h-[600px] min-h-[440px] space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[#8696a0]">
                    Real-Time WhatsApp Commands & Actions
                  </h2>
                  <button
                    onClick={fetchDashboard}
                    className="text-xs text-[#00a884] flex items-center gap-1 hover:underline cursor-pointer"
                  >
                    <RefreshCw className="h-3 w-3" /> Refresh
                  </button>
                </div>

                {(!data?.logs || data.logs.length === 0) && (
                  <div className="rounded-2xl border border-[#222e35] bg-[#182229] p-6 space-y-4">
                    <div className="flex items-center gap-2 text-emerald-300 text-sm font-semibold">
                      <Sparkles className="h-4 w-4" />
                      <span>Ira is live and listening on your WhatsApp!</span>
                    </div>
                    <p className="text-xs text-[#8696a0] leading-relaxed">
                      Every real command you type in any WhatsApp Group, DM, or &quot;Message Yourself&quot; will appear here in real time. Try messaging yourself on WhatsApp right now:
                    </p>
                    <div className="space-y-2 text-xs font-mono">
                      <div className="bg-[#0b141a] border border-[#222e35] rounded-lg px-3 py-2 text-emerald-300">
                        Ira remind me in 2 mins to test notification
                      </div>
                      <div className="bg-[#0b141a] border border-[#222e35] rounded-lg px-3 py-2 text-emerald-300">
                        Ira yaad rakhna meri bike ka number MH12... hai
                      </div>
                      <div className="bg-[#0b141a] border border-[#222e35] rounded-lg px-3 py-2 text-emerald-300">
                        Ira summarize this group
                      </div>
                    </div>
                  </div>
                )}

                {data?.logs?.map((log) => (
                  <div
                    key={log.id}
                    className="rounded-xl border border-[#222e35] bg-[#182229] p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded-full bg-[#00a884]/15 text-[#00a884] border border-[#00a884]/30">
                          {log.type.replace("_", " ")}
                        </span>
                        <span className="text-xs font-semibold text-white">
                          {log.chatName || log.chatId}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-[11px] text-[#8696a0]">
                        {log.latencyMs !== undefined && (
                          <span className="text-emerald-300 flex items-center gap-0.5">
                            <Zap className="h-3 w-3" /> {log.latencyMs}ms
                          </span>
                        )}
                        <span>
                          {new Date(log.timestamp).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>
                    </div>

                    {log.input && (
                      <div className="text-xs text-[#8696a0] bg-[#0b141a]/70 px-3 py-2 rounded-lg border border-[#222e35]">
                        <span className="text-[#d1d7db] font-medium">You: </span>
                        {log.input}
                      </div>
                    )}

                    <div className="text-xs text-[#e9edef] bg-[#005c4b]/25 px-3 py-2.5 rounded-lg border border-[#00a884]/25">
                      {renderFormattedText(log.output)}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* LEFT TAB 2: REAL WHATSAPP CHATS & PER-CHAT TONE CONTROL */}
            {leftTab === "chats" && (
              <div className="flex-1 p-5 overflow-y-auto max-h-[600px] min-h-[440px] space-y-3">
                <div>
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[#8696a0]">
                    Active WhatsApp Groups & DMs — Per-Chat Tone Control
                  </h2>
                  <p className="text-[11px] text-[#8696a0] mt-1">
                    Choose whether Ira speaks Casual Hinglish (your vibe) or Professional English in each group.
                  </p>
                </div>

                {chatsList.length === 0 && (
                  <div className="rounded-xl border border-[#222e35] bg-[#182229] p-6 text-center text-xs text-[#8696a0]">
                    As you message in WhatsApp groups/DMs, they will automatically show up here so you can customize each chat&apos;s tone.
                  </div>
                )}

                {chatsList.map((chat) => (
                  <div
                    key={chat.chatId}
                    className="rounded-xl border border-[#222e35] bg-[#182229] p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-white truncate">
                        {chat.name}
                      </div>
                      <div className="text-[11px] text-[#8696a0]">
                        {chat.isGroup ? "WhatsApp Group" : "Direct Chat"} • Updated{" "}
                        {new Date(chat.updatedAt).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </div>
                    </div>
                    <select
                      value={chat.tone}
                      onChange={(e) =>
                        patchDashboard("set_chat_tone", {
                          payload: { chatId: chat.chatId, tone: e.target.value },
                        })
                      }
                      className="bg-[#0b141a] border border-[#2a3942] rounded-lg px-2.5 py-1.5 text-xs text-emerald-300 shrink-0"
                    >
                      <option value="auto">Auto</option>
                      <option value="casual">Casual Hinglish</option>
                      <option value="professional">Professional</option>
                    </select>
                  </div>
                ))}
              </div>
            )}

            {/* LEFT TAB 3: DIRECT PRIVATE WEB CONSOLE (NO MOCK DATA!) */}
            {leftTab === "console" && (
              <div className="flex-1 flex flex-col max-h-[600px] min-h-[440px]">
                <div className="flex-1 p-5 space-y-3 overflow-y-auto bg-[#0b141a]/90">
                  {consoleMessages.length === 0 && (
                    <div className="rounded-xl border border-[#222e35] bg-[#182229] p-5 text-center space-y-2">
                      <div className="text-sm font-semibold text-white">
                        Private Web Console with {data?.config?.assistantName || "Ira"}
                      </div>
                      <p className="text-xs text-[#8696a0]">
                        Manage your real reminders, tasks, and memories directly from here without sending messages to any WhatsApp group.
                      </p>
                    </div>
                  )}

                  {consoleMessages.map((m) => (
                    <div
                      key={m.id}
                      className={`flex flex-col ${
                        m.fromMe ? "items-end" : "items-start"
                      }`}
                    >
                      <div
                        className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 shadow-md text-sm ${
                          m.fromMe
                            ? "bg-[#005c4b] text-[#e9edef] rounded-tr-none"
                            : "bg-[#202c33] text-[#e9edef] rounded-tl-none ring-1 ring-[#00a884]/40"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-4 mb-1">
                          <span className="text-xs font-semibold text-emerald-300">
                            {m.fromMe
                              ? data?.config?.ownerName || "Tanish"
                              : data?.config?.assistantName || "Ira"}
                          </span>
                          {m.latencyMs !== undefined && (
                            <span className="text-[10px] bg-black/30 px-1.5 py-0.5 rounded text-emerald-300 flex items-center gap-0.5">
                              <Zap className="h-2.5 w-2.5" /> {m.latencyMs}ms
                            </span>
                          )}
                        </div>
                        {renderFormattedText(m.text)}
                        <div className="mt-1 text-right text-[10px] text-[#8696a0]">
                          {m.time}
                        </div>
                      </div>
                    </div>
                  ))}
                  <div ref={consoleEndRef} />
                </div>

                <form
                  onSubmit={handleSendConsolePrompt}
                  className="bg-[#202c33] p-3 flex items-center gap-2.5 border-t border-[#2a3942]"
                >
                  <input
                    type="text"
                    value={consoleInput}
                    onChange={(e) => setConsoleInput(e.target.value)}
                    placeholder="Ask Ira anything (e.g. list reminders, show memories, add task...)"
                    className="flex-1 bg-[#2a3942] text-sm text-white placeholder-[#8696a0] px-4 py-2.5 rounded-xl focus:outline-none focus:ring-1 focus:ring-[#00a884]"
                  />
                  <button
                    type="submit"
                    disabled={consoleSending || !consoleInput.trim()}
                    className="bg-[#00a884] hover:bg-[#029072] disabled:opacity-50 text-[#0b141a] font-semibold px-4 py-2.5 rounded-xl flex items-center gap-1.5 text-sm transition cursor-pointer"
                  >
                    <Send className="h-4 w-4" />
                    <span>{consoleSending ? "..." : "Send"}</span>
                  </button>
                </form>
              </div>
            )}
          </section>

          {/* RIGHT 5 COLS: Reminders, Tasks, Memory Vault, My Style, Link & Shield */}
          <section className="lg:col-span-5 flex flex-col rounded-2xl border border-[#222e35] bg-[#111b21] overflow-hidden shadow-2xl">
            <div className="grid grid-cols-5 bg-[#202c33] border-b border-[#2a3942] text-[11px] font-medium">
              <button
                onClick={() => setActiveTab("reminders")}
                className={`py-3 flex flex-col items-center justify-center gap-1 border-b-2 transition cursor-pointer ${
                  activeTab === "reminders"
                    ? "border-[#00a884] text-[#00a884] bg-[#111b21]/50"
                    : "border-transparent text-[#8696a0] hover:text-white"
                }`}
              >
                <Bell className="h-4 w-4" />
                <span>Reminders ({pendingReminders.length})</span>
              </button>

              <button
                onClick={() => setActiveTab("tasks")}
                className={`py-3 flex flex-col items-center justify-center gap-1 border-b-2 transition cursor-pointer ${
                  activeTab === "tasks"
                    ? "border-[#00a884] text-[#00a884] bg-[#111b21]/50"
                    : "border-transparent text-[#8696a0] hover:text-white"
                }`}
              >
                <ListTodo className="h-4 w-4" />
                <span>Tasks ({data?.tasks?.length || 0})</span>
              </button>

              <button
                onClick={() => setActiveTab("memories")}
                className={`py-3 flex flex-col items-center justify-center gap-1 border-b-2 transition cursor-pointer ${
                  activeTab === "memories"
                    ? "border-[#00a884] text-[#00a884] bg-[#111b21]/50"
                    : "border-transparent text-[#8696a0] hover:text-white"
                }`}
              >
                <Brain className="h-4 w-4" />
                <span>Memory ({data?.memories?.length || 0})</span>
              </button>

              <button
                onClick={() => setActiveTab("persona")}
                className={`py-3 flex flex-col items-center justify-center gap-1 border-b-2 transition cursor-pointer ${
                  activeTab === "persona"
                    ? "border-[#00a884] text-[#00a884] bg-[#111b21]/50"
                    : "border-transparent text-[#8696a0] hover:text-white"
                }`}
              >
                <Fingerprint className="h-4 w-4" />
                <span>My Style</span>
              </button>

              <button
                onClick={() => setActiveTab("shield")}
                className={`py-3 flex flex-col items-center justify-center gap-1 border-b-2 transition cursor-pointer ${
                  activeTab === "shield"
                    ? "border-[#00a884] text-[#00a884] bg-[#111b21]/50"
                    : "border-transparent text-[#8696a0] hover:text-white"
                }`}
              >
                <QrCode className="h-4 w-4" />
                <span>Shield</span>
              </button>
            </div>

            <div className="flex-1 p-5 overflow-y-auto max-h-[600px] space-y-3">
              {/* TAB 1: REMINDERS */}
              {activeTab === "reminders" && (
                <>
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#8696a0]">
                      Scheduled & Recurring Reminders
                    </h3>
                    <button
                      onClick={fetchDashboard}
                      className="text-xs text-[#00a884] flex items-center gap-1 hover:underline cursor-pointer"
                    >
                      <RefreshCw className="h-3 w-3" /> Refresh
                    </button>
                  </div>

                  {(!data?.reminders || data.reminders.length === 0) && (
                    <div className="rounded-xl border border-[#222e35] bg-[#182229] p-6 text-center text-xs text-[#8696a0]">
                      No reminders scheduled yet. Type{" "}
                      <code className="text-emerald-300">
                        Ira remind @someone at 2PM...
                      </code>{" "}
                      in any WhatsApp group or DM.
                    </div>
                  )}

                  {data?.reminders?.map((r) => (
                    <div
                      key={r.id}
                      className="rounded-xl border border-[#222e35] bg-[#182229] p-4 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-1.5 mb-1 flex-wrap">
                            <span
                              className={`inline-block text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full ${
                                r.status === "pending"
                                  ? "bg-amber-500/20 text-amber-300 border border-amber-500/30"
                                  : r.status === "sent"
                                    ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                                    : "bg-zinc-700/40 text-zinc-400"
                              }`}
                            >
                              {r.status}
                            </span>
                            {r.recurrence && r.recurrence !== "none" && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-300 border border-sky-500/30">
                                <Repeat className="h-2.5 w-2.5" /> {r.recurrence}
                              </span>
                            )}
                            {r.targetChatName && (
                              <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#0b141a] text-[#8696a0] border border-[#222e35]">
                                {r.targetChatName}
                              </span>
                            )}
                          </div>
                          <h4 className="text-sm font-semibold text-white">
                            {r.taskDescription}
                          </h4>
                        </div>
                        <span className="text-xs text-[#00a884] font-medium shrink-0 flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          {new Date(r.triggerAt).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>

                      <div className="rounded-lg bg-[#0b141a] p-2.5 text-xs text-[#d1d7db] border border-[#222e35]">
                        {r.reminderMessage}
                      </div>

                      {r.status === "pending" && (
                        <div className="flex items-center justify-end gap-2 pt-1">
                          <button
                            disabled={firingId === r.id}
                            onClick={() => handleFireReminderNow(r.id)}
                            className="text-xs bg-[#00a884] hover:bg-[#029072] text-[#0b141a] font-semibold px-3 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer"
                          >
                            <Play className="h-3 w-3 fill-current" />{" "}
                            {firingId === r.id ? "Sending..." : "Send Now"}
                          </button>
                          <button
                            onClick={() =>
                              patchDashboard("cancel_reminder", { id: r.id })
                            }
                            className="text-xs bg-rose-950/60 hover:bg-rose-900/60 text-rose-200 px-3 py-1.5 rounded-lg border border-rose-800/40 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </>
              )}

              {/* TAB 2: TASKS */}
              {activeTab === "tasks" && (
                <>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#8696a0] mb-2">
                    Master Task List
                  </h3>
                  {(!data?.tasks || data.tasks.length === 0) && (
                    <div className="rounded-xl border border-[#222e35] bg-[#182229] p-6 text-center text-xs text-[#8696a0]">
                      No tasks yet. Type{" "}
                      <code className="text-emerald-300">
                        Ira add task ...
                      </code>{" "}
                      in any chat.
                    </div>
                  )}
                  {data?.tasks?.map((t) => (
                    <div
                      key={t.id}
                      className="rounded-xl border border-[#222e35] bg-[#182229] p-3.5 flex items-center justify-between gap-3"
                    >
                      <button
                        onClick={() => patchDashboard("toggle_task", { id: t.id })}
                        className="flex items-center gap-3 text-left flex-1 cursor-pointer"
                      >
                        <CheckCircle2
                          className={`h-5 w-5 shrink-0 ${
                            t.status === "done"
                              ? "text-[#00a884]"
                              : "text-[#8696a0]"
                          }`}
                        />
                        <div>
                          <p
                            className={`text-sm font-medium ${
                              t.status === "done"
                                ? "line-through text-[#8696a0]"
                                : "text-white"
                            }`}
                          >
                            {t.title}
                          </p>
                          <div className="flex items-center gap-2 text-[11px] text-[#8696a0]">
                            {t.assigneeName && (
                              <span className="text-[#53bdeb]">
                                @{t.assigneeName}
                              </span>
                            )}
                            {t.chatName && <span>• {t.chatName}</span>}
                          </div>
                        </div>
                      </button>
                      <button
                        onClick={() => patchDashboard("delete_task", { id: t.id })}
                        className="text-[#8696a0] hover:text-rose-400 p-1.5 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </>
              )}

              {/* TAB 3: MEMORY VAULT */}
              {activeTab === "memories" && (
                <div className="space-y-4">
                  <form
                    onSubmit={handleAddMemory}
                    className="rounded-xl border border-[#222e35] bg-[#182229] p-3.5 space-y-2.5"
                  >
                    <div className="text-xs font-semibold text-white flex items-center justify-between">
                      <span>Add Long-Term Memory</span>
                      <select
                        value={newMemCategory}
                        onChange={(e) =>
                          setNewMemCategory(
                            e.target.value as
                              | "owner_profile"
                              | "people"
                              | "chat_specific"
                              | "general_notes"
                          )
                        }
                        className="bg-[#0b141a] border border-[#2a3942] rounded-lg px-2 py-1 text-[11px] text-[#e9edef]"
                      >
                        <option value="owner_profile">Owner Profile</option>
                        <option value="people">People</option>
                        <option value="chat_specific">Chat Specific</option>
                        <option value="general_notes">General Note</option>
                      </select>
                    </div>
                    <input
                      type="text"
                      value={newMemKey}
                      onChange={(e) => setNewMemKey(e.target.value)}
                      placeholder="Label (e.g. Exam Schedule, UPI, Server IP)"
                      className="w-full bg-[#0b141a] text-xs text-white px-3 py-2 rounded-lg border border-[#2a3942] focus:outline-none focus:border-[#00a884]"
                    />
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={newMemContent}
                        onChange={(e) => setNewMemContent(e.target.value)}
                        placeholder="Fact for Ira to remember forever..."
                        className="flex-1 bg-[#0b141a] text-xs text-white px-3 py-2 rounded-lg border border-[#2a3942] focus:outline-none focus:border-[#00a884]"
                      />
                      <button
                        type="submit"
                        className="bg-[#00a884] hover:bg-[#029072] text-[#0b141a] font-semibold px-3 py-2 rounded-lg text-xs flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" /> Save
                      </button>
                    </div>
                  </form>

                  <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                    {[
                      ["all", "All"],
                      ["owner_profile", "Owner"],
                      ["people", "People"],
                      ["chat_specific", "Chat"],
                      ["general_notes", "Notes"],
                    ].map(([val, label]) => (
                      <button
                        key={val}
                        onClick={() => setMemCategoryFilter(val)}
                        className={`px-2.5 py-1 rounded-full border cursor-pointer transition ${
                          memCategoryFilter === val
                            ? "bg-[#00a884]/20 border-[#00a884] text-[#00a884]"
                            : "bg-[#182229] border-[#222e35] text-[#8696a0]"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {filteredMemories.length === 0 && (
                    <div className="rounded-xl border border-[#222e35] bg-[#182229] p-5 text-center text-xs text-[#8696a0]">
                      No memories saved yet. Ira also auto-learns durable facts in the background from your commands.
                    </div>
                  )}

                  {filteredMemories.map((m) => (
                    <div
                      key={m.id}
                      className="rounded-xl border border-[#222e35] bg-[#182229] p-3.5 flex items-start justify-between gap-2"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[10px] uppercase font-semibold px-2 py-0.5 rounded-full bg-[#00a884]/15 text-[#00a884]">
                            {m.category.replace("_", " ")}
                          </span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#0b141a] text-[#8696a0]">
                            {m.source === "auto" ? "✨ Auto-Learned" : "📌 Explicit"}
                          </span>
                        </div>
                        <div className="text-xs font-bold text-white">
                          {m.key}
                          {m.personName ? ` (${m.personName})` : ""}
                        </div>
                        <p className="text-xs text-[#d1d7db]">{m.content}</p>
                      </div>
                      <button
                        onClick={() =>
                          patchDashboard("delete_memory", { id: m.id })
                        }
                        className="text-[#8696a0] hover:text-rose-400 p-1 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* TAB 4: TANISH STYLE DNA */}
              {activeTab === "persona" && (
                <div className="space-y-4">
                  <div className="rounded-xl border border-[#222e35] bg-[#182229] p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                          {data?.config?.ownerName || "Tanish"}&apos;s Voice DNA
                        </h3>
                        <p className="text-[11px] text-[#8696a0]">
                          Auto-learned silently from your real outgoing WhatsApp texts.
                        </p>
                      </div>
                      <select
                        value={data?.persona?.defaultTone || "casual"}
                        onChange={(e) =>
                          patchDashboard("update_persona", {
                            payload: { defaultTone: e.target.value },
                          })
                        }
                        className="bg-[#0b141a] border border-[#2a3942] rounded-lg px-2.5 py-1.5 text-xs text-emerald-300"
                      >
                        <option value="casual">Casual Hinglish</option>
                        <option value="professional">Professional</option>
                      </select>
                    </div>

                    <textarea
                      rows={4}
                      value={voiceDnaDraft}
                      onChange={(e) => {
                        setVoiceDnaDraft(e.target.value);
                        setVoiceDnaDirty(true);
                      }}
                      className="w-full bg-[#0b141a] border border-[#2a3942] rounded-xl p-3 text-xs text-[#e9edef] leading-relaxed focus:outline-none focus:border-[#00a884]"
                    />

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[#8696a0]">
                        Real samples captured:{" "}
                        <strong>{data?.persona?.styleSamples?.length || 0}</strong> / 80
                      </span>
                      <div className="flex gap-2">
                        <button
                          disabled={personaBusy}
                          onClick={() => patchDashboard("reanalyze_style")}
                          className="text-xs bg-[#202c33] hover:bg-[#2a3942] text-emerald-300 px-3 py-1.5 rounded-lg border border-[#2a3942] cursor-pointer"
                        >
                          Re-Analyze
                        </button>
                        <button
                          disabled={personaBusy || !voiceDnaDirty}
                          onClick={handleSavePersona}
                          className="text-xs bg-[#00a884] hover:bg-[#029072] disabled:opacity-40 text-[#0b141a] font-semibold px-3 py-1.5 rounded-lg cursor-pointer"
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#222e35] bg-[#182229] p-4 space-y-2.5">
                    <h4 className="text-xs font-bold text-white">
                      ⚡ Paste Sample Texts to Fast-Train Ira
                    </h4>
                    <textarea
                      rows={3}
                      value={sampleBatchText}
                      onChange={(e) => setSampleBatchText(e.target.value)}
                      placeholder="Paste 5-10 of your real WhatsApp messages (one per line)..."
                      className="w-full bg-[#0b141a] border border-[#2a3942] rounded-xl p-3 text-xs text-white placeholder-[#8696a0]/60 focus:outline-none focus:border-[#00a884]"
                    />
                    <button
                      disabled={personaBusy || !sampleBatchText.trim()}
                      onClick={handleTrainSamples}
                      className="w-full bg-[#00a884] hover:bg-[#029072] disabled:opacity-40 text-[#0b141a] font-semibold text-xs py-2 rounded-lg cursor-pointer"
                    >
                      {personaBusy ? "Training Ira..." : "Train on My Style"}
                    </button>
                  </div>

                  {data?.persona?.styleSamples &&
                    data.persona.styleSamples.length > 0 && (
                      <div className="rounded-xl border border-[#222e35] bg-[#182229] p-3.5 space-y-2">
                        <div className="text-[11px] font-semibold text-[#8696a0] uppercase">
                          Recent Captured Style Samples ({data.persona.styleSamples.length})
                        </div>
                        <div className="space-y-1.5 max-h-36 overflow-y-auto">
                          {data.persona.styleSamples.slice(0, 8).map((s, i) => (
                            <div
                              key={i}
                              className="text-xs bg-[#0b141a] px-2.5 py-1.5 rounded-lg border border-[#222e35] text-[#d1d7db]"
                            >
                              &quot;{s.text}&quot;
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                </div>
              )}

              {/* TAB 5: LINK & 6-LAYER ANTI-BAN SHIELD */}
              {activeTab === "shield" && (
                <div className="space-y-4">
                  <div className="rounded-xl border border-[#222e35] bg-[#182229] p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold uppercase tracking-wider text-[#8696a0]">
                        WhatsApp Linked Device
                      </span>
                      <span
                        className={`text-xs font-bold px-2.5 py-0.5 rounded-full ${
                          isConnected
                            ? "bg-emerald-500/20 text-emerald-300"
                            : data?.workerStatus?.state === "qr_ready"
                              ? "bg-sky-500/20 text-sky-300"
                              : "bg-zinc-700 text-zinc-300"
                        }`}
                      >
                        {data?.workerStatus?.state?.toUpperCase() || "OFFLINE"}
                      </span>
                    </div>

                    {data?.workerStatus?.state === "qr_ready" &&
                      data.workerStatus.qrDataUrl && (
                        <div className="flex flex-col items-center justify-center p-4 bg-white rounded-xl">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={data.workerStatus.qrDataUrl}
                            alt="WhatsApp QR Code"
                            className="w-52 h-52"
                          />
                          <p className="mt-2 text-xs font-medium text-zinc-800">
                            WhatsApp → Linked Devices → Link a Device
                          </p>
                        </div>
                      )}

                    {isConnected && (
                      <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-700/40 text-xs text-emerald-200 space-y-1">
                        <div>
                          ✅ Connected:{" "}
                          <strong>{data?.workerStatus?.ownerName}</strong> (
                          {data?.workerStatus?.ownerJid})
                        </div>
                        <div>
                          ⚡ Active across all WhatsApp Groups & DMs (Owner-Only)
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border border-[#222e35] bg-[#182229] p-4 space-y-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-white flex items-center gap-1.5">
                        {data?.antiBan?.circuitTripped ? (
                          <ShieldAlert className="h-4 w-4 text-rose-400" />
                        ) : (
                          <ShieldCheck className="h-4 w-4 text-[#00a884]" />
                        )}
                        6-Layer Anti-Ban Shield
                      </span>
                      <span className="text-[11px] text-emerald-400 font-medium">
                        {data?.antiBan?.circuitTripped ? "COOLDOWN" : "PROTECTED"}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="bg-[#0b141a] p-2.5 rounded-lg border border-[#222e35]">
                        <div className="text-[10px] text-[#8696a0]">Per-Minute Cap</div>
                        <div className="text-sm font-bold text-white mt-0.5">
                          {data?.antiBan?.sentLastMinute ?? 0} / {data?.antiBan?.maxPerMinute ?? 6}
                        </div>
                      </div>
                      <div className="bg-[#0b141a] p-2.5 rounded-lg border border-[#222e35]">
                        <div className="text-[10px] text-[#8696a0]">Hourly Cap</div>
                        <div className="text-sm font-bold text-white mt-0.5">
                          {data?.antiBan?.sentLastHour ?? 0} / {data?.antiBan?.maxPerHour ?? 40}
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1.5 text-[11px] text-[#d1d7db] pt-1">
                      <div className="flex justify-between py-1 border-b border-[#222e35]">
                        <span className="text-[#8696a0]">Browser Fingerprint</span>
                        <span className="text-emerald-300">Standard Chrome (Stealth)</span>
                      </div>
                      <div className="flex justify-between py-1 border-b border-[#222e35]">
                        <span className="text-[#8696a0]">Human Pacing</span>
                        <span className="text-emerald-300">Jitter + Typing Presence</span>
                      </div>
                      <div className="flex justify-between py-1 border-b border-[#222e35]">
                        <span className="text-[#8696a0]">Distributed Lock</span>
                        <span className="text-emerald-300 truncate max-w-[160px]">
                          {data?.antiBan?.workerLockOwner || "Single-Instance"}
                        </span>
                      </div>
                      <div className="flex justify-between py-1">
                        <span className="text-[#8696a0]">Persistence</span>
                        <span className="text-emerald-300">Upstash Redis (Mumbai)</span>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
