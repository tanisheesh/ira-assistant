import { ChatHistoryEntry } from "../../types";

export type FocusKind =
  | "quoted_thread"
  | "ira_followup"
  | "latest_burst"
  | "open_questions"
  | "topic_match"
  | "no_new_target"
  | "none";

export interface FocusedThreadResult {
  kind: FocusKind;
  /** Chat-data lines for the focused topic (always wrapped as untrusted by the writer). */
  targetBlock: string;
  /** Code-authored, trusted instruction telling the writer which topic to answer. */
  directive: string;
  rawTargetText: string;
  targetSpeaker: string;
  /** Chronological history entries of the focused topic (excludes the current command). */
  focusEntries: ChatHistoryEntry[];
  /** History message id Ira's reply belongs to (quote anchor + thread link). */
  anchorMessageId?: string;
  anchorEntry?: ChatHistoryEntry;
  hasSubstantiveTarget: boolean;
  hasOpenQuestions: boolean;
  shouldAnchorToQuotedMessage: boolean;
  confidence: "high" | "medium" | "low";
}

export interface ResolveThreadParams {
  recentChat: ChatHistoryEntry[];
  cleanHumanCommand: string;
  bareInvocation: boolean;
  quotedText?: string;
  quotedVoiceTranscript?: string;
  quotedSenderName?: string;
  quotedStanzaId?: string;
  /** Media marker of a quoted message without text (sticker, photo, document, poll…). */
  quotedMediaMarker?: string;
  /** Id of the message being processed (excluded from every focus block). */
  currentMessageId?: string;
  mentionNames: Record<string, string>;
  tz: string;
  nowMs: number;
  assistantName: string;
  ownerName: string;
  isGroup: boolean;
  isSelfChat: boolean;
  resolvedChatName: string;
}
