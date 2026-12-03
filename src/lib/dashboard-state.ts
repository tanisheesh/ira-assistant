import type {
  ActivityLog,
  AntiBanMetrics,
  ChatMeta,
  ExpenseItem,
  FocusModeState,
  HistorySyncState,
  LiveFeedItem,
  MemoryNote,
  MissedPing,
  MorningBriefConfig,
  PersonaProfile,
  ScheduledReminder,
  TaskItem,
  WorkerConnectionStatus,
} from "@/lib/types";

/** `GET /api/dashboard` snapshot; nested shapes are the server's own types (all dates are ISO strings). */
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
  focusMode?: FocusModeState;
  missedPings?: MissedPing[];
  morningBrief?: MorningBriefConfig;
  expenses?: ExpenseItem[];
  antiBan: AntiBanMetrics;
  paidAiUsage?: {
    used: number;
    limit: number;
  };
  workerStatus: WorkerConnectionStatus;
  chatsMeta: Record<string, ChatMeta>;
  historySync?: HistorySyncState;
  liveFeed: LiveFeedItem[];
  persona: PersonaProfile;
  reminders: ScheduledReminder[];
  tasks: TaskItem[];
  memories: MemoryNote[];
  logs: ActivityLog[];
}

export type NavSection = "overview" | "ira" | "chats" | "reminders" | "memory" | "setup";
