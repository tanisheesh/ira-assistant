import { ChatMessage } from "../ai-client";
import { getAssistantName, humanizeTextMentions } from "../mentions";
import { ChatHistoryEntry } from "../types";
import { isBareWakeText, isIraHistoryEntry, isReactionOnlyText } from "./quality-guard";

export function getCurrentTimezoneContext(tz = process.env.TIMEZONE || "Asia/Kolkata") {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

  const parts = Object.fromEntries(formatter.formatToParts(now).map((p) => [p.type, p.value]));
  const offset = tz === "Asia/Kolkata" || tz === "Asia/Calcutta" ? "+05:30" : "Z";
  const localISO = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offset}`;
  const readable = now.toLocaleString("en-IN", {
    timeZone: tz,
    dateStyle: "full",
    timeStyle: "medium",
  });

  return { now, localISO, readable, timezone: tz, offset };
}

export function formatRelativeTimeTag(
  timestampISO: string,
  nowMs = Date.now(),
  tz = process.env.TIMEZONE || "Asia/Kolkata"
): string {
  const tsMs = Date.parse(timestampISO);
  if (Number.isNaN(tsMs)) return "";

  const msgDate = new Date(tsMs);
  const nowDate = new Date(nowMs);
  const dayFmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const sameDay = dayFmt.format(msgDate) === dayFmt.format(nowDate);
  const clock = msgDate
    .toLocaleTimeString("en-IN", { timeZone: tz, hour: "numeric", minute: "2-digit", hour12: true })
    .toLowerCase();

  const datePart = sameDay
    ? clock
    : `${msgDate.toLocaleDateString("en-IN", { timeZone: tz, day: "numeric", month: "short" })}, ${clock}`;

  const diffMins = Math.max(0, Math.round((nowMs - tsMs) / 60_000));
  if (diffMins < 20) return datePart;
  if (diffMins < 60) return `${datePart} · ${diffMins}m ago`;
  if (diffMins < 24 * 60) {
    const h = Math.floor(diffMins / 60);
    const m = diffMins % 60;
    return m >= 5 ? `${datePart} · ${h}h ${m}m ago` : `${datePart} · ${h}h ago`;
  }
  return `${datePart} · ${Math.round(diffMins / (24 * 60))}d ago`;
}

function formatQuoteInline(entry: ChatHistoryEntry, mentionNames: Record<string, string>): string {
  if (!entry.quotedPreview) return "";
  const snippet = humanizeTextMentions(entry.quotedPreview, mentionNames)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 90);
  if (!snippet) return "";
  const who = entry.quotedSenderName ? `${entry.quotedSenderName}: ` : "";
  return ` [replying to ${who}"${snippet}"]`;
}

export function formatTranscriptLine(
  c: ChatHistoryEntry,
  tz: string,
  mentionNames: Record<string, string>,
  assistantName = getAssistantName()
): string {
  const timeShort = new Date(c.timestamp).toLocaleTimeString("en-IN", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
  const isIra = isIraHistoryEntry(c, assistantName);
  const assistantMatch = c.text.match(/>\s*Message from\s+([^,\n]+)/i);
  const speakerLabel = isIra
    ? `${assistantName} (YOU)`
    : assistantMatch
      ? `${c.senderName} [via ${assistantMatch[1].trim()}, AI Assistant]`
      : `${c.senderName}${c.fromMe ? " (Tanish / OWNER)" : ""}`;
  const cleanText = humanizeTextMentions(
    c.text.replace(/\n*>\s*Message from[^\n]*/gi, "").trim(),
    mentionNames
  );
  return `[${timeShort}] ${speakerLabel}${formatQuoteInline(c, mentionNames)}: ${cleanText}`;
}

export function buildNativeConversationTurns(params: {
  recentChat: ChatHistoryEntry[];
  tz: string;
  mentionNames: Record<string, string>;
  assistantName: string;
  ownerName: string;
  maxMessages: number;
  nowMs?: number;
}): ChatMessage[] {
  const nowMs = params.nowMs ?? Date.now();
  const filtered = params.recentChat
    .filter((c) => c.text.trim().length > 0 && !isBareWakeText(c.text, params.assistantName))
    .slice(-params.maxMessages);

  const turns: ChatMessage[] = [];
  for (const entry of filtered) {
    const cleanText = humanizeTextMentions(
      entry.text.replace(/\n*>\s*Message from[^\n]*/gi, "").trim(),
      params.mentionNames
    );
    if (!cleanText) continue;

    const isIra = isIraHistoryEntry(entry, params.assistantName);
    const role: "user" | "assistant" = isIra ? "assistant" : "user";
    const timeTag = formatRelativeTimeTag(entry.timestamp, nowMs, params.tz);
    const speaker = entry.fromMe ? params.ownerName : entry.senderName;
    const quotePart = isIra ? "" : formatQuoteInline(entry, params.mentionNames);
    const line = isIra
      ? cleanText
      : `${timeTag ? `[${timeTag}] ` : ""}${speaker}${quotePart}: ${cleanText}`;

    if (turns.length === 0 && role === "assistant") continue;
    const prev = turns[turns.length - 1];
    if (prev && prev.role === role) {
      prev.content = `${prev.content}\n${line}`;
    } else {
      turns.push({ role, content: line });
    }
  }
  return turns;
}

/**
 * Collects the other person's latest consecutive burst (up to 5 messages within 3 mins).
 * Uses `triggerTimestamp` on Ira's latest reply so messages arriving *while* Ira was
 * generating (1-3s race window) are NEVER silently dropped as "already answered"!
 */
export function extractSpeakerTargetBurst(
  recentChat: ChatHistoryEntry[],
  assistantName = getAssistantName()
): ChatHistoryEntry[] {
  let lastIraIdx = -1;
  for (let i = recentChat.length - 1; i >= 0; i--) {
    if (isIraHistoryEntry(recentChat[i], assistantName)) {
      lastIraIdx = i;
      break;
    }
  }

  let candidates: ChatHistoryEntry[];
  if (lastIraIdx >= 0) {
    const lastIra = recentChat[lastIraIdx];
    const triggerMs = lastIra.triggerTimestamp ? Date.parse(lastIra.triggerTimestamp) : NaN;
    if (!Number.isNaN(triggerMs)) {
      candidates = recentChat.filter((m, idx) => {
        if (idx === lastIraIdx || isIraHistoryEntry(m, assistantName)) return false;
        if (idx > lastIraIdx) return true;
        const ts = Date.parse(m.timestamp);
        return !m.fromMe && !Number.isNaN(ts) && ts > triggerMs;
      });
    } else {
      candidates = recentChat.slice(lastIraIdx + 1);
    }
  } else {
    candidates = recentChat;
  }

  const nonIra = candidates.filter(
    (m) => !isIraHistoryEntry(m, assistantName) && !isBareWakeText(m.text, assistantName)
  );
  let lastIdx = -1;
  for (let i = nonIra.length - 1; i >= 0; i--) {
    if (!nonIra[i].fromMe && nonIra[i].text.trim().length > 0) {
      lastIdx = i;
      break;
    }
  }
  if (lastIdx === -1) return [];

  const anchor = nonIra[lastIdx];
  const anchorMs = Date.parse(anchor.timestamp) || 0;
  const burst: ChatHistoryEntry[] = [anchor];

  for (let i = lastIdx - 1; i >= 0 && burst.length < 5; i--) {
    const candidate = nonIra[i];
    if (candidate.fromMe) {
      if (isReactionOnlyText(candidate.text)) continue;
      break;
    }
    if (candidate.senderJid !== anchor.senderJid && candidate.senderName !== anchor.senderName) {
      break;
    }
    const candMs = Date.parse(candidate.timestamp) || 0;
    if (anchorMs > 0 && candMs > 0 && anchorMs - candMs > 180_000) break;
    burst.unshift(candidate);
  }

  return burst;
}
