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
  Sparkles,
  Trash2,
  UserCheck,
  Users,
  Zap,
} from "lucide-react";

interface SimMessage {
  id: string;
  senderName: string;
  fromMe: boolean;
  isIraReply?: boolean;
  text: string;
  time: string;
  latencyMs?: number;
}

interface DashboardState {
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
    input?: string;
    output: string;
    latencyMs?: number;
  }>;
}

const SIM_CHAT_ID = "120363099887766@g.us";

const GROUP_MEMBERS = [
  { name: "Dev", jid: "919876543210@s.whatsapp.net" },
  { name: "Rahul Dev", jid: "919811122233@s.whatsapp.net" },
  { name: "Aarav Ops", jid: "919844455566@s.whatsapp.net" },
];

const QUICK_COMMANDS = [
  "Ira remind @Dev at 2PM when he's back to put master task list.",
  "Ira bol de bhai abhi exams chal rahe friday ke baad turf ka scene banate hain",
  "Ira har roz subah 9 baje mujhe personally remind karna DSA practice karne ka",
  "Ira yaad rakhna Dev backend lead hai aur deployment Friday ko hai",
  "Ira add task Finalize pitch deck assigned to @Dev",
  "Ira summarize this group",
];

function renderWhatsAppFormattedText(raw: string) {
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

    const parts = line.split(
      /(@Dev|@Rahul Dev|@Aarav Ops|@[0-9]{10,15}|@[A-Za-z0-9_]+)/g
    );

    return (
      <p key={i} className="leading-relaxed min-h-[1.1rem]">
        {parts.map((part, idx) => {
          if (part.startsWith("@")) {
            return (
              <span
                key={idx}
                className="font-semibold text-[#53bdeb] hover:underline cursor-pointer"
              >
                {part}
              </span>
            );
          }
          return <React.Fragment key={idx}>{part}</React.Fragment>;
        })}
      </p>
    );
  });
}

