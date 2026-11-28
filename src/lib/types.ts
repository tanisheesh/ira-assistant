export interface MentionedUser {
  /** Full WhatsApp JID, e.g. "919876543210@s.whatsapp.net" or "12345678@lid" */
  jid: string;
  /** Bare ID part before '@', e.g. "919876543210" */
  bareId: string;
  /** Human-readable label if known from contacts/group metadata or text */
  displayName?: string;
}

export interface IncomingWhatsAppMessage {
  messageId: string;
  chatId: string;
  chatName?: string;
  isGroup?: boolean;
  senderJid: string;
  senderName?: string;
  fromMe: boolean;
  text: string;
  timestamp: number;
  mentionedJids: string[];
  /** Map of JID or bareId -> display name resolved from saved contacts / group metadata */
  mentionNames?: Record<string, string>;
  /** Exact JIDs of participants in this group (matches group's addressingMode: @lid or @s.whatsapp.net) */
  groupParticipantJids?: string[];
  quotedText?: string;
  quotedSenderJid?: string;
  quotedSenderName?: string;
  /** Owner's own WhatsApp JID (used for cross-chat "remind me personally in DM") */
  ownerJid?: string;
}

export type RecurrenceRule =
  | "none"
  | "daily"
  | "weekdays"
  | "weekly"
  | "monthly";

export interface ScheduledReminder {
  id: string;
  /** Chat where the command was issued */
  chatId: string;
  chatName?: string;
  /** Chat where the reminder should actually be delivered (defaults to chatId; can be owner's DM/Self-Chat) */
  targetChatId?: string;
  targetChatName?: string;
  createdAt: string;
  /** ISO 8601 timestamp when reminder should fire */
  triggerAt: string;
  recurrence: RecurrenceRule;
  /** Task summary, e.g. "Put master task list in the group" */
  taskDescription: string;
  /** The pre-generated message to send at triggerAt (without footer signature) */
  reminderMessage: string;
  /** JIDs to mention when sending the reminder */
  mentionedJids: string[];
  /** Map of JID -> display name for UI display */
  mentionNames?: Record<string, string>;
  status: "pending" | "sent" | "cancelled" | "failed";
  sentAt?: string;
  occurrenceCount?: number;
  qstashMessageId?: string;
}

export interface TaskItem {
  id: string;
  chatId: string;
  chatName?: string;
  title: string;
  assigneeJid?: string;
  assigneeName?: string;
  dueTime?: string;
  status: "pending" | "done";
  createdAt: string;
  completedAt?: string;
}

export type MemoryCategory =
  | "owner_profile"
  | "people"
  | "chat_specific"
  | "general_notes";

export interface MemoryNote {
  id: string;
  category: MemoryCategory;
  key: string;
  content: string;
  tags: string[];
  chatId?: string;
  chatName?: string;
  personName?: string;
  personJid?: string;
  source: "explicit" | "auto";
  createdAt: string;
  updatedAt: string;
}

export type ChatToneMode = "auto" | "casual" | "professional";

export interface ChatMeta {
  chatId: string;
  name: string;
  isGroup: boolean;
  tone: ChatToneMode;
  participantNames?: Record<string, string>;
  participantJids?: string[];
  messageCount?: number;
  lastMessagePreview?: string;
  lastSenderName?: string;
  lastMessageAt?: string;
  /** Distilled A-to-Z historical dossier of this chat (auto-updated as new messages arrive!) */
  historySummary?: string;
  historyDigestedAt?: string;
  historyMessagesIndexed?: number;
  /** Tracks whether on-demand older history backfill was requested for this chat */
  backfillRequested?: boolean;
  updatedAt: string;
}

export interface HistorySyncState {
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
}

export interface LiveFeedItem {
  id: string;
  chatId: string;
  chatName: string;
  isGroup: boolean;
  senderName: string;
  fromMe: boolean;
  text: string;
  timestamp: string;
}

export interface StyleSample {
  text: string;
  capturedAt: string;
  chatType: "group" | "dm";
}

export interface PersonaProfile {
  /** Distilled natural-language profile of Tanish's speaking style */
  voiceDna: string;
  /** Default tone when chat tone is "auto" */
  defaultTone: "casual" | "professional";
  /** Auto-captured + manually pasted real messages from Tanish */
  styleSamples: StyleSample[];
  /** Number of samples captured since last automatic Voice DNA analysis */
  samplesSinceAnalysis: number;
  lastAnalyzedAt: string | null;
  /** Custom explicit style rules added by Tanish */
  customRules: string[];
}

export interface ChatHistoryEntry {
  senderName: string;
  senderJid: string;
  text: string;
  timestamp: string;
  fromMe: boolean;
}

export interface ActivityLog {
  id: string;
  timestamp: string;
  type:
    | "command"
    | "reminder_scheduled"
    | "reminder_fired"
    | "task"
    | "memory"
    | "persona"
    | "antiban"
    | "error";
  chatId: string;
  chatName?: string;
  input?: string;
  output: string;
  latencyMs?: number;
}

export interface AntiBanMetrics {
  paused: boolean;
  sentLastMinute: number;
  sentLastHour: number;
  maxPerMinute: number;
  maxPerHour: number;
  chatCooldownMs: number;
  circuitTripped: boolean;
  lastSendAt: string | null;
  workerLockOwner: string | null;
}

export interface WorkerConnectionStatus {
  state: "connected" | "connecting" | "qr_ready" | "disconnected" | "standby";
  qrDataUrl?: string | null;
  pairingCode?: string | null;
  ownerJid?: string | null;
  ownerName?: string | null;
  lastHeartbeat: string;
  uptimeSeconds: number;
  reconnectCount?: number;
  paused?: boolean;
  totalMessagesRead?: number;
  activeChatsCount?: number;
  lastMessageReadAt?: string | null;
  antiBan?: AntiBanMetrics;
}

export interface AssistantSettings {
  paused: boolean;
  updatedAt: string;
}

export interface IraProcessResult {
  triggered: boolean;
  replyText?: string;
  mentions?: string[];
  actionTaken?: string;
  reminderScheduled?: ScheduledReminder;
  latencyMs?: number;
  paused?: boolean;
}
