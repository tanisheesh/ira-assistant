import { resolveFormattedPhone, resolveSavedDisplayName } from "./contacts";
import { humanizeTextMentions } from "./mentions";
import type { ChatHistoryEntry, ChatMeta, LiveFeedItem, ScheduledReminder } from "./types";

/**
 * Display-time healing for the dashboard: swaps raw phone/LID labels for saved contact names,
 * humanizes `@123…` mentions and hides empty "ghost" LID chats. Reads the in-process contact
 * book, so call `loadContactBook()` first.
 */

/** True for a missing label or a bare phone/LID number (`+91 98765-43210`, `100000000000011`). */
export function isNumericLabel(label?: string): boolean {
  return !label || /^\+?\d{7,}$/.test(label.replace(/[\s\-()]/g, ""));
}

function bestNameFor(id: string): string | undefined {
  return resolveSavedDisplayName(id) || resolveFormattedPhone(id);
}

export function healChatMessages(
  messages: ChatHistoryEntry[],
  meta: Pick<ChatMeta, "participantNames"> | null | undefined
): ChatHistoryEntry[] {
  return messages.map((m) => ({
    ...m,
    senderName:
      !m.fromMe && isNumericLabel(m.senderName)
        ? bestNameFor(m.senderJid) || m.senderName
        : m.senderName,
    text: humanizeTextMentions(m.text, meta?.participantNames),
  }));
}

/** Resolves DM names and drops DMs that only ever showed up as an unnamed, empty LID. */
export function healChatsMeta(chatsMeta: Record<string, ChatMeta>): Record<string, ChatMeta> {
  const healed: Record<string, ChatMeta> = Object.create(null);
  for (const [cid, meta] of Object.entries(chatsMeta)) {
    const resolved = meta.isGroup ? undefined : bestNameFor(cid);
    const name =
      resolved && (isNumericLabel(meta.name) || meta.name === "Direct Chat") ? resolved : meta.name;

    const isEmptyGhostLid =
      !meta.isGroup &&
      isNumericLabel(name) &&
      !meta.historySummary &&
      !meta.lastMessagePreview &&
      !meta.messageCount;
    if (isEmptyGhostLid) continue;

    healed[cid] = {
      ...meta,
      name,
      historySummary: meta.historySummary
        ? humanizeTextMentions(meta.historySummary, meta.participantNames)
        : undefined,
      lastMessagePreview: meta.lastMessagePreview
        ? humanizeTextMentions(meta.lastMessagePreview, meta.participantNames)
        : undefined,
    };
  }
  return healed;
}

/** `healedChatsMeta` is the output of `healChatsMeta` (its names are already resolved). */
export function healLiveFeed(
  liveFeed: LiveFeedItem[],
  healedChatsMeta: Record<string, ChatMeta>
): LiveFeedItem[] {
  return liveFeed.map((item) => {
    const meta = healedChatsMeta[item.chatId];
    const chatName =
      (!item.isGroup && bestNameFor(item.chatId)) ||
      (meta?.name && !isNumericLabel(meta.name) ? meta.name : undefined) ||
      item.chatName;
    const senderName =
      !item.fromMe && isNumericLabel(item.senderName)
        ? bestNameFor(item.senderName) || item.senderName
        : item.senderName;
    return {
      ...item,
      chatName,
      senderName,
      text: humanizeTextMentions(item.text, meta?.participantNames),
    };
  });
}

export function healReminders(reminders: ScheduledReminder[]): ScheduledReminder[] {
  return reminders.map((r) => ({
    ...r,
    reminderMessage: humanizeTextMentions(r.reminderMessage, r.mentionNames),
  }));
}
