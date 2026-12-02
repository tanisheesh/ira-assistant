import { IncomingWhatsAppMessage, MentionedUser, ScheduledReminder } from "../../types";
import { IraRouterDecision } from "../schemas";

export interface BrainToolContext {
  decision: IraRouterDecision;
  msg: IncomingWhatsAppMessage;
  resolvedChatName: string;
  isGroup: boolean;
  isSelfChat: boolean;
  ownerName: string;
  cleanHumanCommand: string;
  mentions: MentionedUser[];
  mode: "whatsapp-socket" | "display";
  groupParticipantJids: string[];
  combinedMentionNames: Record<string, string>;
  timezone: string;
  initialReply: string;
}

export interface BrainToolResult {
  replyBody: string;
  scheduledReminder?: ScheduledReminder;
  /** Grounded data block (already wrapped as untrusted) for the writer to answer from. */
  toolContextBlock?: string;
}

export type ToolHandler = (ctx: BrainToolContext) => Promise<BrainToolResult>;
