import type { WorkerReceiveHealth } from "@/lib/types";
export interface DashboardState {
  ownerEmail?: string;
  config: {
    assistantName: string;
    ownerName: string;
    timezone: string;
    groqConfigured: boolean;
    groqModel: string;
    groqFastModel: string;
    githubConfigured?: boolean;
    redisConfigured: boolean;
    qstashConfigured: boolean;
  };
  settings: {
    paused: boolean;
    updatedAt: string;
  };
  focusMode?: {
    active: boolean;
    reason?: string;
    untilISO?: string | null;
    autoReplyInDms: boolean;
    startedAt?: string | null;
  };
  missedPings?: Array<{
    id: string;
    chatId: string;
    chatName: string;
    senderName: string;
    text: string;
    timestamp: string;
    isMention: boolean;
  }>;
  morningBrief?: {
    enabled: boolean;
    hour: number;
    minute: number;
    lastSentDate?: string | null;
  };
  expenses?: Array<{
    id: string;
    chatId: string;
    chatName?: string;
    description: string;
    amount: number;
    currency: string;
    personName: string;
    direction: "they_owe_me" | "i_owe_them" | "split";
    status: "open" | "settled";
    createdAt: string;
  }>;
  antiBan: {
    paused: boolean;
    sentLastMinute: number;
    sentLastHour: number;
    sentToday?: number;
    maxPerMinute: number;
    maxPerHour: number;
    maxPerDay?: number;
    chatCooldownMs: number;
    circuitTripped: boolean;
    lastSendAt: string | null;
    workerLockOwner: string | null;
  };
  paidAiUsage?: {
    used: number;
    limit: number;
  };
  workerStatus: {
    state: "connected" | "connecting" | "qr_ready" | "disconnected" | "standby";
    qrDataUrl?: string | null;
    ownerJid?: string | null;
    ownerName?: string | null;
    lastHeartbeat: string;
    uptimeSeconds: number;
    reconnectCount?: number;
    totalMessagesRead?: number;
    activeChatsCount?: number;
    lastMessageReadAt?: string | null;
    receiveHealth?: WorkerReceiveHealth;
  };
  chatsMeta: Record<
    string,
    {
      chatId: string;
      name: string;
      isGroup: boolean;
      tone: "auto" | "casual" | "professional";
      messageCount?: number;
      lastMessagePreview?: string;
      lastSenderName?: string;
      lastMessageAt?: string;
      historySummary?: string;
      relationshipHint?: string;
      historyDigestedAt?: string;
      historyMessagesIndexed?: number;
      updatedAt: string;
    }
  >;
  historySync?: {
    phase: "idle" | "awaiting_qr" | "receiving" | "digesting" | "completed";
    waSyncProgress: number;
    totalMessagesReceived: number;
    totalChatsDiscovered: number;
    chatsQueuedForDigest: number;
    chatsDigested: number;
    memoriesExtracted: number;
    styleSamplesLearned: number;
    currentChatBeingRead?: string | null;
    startedAt?: string | null;
    completedAt?: string | null;
    lastUpdatedAt: string;
  };
  liveFeed: Array<{
    id: string;
    chatId: string;
    chatName: string;
    isGroup: boolean;
    senderName: string;
    fromMe: boolean;
    text: string;
    timestamp: string;
  }>;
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
    watchForReplyFromJid?: string;
    watchForReplyFromName?: string;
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
    modelUsed?: string;
    latencyMs?: number;
  }>;
}

export type NavSection = "overview" | "ira" | "chats" | "reminders" | "memory" | "setup";