export default function IraDashboardPage() {
  // Owner-Only Email Login Gate state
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
  const [activeTab, setActiveTab] = useState<
    "reminders" | "tasks" | "memories" | "persona" | "shield"
  >("reminders");
  const [input, setInput] = useState(
    "Ira remind @Dev at 2PM when he's back to put master task list."
  );
  const [sendAsOwner, setSendAsOwner] = useState(true);
  const [sending, setSending] = useState(false);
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

  const [messages, setMessages] = useState<SimMessage[]>([
    {
      id: "init_1",
      senderName: "Dev",
      fromMe: false,
      text: "Bhai main abhi lunch ke liye nikal raha hu, 2PM tak wapas aata hu.",
      time: "12:45 PM",
    },
    {
      id: "init_2",
      senderName: "Rahul Dev",
      fromMe: false,
      text: "Cool, jab aao toh master task list group mein daal dena. Aur Tanish kal shaam 7 baje turf ka kya scene hai?",
      time: "12:46 PM",
    },
  ]);

  const chatEndRef = useRef<HTMLDivElement | null>(null);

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
        if (Array.isArray(json.newlyFired) && json.newlyFired.length > 0) {
          for (const r of json.newlyFired) {
            setMessages((prev) => [
              ...prev,
              {
                id: `fired_${r.id}_${Date.now()}`,
                senderName: `${json.config?.ownerName || "Tanish"} (via ${json.config?.assistantName || "Ira"})`,
                fromMe: true,
                isIraReply: true,
                text: `${r.reminderMessage}\n\n> Message from ${json.config?.assistantName || "Ira"}, ${json.config?.ownerName || "Tanish"}'s Assistant`,
                time: new Date().toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                }),
              },
            ]);
          }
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

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const handleSendSimulatorMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || sending) return;

    const nowTime = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });

    const userMsg: SimMessage = {
      id: `sim_${Date.now()}`,
      senderName: sendAsOwner
        ? data?.config?.ownerName || "Tanish"
        : "Dev",
      fromMe: sendAsOwner,
      text: trimmed,
      time: nowTime,
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setSending(true);

    const mentionedJids: string[] = [];
    const mentionNames: Record<string, string> = {};
    for (const member of GROUP_MEMBERS) {
      if (trimmed.toLowerCase().includes(`@${member.name.toLowerCase()}`)) {
        mentionedJids.push(member.jid);
        mentionNames[member.jid] = member.name;
      }
    }

    try {
      const res = await fetch("/api/webhook", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chatId: SIM_CHAT_ID,
          chatName: "Introbot Founders Group 🚀",
          isGroup: true,
          senderJid: sendAsOwner
            ? "919999988888@s.whatsapp.net"
            : "919876543210@s.whatsapp.net",
          senderName: userMsg.senderName,
          fromMe: sendAsOwner,
          text: trimmed,
          mentionedJids,
          mentionNames,
          simulateOnly: true,
        }),
      });

      const result = await res.json();
      if (result.triggered && result.replyText) {
        setMessages((prev) => [
          ...prev,
          {
            id: `ira_${Date.now()}`,
            senderName: `${data?.config?.ownerName || "Tanish"} (via ${data?.config?.assistantName || "Ira"})`,
            fromMe: true,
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
    } catch (err) {
      console.error("Simulator webhook error:", err);
    } finally {
      setSending(false);
    }
  };

  const handleFireReminderNow = async (reminderId: string) => {
    setFiringId(reminderId);
    try {
      const res = await fetch("/api/remind", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reminderId }),
      });
      const json = await res.json();
      if (json.ok && json.reminder) {
        const ownerName = data?.config?.ownerName || "Tanish";
        const assistantName = data?.config?.assistantName || "Ira";
        setMessages((prev) => [
          ...prev,
          {
            id: `fired_${Date.now()}`,
            senderName: `${ownerName} (via ${assistantName} ⏰ Scheduled Trigger)`,
            fromMe: true,
            isIraReply: true,
            text: `${json.reminder.reminderMessage}\n\n> Message from ${assistantName}, ${ownerName}'s Assistant`,
            time: "2:00 PM",
          },
        ]);
      }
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
  const isPaused = Boolean(data?.settings?.paused);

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
                {data?.config?.assistantName || "Ira"} — Personal WhatsApp AI
              </h1>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#00a884]/15 px-2.5 py-0.5 text-xs font-medium text-[#00a884] border border-[#00a884]/30">
                <Lock className="h-3 w-3" /> Owner-Only ({data?.config?.ownerName || "Tanish"})
              </span>
              {isPaused && (
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-2.5 py-0.5 text-xs font-semibold text-rose-300 border border-rose-500/40">
                  <PauseCircle className="h-3 w-3" /> PAUSED (Kill Switch ON)
                </span>
              )}
            </div>
            <p className="text-xs text-[#8696a0]">
              Full Chat Context • Style Cloning • 3-Layer Memory • 6-Layer Anti-Ban Shield
            </p>
          </div>
        </div>

        {/* Status Pills + Instant Kill Switch */}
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
                <PauseCircle className="h-3.5 w-3.5" /> Pause (Kill Switch)
              </>
            )}
          </button>

          <div
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 border ${
              data?.config?.groqConfigured
                ? "bg-emerald-950/40 border-emerald-700/50 text-emerald-300"
                : "bg-amber-950/40 border-amber-700/50 text-amber-300"
            }`}
          >
            <Cpu className="h-3.5 w-3.5" />
            <span>
              AI:{" "}
              {data?.config?.groqConfigured
                ? data.config.groqModel
                : "Fallback Mode"}
            </span>
          </div>

          <button
            onClick={() => setActiveTab("shield")}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 border transition cursor-pointer ${
              data?.workerStatus?.state === "connected"
                ? "bg-emerald-950/40 border-emerald-700/50 text-emerald-300"
                : data?.workerStatus?.state === "qr_ready"
                  ? "bg-sky-950/40 border-sky-700/50 text-sky-300 animate-pulse"
                  : "bg-[#202c33] border-[#2a3942] text-[#8696a0]"
            }`}
          >
            <Shield className="h-3.5 w-3.5" />
            <span>
              WhatsApp:{" "}
              {data?.workerStatus?.state === "connected"
                ? "Connected (24/7)"
                : data?.workerStatus?.state === "qr_ready"
                  ? "Scan QR Code"
                  : data?.workerStatus?.state === "standby"
                    ? "Standby (Locked)"
                    : "Simulator Ready"}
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

      {/* Main Content Grid */}
      <main className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-6 p-6 max-w-[1650px] w-full mx-auto">
        {/* LEFT 7 COLS: Live WhatsApp Group Simulator */}
        <section className="lg:col-span-7 flex flex-col rounded-2xl border border-[#222e35] bg-[#111b21] overflow-hidden shadow-2xl">
          {/* Group Header */}
          <div className="bg-[#202c33] px-4 py-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#2a3942]">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-full bg-[#00a884]/20 border border-[#00a884]/40 flex items-center justify-center text-[#00a884] font-bold">
                <Users className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-white">
                  Introbot Founders Group 🚀
                </h2>
                <p className="text-xs text-[#8696a0]">
                  You ({data?.config?.ownerName || "Tanish"}), @Dev, @Rahul Dev, @Aarav Ops
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSendAsOwner(!sendAsOwner)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
                  sendAsOwner
                    ? "bg-[#005c4b] border-[#00a884] text-white"
                    : "bg-rose-950/50 border-rose-700/60 text-rose-200"
                }`}
              >
                <UserCheck className="h-3.5 w-3.5" />
                {sendAsOwner
                  ? `${data?.config?.ownerName || "Tanish"} (Owner ✅)`
                  : "Dev (Other Member 🔒)"}
              </button>
            </div>
          </div>

          {/* Quick Preset Chips */}
          <div className="bg-[#182229] px-4 py-2.5 border-b border-[#222e35] flex items-center gap-2 overflow-x-auto">
            <span className="text-[11px] uppercase tracking-wider font-semibold text-[#8696a0] shrink-0">
              Try:
            </span>
            {QUICK_COMMANDS.map((cmd, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setInput(cmd)}
                className="shrink-0 text-xs bg-[#202c33] hover:bg-[#2a3942] text-[#d1d7db] px-2.5 py-1 rounded-full border border-[#2a3942] transition cursor-pointer"
              >
                {cmd.length > 46 ? `${cmd.slice(0, 46)}...` : cmd}
              </button>
            ))}
          </div>

          {/* Chat Feed */}
          <div className="flex-1 p-5 space-y-3 overflow-y-auto max-h-[500px] min-h-[380px] bg-[#0b141a]/90">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col ${
                  m.fromMe ? "items-end" : "items-start"
                }`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 shadow-md ${
                    m.fromMe
                      ? "bg-[#005c4b] text-[#e9edef] rounded-tr-none"
                      : "bg-[#202c33] text-[#e9edef] rounded-tl-none"
                  } ${
                    m.isIraReply
                      ? "ring-1 ring-[#00a884]/60 shadow-[#00a884]/10"
                      : ""
                  }`}
                >
                  <div className="flex items-center justify-between gap-4 mb-1">
                    <span
                      className={`text-xs font-semibold ${
                        m.isIraReply
                          ? "text-emerald-300"
                          : m.fromMe
                            ? "text-emerald-200"
                            : "text-[#53bdeb]"
                      }`}
                    >
                      {m.senderName}
                    </span>
                    {m.latencyMs !== undefined && (
                      <span className="text-[10px] bg-black/30 px-1.5 py-0.5 rounded text-emerald-300 flex items-center gap-0.5">
                        <Zap className="h-2.5 w-2.5" /> {m.latencyMs}ms
                      </span>
                    )}
                  </div>

                  <div className="text-sm space-y-0.5">
                    {renderWhatsAppFormattedText(m.text)}
                  </div>

                  <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-[#8696a0]">
                    <span>{m.time}</span>
                    {m.fromMe && <span>✓✓</span>}
                  </div>
                </div>
              </div>
            ))}

            {!sendAsOwner && (
              <div className="text-center py-1">
                <span className="inline-flex items-center gap-1.5 text-xs bg-rose-950/60 border border-rose-800/50 text-rose-300 px-3 py-1 rounded-full">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Owner-Only Guard: Dev cannot command Ira — only {data?.config?.ownerName || "Tanish"} can!
                </span>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Pending Reminder Fast-Forward Banner */}
          {pendingReminders.length > 0 && (
            <div className="bg-[#005c4b]/25 border-t border-[#00a884]/30 px-4 py-2.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-emerald-200 truncate">
                <Clock className="h-4 w-4 text-[#00a884] shrink-0" />
                <span className="truncate">
                  Next: <strong>{pendingReminders[0].taskDescription}</strong> (
                  {new Date(pendingReminders[0].triggerAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                  {pendingReminders[0].recurrence !== "none"
                    ? ` • ${pendingReminders[0].recurrence}`
                    : ""}
                  )
                </span>
              </div>
              <button
                type="button"
                disabled={firingId === pendingReminders[0].id}
                onClick={() => handleFireReminderNow(pendingReminders[0].id)}
                className="shrink-0 flex items-center gap-1.5 bg-[#00a884] hover:bg-[#029072] text-[#0b141a] font-semibold text-xs px-3 py-1.5 rounded-lg transition cursor-pointer"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                {firingId === pendingReminders[0].id
                  ? "Firing..."
                  : "Simulate Trigger Now"}
              </button>
            </div>
          )}

          {/* Input Bar */}
          <form
            onSubmit={handleSendSimulatorMessage}
            className="bg-[#202c33] p-3 flex items-center gap-2.5 border-t border-[#2a3942]"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder='Type "Ira remind @Dev at 2PM..." or "Ira bol de..."'
              className="flex-1 bg-[#2a3942] text-sm text-white placeholder-[#8696a0] px-4 py-2.5 rounded-xl focus:outline-none focus:ring-1 focus:ring-[#00a884]"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              className="bg-[#00a884] hover:bg-[#029072] disabled:opacity-50 text-[#0b141a] font-semibold px-4 py-2.5 rounded-xl flex items-center gap-1.5 text-sm transition cursor-pointer"
            >
              <Send className="h-4 w-4" />
              <span>{sending ? "Thinking..." : "Send"}</span>
            </button>
          </form>
        </section>

        {/* RIGHT 5 COLS: Control Center */}
        <section className="lg:col-span-5 flex flex-col rounded-2xl border border-[#222e35] bg-[#111b21] overflow-hidden shadow-2xl">
          {/* 5 Tabs */}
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
              <span>Link & Shield</span>
            </button>
          </div>

          {/* Tab Body */}
          <div className="flex-1 p-5 overflow-y-auto max-h-[590px] space-y-3">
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
                  <div className="rounded-xl border border-[#222e35] bg-[#182229] p-6 text-center text-sm text-[#8696a0]">
                    No reminders yet. Try{" "}
                    <code className="text-emerald-300">
                      Ira remind @Dev at 2PM...
                    </code>{" "}
                    or{" "}
                    <code className="text-emerald-300">
                      Ira har roz subah 9 baje...
                    </code>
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
                          {r.targetChatName && r.targetChatName !== r.chatName && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/30">
                              → {r.targetChatName}
                            </span>
                          )}
                        </div>
                        <h4 className="text-sm font-semibold text-white">
                          {r.taskDescription}
                        </h4>
                      </div>
                      <span className="text-xs text-[#00a884] font-medium shrink-0">
                        {new Date(r.triggerAt).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>

                    <div className="rounded-lg bg-[#0b141a] p-2.5 text-xs text-[#d1d7db] border border-[#222e35]">
                      <div className="text-[10px] text-[#8696a0] mb-1">
                        Scheduled message:
                      </div>
                      {r.reminderMessage}
                    </div>

                    {r.status === "pending" && (
                      <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                          onClick={() => handleFireReminderNow(r.id)}
                          className="text-xs bg-[#00a884] hover:bg-[#029072] text-[#0b141a] font-semibold px-3 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer"
                        >
                          <Play className="h-3 w-3 fill-current" /> Fire Now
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
                  <div className="rounded-xl border border-[#222e35] bg-[#182229] p-6 text-center text-sm text-[#8696a0]">
                    No tasks yet. Try{" "}
                    <code className="text-emerald-300">
                      Ira add task Deploy new API
                    </code>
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
                        {t.assigneeName && (
                          <span className="text-xs text-[#53bdeb]">
                            @{t.assigneeName}
                          </span>
                        )}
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

            {/* TAB 3: 3-LAYER MEMORY VAULT */}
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
                    placeholder="Label (e.g. Exam Dates, Dev Role, WiFi)"
                    className="w-full bg-[#0b141a] text-xs text-white px-3 py-2 rounded-lg border border-[#2a3942] focus:outline-none focus:border-[#00a884]"
                  />
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newMemContent}
                      onChange={(e) => setNewMemContent(e.target.value)}
                      placeholder="Fact to remember forever..."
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

                {/* Category Filter */}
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
                    No memories in this layer yet. Ira also auto-extracts durable facts silently in the background!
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

            {/* TAB 4: TANISH PERSONA & STYLE CLONING */}
            {activeTab === "persona" && (
              <div className="space-y-4">
                <div className="rounded-xl border border-[#222e35] bg-[#182229] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                        {data?.config?.ownerName || "Tanish"}&apos;s Voice DNA
                      </h3>
                      <p className="text-[11px] text-[#8696a0]">
                        Ira mirrors this vibe + auto-learns from your outgoing WhatsApp texts.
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
                      Samples captured: <strong>{data?.persona?.styleSamples?.length || 0}</strong> / 80
                    </span>
                    <div className="flex gap-2">
                      <button
                        disabled={personaBusy}
                        onClick={() => patchDashboard("reanalyze_style")}
                        className="text-xs bg-[#202c33] hover:bg-[#2a3942] text-emerald-300 px-3 py-1.5 rounded-lg border border-[#2a3942] cursor-pointer"
                      >
                        Re-Analyze DNA
                      </button>
                      <button
                        disabled={personaBusy || !voiceDnaDirty}
                        onClick={handleSavePersona}
                        className="text-xs bg-[#00a884] hover:bg-[#029072] disabled:opacity-40 text-[#0b141a] font-semibold px-3 py-1.5 rounded-lg cursor-pointer"
                      >
                        Save DNA
                      </button>
                    </div>
                  </div>
                </div>

                {/* Instant Style Trainer: Paste your own real WhatsApp messages */}
                <div className="rounded-xl border border-[#222e35] bg-[#182229] p-4 space-y-2.5">
                  <h4 className="text-xs font-bold text-white">
                    ⚡ Instant Style Trainer (Paste 5-15 of Your Real Texts)
                  </h4>
                  <p className="text-[11px] text-[#8696a0]">
                    Paste one message per line — Ira will instantly learn your exact slang, tone, and texting rhythm!
                  </p>
                  <textarea
                    rows={4}
                    value={sampleBatchText}
                    onChange={(e) => setSampleBatchText(e.target.value)}
                    placeholder={`bhai scene kya h aaj shaam ka?\nhaan dekhlo apne hisab se, mujhe bas downtime nahi chahiye\nkal milte h bro, abhi thoda kaam me fasa hu`}
                    className="w-full bg-[#0b141a] border border-[#2a3942] rounded-xl p-3 text-xs text-white placeholder-[#8696a0]/60 focus:outline-none focus:border-[#00a884]"
                  />
                  <button
                    disabled={personaBusy || !sampleBatchText.trim()}
                    onClick={handleTrainSamples}
                    className="w-full bg-[#00a884] hover:bg-[#029072] disabled:opacity-40 text-[#0b141a] font-semibold text-xs py-2 rounded-lg cursor-pointer"
                  >
                    {personaBusy ? "Training Ira..." : "Train Ira on My Style"}
                  </button>
                </div>

                {data?.persona?.styleSamples &&
                  data.persona.styleSamples.length > 0 && (
                    <div className="rounded-xl border border-[#222e35] bg-[#182229] p-3.5 space-y-2">
                      <div className="text-[11px] font-semibold text-[#8696a0] uppercase">
                        Recent Learned Samples ({data.persona.styleSamples.length})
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

            {/* TAB 5: WHATSAPP QR LINK & 6-LAYER ANTI-BAN SHIELD */}
            {activeTab === "shield" && (
              <div className="space-y-4">
                {/* QR / Connection Status */}
                <div className="rounded-xl border border-[#222e35] bg-[#182229] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase tracking-wider text-[#8696a0]">
                      WhatsApp Linked Device
                    </span>
                    <span
                      className={`text-xs font-bold px-2.5 py-0.5 rounded-full ${
                        data?.workerStatus?.state === "connected"
                          ? "bg-emerald-500/20 text-emerald-300"
                          : data?.workerStatus?.state === "qr_ready"
                            ? "bg-sky-500/20 text-sky-300"
                            : "bg-zinc-700 text-zinc-300"
                      }`}
                    >
                      {data?.workerStatus?.state?.toUpperCase() || "DISCONNECTED"}
                    </span>
                  </div>

                  {data?.workerStatus?.state === "qr_ready" &&
                    data.workerStatus.qrDataUrl && (
                      <div className="flex flex-col items-center justify-center p-4 bg-white rounded-xl">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={data.workerStatus.qrDataUrl}
                          alt="WhatsApp QR Code"
                          className="w-56 h-56"
                        />
                        <p className="mt-2 text-xs font-medium text-zinc-800">
                          WhatsApp → Linked Devices → Link a Device
                        </p>
                      </div>
                    )}

                  {data?.workerStatus?.state === "connected" && (
                    <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-700/40 text-xs text-emerald-200 space-y-1">
                      <div>
                        ✅ Connected: <strong>{data.workerStatus.ownerName}</strong> ({data.workerStatus.ownerJid})
                      </div>
                      <div>
                        ⚡ Active across all WhatsApp Groups & DMs (Strict Owner-Only)
                      </div>
                    </div>
                  )}

                  {data?.workerStatus?.state !== "connected" &&
                    data?.workerStatus?.state !== "qr_ready" && (
                      <div className="text-xs text-[#d1d7db] space-y-2">
                        <p>Start the 24/7 worker to generate your WhatsApp QR code:</p>
                        <pre className="bg-[#0b141a] p-2.5 rounded-lg border border-[#222e35] text-emerald-300 font-mono">
                          npm run worker
                        </pre>
                      </div>
                    )}
                </div>

                {/* 6-Layer Anti-Ban Shield Live Telemetry */}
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
                      {data?.antiBan?.circuitTripped ? "COOLDOWN ACTIVE" : "PROTECTED"}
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
                      <span className="text-[#8696a0]">1. Browser Fingerprint</span>
                      <span className="text-emerald-300">Standard Chrome (Stealth)</span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-[#222e35]">
                      <span className="text-[#8696a0]">2. Human Pacing</span>
                      <span className="text-emerald-300">Jitter + Typing Indicator</span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-[#222e35]">
                      <span className="text-[#8696a0]">3. Session Lock</span>
                      <span className="text-emerald-300 truncate max-w-[160px]">
                        {data?.antiBan?.workerLockOwner || "Single-Instance Ready"}
                      </span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-[#222e35]">
                      <span className="text-[#8696a0]">4. Persistence</span>
                      <span className="text-emerald-300">
                        {data?.config?.redisConfigured
                          ? "Upstash Redis Split-Keys"
                          : "Local Split JSON (.data/)"}
                      </span>
                    </div>
                    <div className="flex justify-between py-1">
                      <span className="text-[#8696a0]">5. Always-On Signature</span>
                      <span className="text-emerald-300 flex items-center gap-1">
                        <Activity className="h-3 w-3" /> Enforced + Loop-Proof
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
