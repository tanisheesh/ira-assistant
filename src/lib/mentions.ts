import { findContactJidByName, resolveSavedDisplayName } from "./contacts";
import { MentionedUser } from "./types";
import { escapeRegExp } from "./regex";
import { getAssistantName } from "./assistant-identity";
import { getBareIdFromJid, normalizeJid } from "./jid";

export { getAssistantName, getOwnerName } from "./assistant-identity";
export { getBareIdFromJid, normalizeJid } from "./jid";
export {
  appendAssistantSignature,
  isAssistantOwnOutput,
  normalizeToWhatsAppMarkdown,
} from "./whatsapp-format";
export { detectWakeInvocation, extractWakeCommand } from "./wake-detection";
export type { WakeDetectionResult } from "./wake-detection";

/**
 * Replaces raw numeric WhatsApp mentions (`@100000000000011` or `@919876543210`)
 * with human-readable saved contact names (`@Sam`) for Dashboard / LLM display!
 */
export function humanizeTextMentions(
  text: string,
  extraNameMap: Record<string, string> = {}
): string {
  if (!text) return "";
  return text.replace(/@(\d{7,16})\b/g, (full, bareId: string) => {
    const known =
      extraNameMap[bareId] ||
      extraNameMap[`${bareId}@lid`] ||
      extraNameMap[`${bareId}@s.whatsapp.net`] ||
      resolveSavedDisplayName(bareId);
    return known ? `@${known}` : full;
  });
}

/**
 * Builds structured MentionedUser objects from BOTH:
 * 1. WhatsApp's native `mentionedJids` (resolving each JID to Tanish's saved phonebook name!)
 * 2. Plain-text `@Name` tags typed manually (e.g. "@Sam") resolved against the group's
 *    real participants & saved contact book so WhatsApp tags them properly in blue!
 */
export function parseMentions(
  text: string,
  mentionedJids: string[] = [],
  mentionNames: Record<string, string> = {},
  groupParticipantJids: string[] = []
): MentionedUser[] {
  const byJid = new Map<string, MentionedUser>();

  // 1. Resolve native WhatsApp mentionedJids first
  for (const rawJid of mentionedJids) {
    const jid = normalizeJid(rawJid);
    if (!jid) continue;
    const bareId = getBareIdFromJid(jid);
    const savedName = resolveSavedDisplayName(jid) || mentionNames[jid] || mentionNames[bareId];

    // Reject weird non-alphabetic pushNames like "?" or lone emojis
    const cleanSaved = savedName && /[a-zA-Z]/.test(savedName) ? savedName : undefined;

    byJid.set(jid, {
      jid,
      bareId,
      displayName: cleanSaved,
    });
  }

  // 2. Also detect plain-text `@Name` tags (like "@Sam" or "@Dev")
  const atMatches = Array.from(
    text.matchAll(/@([A-Za-z][A-Za-z0-9_.]*(?:\s+[A-Za-z][A-Za-z0-9_.]*)?)/g)
  );
  const assistantLower = getAssistantName().toLowerCase();

  for (const match of atMatches) {
    const rawCandidate = match[1].trim();
    if (!rawCandidate || rawCandidate.toLowerCase() === assistantLower) continue;

    // Try full 2-word match first, then 1-word first-name match
    const candidates = [rawCandidate, rawCandidate.split(/\s+/)[0]];
    for (const cand of candidates) {
      if (cand.toLowerCase() === assistantLower) continue;
      const found = findContactJidByName(cand, groupParticipantJids, mentionNames);
      if (found) {
        const jid = normalizeJid(found.jid);
        if (!byJid.has(jid)) {
          byJid.set(jid, {
            jid,
            bareId: getBareIdFromJid(jid),
            displayName: found.displayName,
          });
        }
        break;
      }
    }
  }

  return Array.from(byJid.values());
}

/**
 * Formats outgoing message text & `mentions` JID list cleanly:
 *
 * - `mode === "whatsapp-socket"`:
 *   Converts `@Full Name` or `@FirstName` into `@<exact_bareId>` AND guarantees `<exact_jid>`
 *   is included in `mentionedJids` so WhatsApp natively renders a clickable BLUE `@Name` tag
 *   (and notifies the person) instead of pasting plain text or raw numbers!
 *   Also scans for any `@Name` the LLM wrote dynamically and resolves it against group participants!
 *
 * - `mode === "display"`:
 *   Converts `@<bareId>` / `@<jid>` into `@<SavedName>` for clean human-readable Dashboard UI!
 */
export function formatOutgoingMentions(
  text: string,
  mentions: MentionedUser[],
  mode: "whatsapp-socket" | "display" = "whatsapp-socket",
  groupParticipantJids: string[] = [],
  extraNameMap: Record<string, string> = {}
): { text: string; mentionedJids: string[] } {
  let formatted = text;
  const resolvedMap = new Map<string, MentionedUser>();

  for (const m of mentions) {
    resolvedMap.set(normalizeJid(m.jid), {
      ...m,
      jid: normalizeJid(m.jid),
      bareId: getBareIdFromJid(m.jid),
      displayName: m.displayName || resolveSavedDisplayName(m.jid),
    });
  }

  // Also scan outgoing LLM text for any `@Name` it mentioned so we resolve & tag them properly too!
  const extraParsed = parseMentions(formatted, [], extraNameMap, groupParticipantJids);
  for (const em of extraParsed) {
    if (!resolvedMap.has(em.jid)) {
      resolvedMap.set(em.jid, em);
    }
  }

  const activeMentionJids = new Set<string>();

  for (const m of resolvedMap.values()) {
    if (mode === "whatsapp-socket") {
      let matchedInText = false;

      if (m.displayName) {
        // Match full display name first (case-insensitive)
        const fullRx = new RegExp(`@${escapeRegExp(m.displayName)}\\b`, "gi");
        if (fullRx.test(formatted)) {
          formatted = formatted.replace(fullRx, `@${m.bareId}`);
          matchedInText = true;
        }
        // Match first name too (e.g. LLM wrote "@Dev" for "Dev")
        const firstWord = m.displayName.split(/\s+/)[0];
        if (firstWord && firstWord.length >= 2) {
          const firstRx = new RegExp(`@${escapeRegExp(firstWord)}\\b`, "gi");
          if (firstRx.test(formatted)) {
            formatted = formatted.replace(firstRx, `@${m.bareId}`);
            matchedInText = true;
          }
        }
      }

      if (formatted.includes(`@${m.jid}`)) {
        formatted = formatted.replaceAll(`@${m.jid}`, `@${m.bareId}`);
        matchedInText = true;
      }

      if (formatted.includes(`@${m.bareId}`)) {
        matchedInText = true;
      }

      if (matchedInText) {
        activeMentionJids.add(m.jid);
      }
    } else {
      // Display mode: replace raw numeric tags with saved contact names!
      if (m.displayName) {
        formatted = formatted
          .replaceAll(`@${m.jid}`, `@${m.displayName}`)
          .replaceAll(`@${m.bareId}`, `@${m.displayName}`);
      }
      activeMentionJids.add(m.jid);
    }
  }

  if (mode === "display") {
    formatted = humanizeTextMentions(formatted, extraNameMap);
  }

  return {
    text: formatted,
    mentionedJids: Array.from(activeMentionJids),
  };
}
