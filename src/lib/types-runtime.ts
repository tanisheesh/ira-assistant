import type { ScheduledReminder } from "./types";

/** Worker, anti-ban and brain runtime shapes (status telemetry and processing results). */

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
