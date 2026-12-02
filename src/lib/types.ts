export interface MentionedUser {
  /** Full WhatsApp JID, e.g. "919876543210@s.whatsapp.net" or "12345678@lid" */
  jid: string;
  /** Bare ID part before '@', e.g. "919876543210" */
  bareId: string;
  /** Human-readable label resolved from saved phonebook / group metadata */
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
  /** WhatsApp stanza ID of the quoted message (enables multi-topic quote-chain tracing & reply anchoring) */
  quotedStanzaId?: string;
  /** Marker for a quoted message without text, e.g. "[sent a sticker]" */
  quotedMediaMarker?: string;
  /** True when the quoted message was sent by the owner (from history or contextInfo) */
  quotedFromMe?: boolean;
  /** Owner's own WhatsApp JID (`@s.whatsapp.net`) */
  ownerJid?: string;
  /** Owner's own WhatsApp LID (`@lid`) — fixes Self-Chat detection on modern MD */
  ownerLid?: string;
  /** Optional transcribed voice note text (from Groq Whisper) */
  voiceTranscript?: string;
  /** Optional quoted voice note transcript (e.g. quoting someone's 3-min voice note and typing "ira") */
  quotedVoiceTranscript?: string;
  /** Optional base64 image (from message or quoted image) for Vision Q&A */
  imageBase64?: string;
  imageMimeType?: string;
  /** Whether `imageBase64` is the owner's own photo or a photo they swipe-quoted */
  imageSource?: "own" | "quoted";
  /** True when message came from offline/reconnect catch-up (`append`) rather than live `notify` */
  isHistoricalCatchup?: boolean;
}

export type RecurrenceRule = "none" | "daily" | "weekdays" | "weekly" | "monthly";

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
  /** Smart Follow-Up Radar: if set, auto-cancels this reminder if this person replies in the chat before triggerAt! */
  watchForReplyFromJid?: string;
  watchForReplyFromName?: string;
  status: "pending" | "sent" | "cancelled" | "failed";
  sentAt?: string;
  cancelReason?: string;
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

export interface ExpenseItem {
  id: string;
  chatId: string;
  chatName?: string;
  description: string;
  amount: number;
  currency: string;
  /** Person who owes or is owed */
  personName: string;
  direction: "they_owe_me" | "i_owe_them" | "split";
  status: "open" | "settled";
  createdAt: string;
  settledAt?: string;
}

export interface FocusModeState {
  active: boolean;
  reason?: string;
  untilISO?: string | null;
  autoReplyInDms: boolean;
  startedAt?: string | null;
}

export interface MissedPing {
  id: string;
  chatId: string;
  chatName: string;
  senderName: string;
  text: string;
  timestamp: string;
  isMention: boolean;
}

export interface MorningBriefConfig {
  enabled: boolean;
  /** Hour in configured timezone (0-23, default 8) */
  hour: number;
  /** Minute (0-59, default 30) */
  minute: number;
  /** YYYY-MM-DD in local timezone of last sent brief (prevents duplicates) */
  lastSentDate?: string | null;
}

export type MemoryCategory = "owner_profile" | "people" | "chat_specific" | "general_notes";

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
  /** Cached 1-line social relationship & pronoun register for this chat (zero per-message inference cost) */
  relationshipHint?: string;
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
  messageId?: string;
  senderName: string;
  senderJid: string;
  text: string;
  timestamp: string;
  fromMe: boolean;
  /** True when this message was generated and sent by Ira (prevents self-attribution confusion!) */
  isAssistantReply?: boolean;
  /** Stanza ID of the message this entry replied to (enables multi-topic thread tracing) */
  quotedMessageId?: string;
  quotedSenderName?: string;
  quotedPreview?: string;
  /** ISO timestamp of the owner wake message that triggered this Ira reply (prevents 1s race drops) */
  triggerTimestamp?: string;
  /** History id of the owner message that triggered this Ira reply (links answers into topic threads) */
  triggerMessageId?: string;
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
    | "expense"
    | "focus"
    | "github"
    | "voice"
    | "vision"
    | "antiban"
    | "error";
  chatId: string;
  chatName?: string;
  input?: string;
  output: string;
  modelUsed?: string;
  latencyMs?: number;
}

export interface AntiBanMetrics {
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
}

export interface WorkerConnectionStatus {
  state: "connected" | "connecting" | "qr_ready" | "disconnected" | "standby";
  qrDataUrl?: string | null;
  pairingCode?: string | null;
  ownerJid?: string | null;
  ownerLid?: string | null;
  ownerName?: string | null;
  lastHeartbeat: string;
  uptimeSeconds: number;
  reconnectCount?: number;
  paused?: boolean;
  totalMessagesRead?: number;
  activeChatsCount?: number;
  lastMessageReadAt?: string | null;
  antiBan?: AntiBanMetrics;
  receiveHealth?: WorkerReceiveHealth;
}

/** Inbound-receive telemetry: detects a "deaf" socket that is connected but gets no messages. */
export interface WorkerReceiveHealth {
  lastDecodedAt: string | null;
  decodedLastHour: number;
  stubsLastHour: number;
  topStubReason: string | null;
  pendingNotificationsReceived: boolean;
  deafSuspect: boolean;
  deafReason: string | null;
  needsRelink: boolean;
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
  modelUsed?: string;
  reminderScheduled?: ScheduledReminder;
  /** True when reply should quote the triggering message in a group */
  shouldQuoteOriginal?: boolean;
  /** True when reply should anchor directly to the message the owner swipe-quoted (multi-topic clarity) */
  replyToQuotedTarget?: boolean;
  latencyMs?: number;
  paused?: boolean;
  /** Stable history id of the incoming (trigger) message */
  triggerHistoryId?: string;
  /** Stable history id under which Ira's reply was stored (re-keyed to the WhatsApp id after send) */
  replyHistoryId?: string;
  /** Reply text exactly as stored in history (no signature) for consistent UI rendering */
  replyDisplayText?: string;
  /** History message id the reply should be anchored (quoted) to */
  anchorMessageId?: string;
  /** True when every LLM provider failed and nothing was sent to a third-party chat */
  llmUnavailable?: boolean;
  /** Focused-topic message to visually quote when it is not the swiped message itself */
  anchor?: {
    messageId: string;
    fromMe: boolean;
    senderJid: string;
    text: string;
    /** Anchor is one of the last 2 messages — quoting it would add no clarity */
    isRecent: boolean;
  };
  /** Whether the swipe-quoted message was the owner's own (resolved from history) */
  quotedFromMe?: boolean;
}
