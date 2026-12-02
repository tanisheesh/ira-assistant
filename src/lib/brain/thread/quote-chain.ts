import { ChatHistoryEntry } from "../../types";
import { isBareWakeText } from "../quality-guard";
import { normalizeForMatch } from "./thread-format";

const MAX_ANCESTOR_HOPS = 8;
const MIN_PREFIX_MATCH_CHARS = 12;

/**
 * Finds the history entry the owner swipe-quoted: by stanza id first, otherwise by a strict
 * normalized text match (exact, or ≥12-char prefix) preferring the quoted sender, so short
 * common texts ("haan bhai") never latch onto a message from a different topic.
 */
export function findQuotedAnchor(
  recentChat: ChatHistoryEntry[],
  params: {
    quotedStanzaId?: string;
    quotedText?: string;
    quotedSenderName?: string;
    currentMessageId?: string;
    ownerName: string;
    mentionNames: Record<string, string>;
  }
): { anchor?: ChatHistoryEntry; ambiguous: boolean } {
  if (params.quotedStanzaId) {
    const byId = recentChat.find((m) => m.messageId === params.quotedStanzaId);
    if (byId) return { anchor: byId, ambiguous: false };
  }
  if (!params.quotedText) return { ambiguous: false };

  const needle = normalizeForMatch(params.quotedText, params.mentionNames);
  if (needle.length < 4) return { ambiguous: false };

  const candidates = recentChat.filter((m) => {
    if (m.messageId && m.messageId === params.currentMessageId) return false;
    const hay = normalizeForMatch(m.text, params.mentionNames);
    if (!hay) return false;
    if (hay === needle) return true;
    if (needle.length >= MIN_PREFIX_MATCH_CHARS && hay.startsWith(needle)) return true;
    return hay.length >= MIN_PREFIX_MATCH_CHARS && needle.startsWith(hay);
  });
  if (candidates.length === 0) return { ambiguous: false };

  const sender = (params.quotedSenderName || "").toLowerCase();
  const bySender = sender
    ? candidates.filter((m) => {
        const name = (m.fromMe ? params.ownerName : m.senderName).toLowerCase();
        return name === sender || name.includes(sender) || sender.includes(name);
      })
    : [];
  const pool = bySender.length > 0 ? bySender : candidates;
  return { anchor: pool[pool.length - 1], ambiguous: pool.length > 1 };
}

/**
 * Builds the focused topic thread around an anchor from explicit links only:
 * ancestors (quote + trigger links, up to 8 hops) and descendants (anything replying into
 * the thread, including Ira's linked answers). Adjacent messages from the same sender are
 * deliberately NOT pulled in — in multi-topic chats they are often a different topic.
 * Root and anchor are always kept when trimming.
 */
export function collectFocusChain(
  recentChat: ChatHistoryEntry[],
  anchor: ChatHistoryEntry,
  opts: { excludeIds?: string[]; maxEntries?: number; assistantName?: string } = {}
): ChatHistoryEntry[] {
  const exclude = new Set((opts.excludeIds || []).filter(Boolean));
  const maxEntries = opts.maxEntries ?? 8;
  const eligible = recentChat.filter(
    (m) => !(m.messageId && exclude.has(m.messageId)) && !isBareWakeText(m.text, opts.assistantName)
  );
  const byId = new Map<string, ChatHistoryEntry>();
  for (const m of eligible) if (m.messageId) byId.set(m.messageId, m);

  const selected = new Set<ChatHistoryEntry>([anchor]);
  let root = anchor;
  let cur: ChatHistoryEntry | undefined = anchor;
  for (let hop = 0; hop < MAX_ANCESTOR_HOPS && cur; hop++) {
    const parentId: string | undefined = cur.quotedMessageId || cur.triggerMessageId;
    const parent: ChatHistoryEntry | undefined = parentId ? byId.get(parentId) : undefined;
    if (!parent || selected.has(parent)) break;
    selected.add(parent);
    root = parent;
    cur = parent;
  }

  let added = true;
  while (added) {
    added = false;
    const ids = new Set(
      Array.from(selected)
        .map((m) => m.messageId)
        .filter((id): id is string => Boolean(id))
    );
    for (const m of eligible) {
      if (selected.has(m)) continue;
      const link = m.quotedMessageId || m.triggerMessageId;
      if (link && ids.has(link)) {
        selected.add(m);
        added = true;
      }
    }
  }

  const ordered = eligible.filter((m) => selected.has(m));
  if (ordered.length <= maxEntries) return ordered;
  const keep = new Set<ChatHistoryEntry>([root, anchor]);
  for (let i = ordered.length - 1; i >= 0 && keep.size < maxEntries; i--) keep.add(ordered[i]);
  return ordered.filter((m) => keep.has(m));
}
