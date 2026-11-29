import { humanizeTextMentions } from "../../mentions";
import { ChatHistoryEntry } from "../../types";
import { isIraHistoryEntry } from "../quality-guard";
import { formatRelativeTimeTag } from "../transcript";

const SIGNATURE_RX = /\n*>\s*Message from[^\n]*/gi;

export function stripAssistantSignature(text: string): string {
  return text.replace(SIGNATURE_RX, "").trim();
}

/** Speaker names come from untrusted contacts: keep them short and free of markup. */
export function sanitizeSpeakerLabel(name: string): string {
  return (
    name
      .replace(/[\r\n\t<>[\]{}"`]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 40) || "someone"
  );
}

export function speakerLabelFor(
  m: ChatHistoryEntry,
  ownerName: string,
  assistantName: string
): string {
  if (isIraHistoryEntry(m, assistantName)) return `${assistantName} (you)`;
  return m.fromMe ? ownerName : m.senderName;
}

/** Normalized text for quote matching (no signature, mentions, punctuation or case). */
export function normalizeForMatch(text: string, mentionNames: Record<string, string> = {}): string {
  return humanizeTextMentions(stripAssistantSignature(text), mentionNames)
    .toLowerCase()
    .replace(/[*_~`]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function formatFocusLine(
  m: ChatHistoryEntry,
  ctx: {
    nowMs: number;
    tz: string;
    mentionNames: Record<string, string>;
    ownerName: string;
    assistantName: string;
  }
): string {
  const tag = formatRelativeTimeTag(m.timestamp, ctx.nowMs, ctx.tz);
  const who = speakerLabelFor(m, ctx.ownerName, ctx.assistantName);
  const clean = humanizeTextMentions(stripAssistantSignature(m.text), ctx.mentionNames);
  const quote = m.quotedPreview
    ? ` [replying to ${m.quotedSenderName ? `${m.quotedSenderName}: ` : ""}"${humanizeTextMentions(
        m.quotedPreview,
        ctx.mentionNames
      )
        .replace(/\s+/g, " ")
        .slice(0, 80)}"]`
    : "";
  return `${tag ? `[${tag}] ` : ""}${who}${quote}: "${clean}"`;
}
