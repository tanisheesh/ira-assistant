import { findContactJidByName, resolveSavedDisplayName } from "./contacts";
import { MentionedUser } from "./types";
import { WAKE_PREFIX_PATTERN } from "./wake-words";

export function getAssistantName(): string {
  return process.env.ASSISTANT_NAME || "Ira";
}

export function getOwnerName(): string {
  return process.env.OWNER_NAME || "Tanish";
}

/**
 * Extracts bare user ID before '@' from a WhatsApp JID or LID.
 * Example: "919876543210:12@s.whatsapp.net" -> "919876543210"
 */
export function getBareIdFromJid(jid: string): string {
  const beforeAt = jid.split("@")[0] || "";
  return beforeAt.split(":")[0] || beforeAt;
}

/**
 * Normalizes a WhatsApp JID (strips device suffix like :14 while keeping domain @s.whatsapp.net or @lid)
 */
export function normalizeJid(jid: string): string {
  if (!jid) return "";
  const [userPart, domainPart] = jid.split("@");
  if (!domainPart) return `${userPart}@s.whatsapp.net`;
  const cleanUser = userPart.split(":")[0];
  return `${cleanUser}@${domainPart}`;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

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

/**
 * Converts standard Markdown into native WhatsApp formatting and enforces Ira's
 * female first-person Hindi verb grammar across every outgoing reply.
 */
export function normalizeToWhatsAppMarkdown(text: string): string {
  if (!text) return "";

  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const normalizedLines = lines.map((line) => {
    if (/^\s*>/.test(line)) return line;

    let out = line;

    // 1. Markdown headings (# Title / ## Title / ### Title) -> WhatsApp *Title*
    out = out.replace(/^\s{0,3}#{1,6}\s+(.+?)\s*#*$/, (_, heading: string) => {
      const cleanHeading = heading.replace(/^\*+|\*+$/g, "").trim();
      return `*${cleanHeading}*`;
    });

    // 2. Markdown links [label](https://...) -> label (https://...)
    out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, "$1 ($2)");

    // 3. Markdown double-asterisk / double-underscore bold -> WhatsApp *bold*
    out = out.replace(/\*\*([^*\n]+?)\*\*/g, "*$1*");
    out = out.replace(/__([^_\n]+?)__/g, "*$1*");

    // 4. Markdown strikethrough ~~text~~ -> WhatsApp ~text~
    out = out.replace(/~~([^~\n]+?)~~/g, "~$1~");

    // 5. Markdown bullet lines (- item or * item) -> clean WhatsApp "• item"
    out = out.replace(/^\s*[-*]\s+(.+)$/, "• $1");

    // 6. Fix accidental masculine 1st-person Hindi verbs ("de raha hoon" -> "de rahi hu")
    // Strictly 1st-person only — NEVER touch 2nd/3rd-person male verbs like "tu kar raha tha"!
    out = out.replace(
      /\b(de|kar|bhej|bata|dekh|bol|likh|sun|soch|rakh|ja|aa|le|mil|padh|check\s+kar|add\s+kar|set\s+kar)\s+raha\s+(hoon|hu|hun)\b/gi,
      (_, verb: string) => `${verb} rahi hu`
    );
    out = out.replace(
      /\b(main|mai|mein)\s+([^.!?\n]{0,35}?)\b(de|kar|bhej|bata|dekh|bol|likh|sun|soch|rakh|ja|aa|le)\s+raha\s+tha\b/gi,
      (_, pron: string, mid: string, verb: string) => `${pron} ${mid}${verb} rahi thi`
    );
    out = out.replace(
      /\b(kar|de|bhej|bata|dekh|bol|likh|rakh)\s+dunga\b/gi,
      (_, v: string) => `${v} dungi`
    );
    out = out.replace(
      /\b(kar|de|bhej|bata|dekh|bol|likh|rakh)\s+lunga\b/gi,
      (_, v: string) => `${v} lungi`
    );

    return out;
  });

  return normalizedLines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * ALWAYS appends the required quote signature block:
 * `> Message from Ira, Tanish's Assistant`
 */
export function appendAssistantSignature(
  message: string,
  assistantName = getAssistantName(),
  ownerName = getOwnerName()
): string {
  const clean = normalizeToWhatsAppMarkdown(message);
  const signature = `> Message from ${assistantName}, ${ownerName}'s Assistant`;
  if (!clean) return signature;
  if (clean.includes(`> Message from ${assistantName}`)) {
    return clean;
  }
  return `${clean}\n\n${signature}`;
}

export function isAssistantOwnOutput(text: string, assistantName = getAssistantName()): boolean {
  if (!text) return false;
  return (
    text.includes(`> Message from ${assistantName}`) ||
    text.includes(`Message from ${assistantName},`)
  );
}

export interface WakeDetectionResult {
  mode: "direct" | "inline";
  /** Cleaned command text (empty string when bare "ira" was sent!) */
  command: string;
  bareInvocation: boolean;
}

/**
 * Smart wake-word detector:
 * 1. `mode: "direct"`: Starts with `Ira`, `Hey Ira`, `Sun Ira`, `Bhai Ira`, `@Ira`, `/ira`
 *    OR contains `@Ira` anywhere -> instant 0ms trigger!
 *    NOTE: Bare `"ira"` returns `bareInvocation: true, command: ""` (NEVER fake "Hello!" so quoted messages work!)
 * 2. `mode: "inline"`: Standalone word `\bira\b` appears in the middle or end of a sentence
 *    (e.g. "Nice, aapke Tara ke tarah meri Ira bhi ban ke ready hai", "kal 2 baje yaad dilana ira")
 *    -> routed to fast ~180ms AI Intent Gate!
 */
export function detectWakeInvocation(
  text: string,
  assistantName = getAssistantName()
): WakeDetectionResult | null {
  if (!text) return null;
  const trimmed = text.trim();

  if (isAssistantOwnOutput(trimmed, assistantName)) {
    return null;
  }

  const escaped = escapeRegExp(assistantName);

  // 1. Direct prefix invocation ("Ira ...", "Hey Ira ...", "@Ira ...", "Sun Ira ...")
  const prefixRegex = new RegExp(
    `^(?:(?:${WAKE_PREFIX_PATTERN})\\s+)?[@/]?${escaped}(?:\\b|[,:!\\-])[,:!\\-\\s]*(.*)$`,
    "is"
  );
  const prefixMatch = trimmed.match(prefixRegex);
  if (prefixMatch) {
    const rest = (prefixMatch[1] || "").trim();
    return {
      mode: "direct",
      command: rest,
      bareInvocation: rest.length === 0,
    };
  }

  // 2. Explicit @Ira anywhere in message -> direct trigger
  const atTagRegex = new RegExp(`@${escaped}\\b`, "i");
  if (atTagRegex.test(trimmed)) {
    return {
      mode: "direct",
      command: trimmed.replace(atTagRegex, "").trim(),
      bareInvocation: false,
    };
  }

  // 3. Standalone word "Ira" anywhere in middle or end (strict word boundaries: never matches "viral", "iran", "pirate")
  const inlineRegex = new RegExp(`\\b${escaped}\\b`, "i");
  if (inlineRegex.test(trimmed)) {
    return {
      mode: "inline",
      command: trimmed,
      bareInvocation: false,
    };
  }

  return null;
}

/**
 * Backward-compatible helper for tests/callers expecting string | null
 */
export function extractWakeCommand(
  text: string,
  assistantName = getAssistantName()
): string | null {
  const res = detectWakeInvocation(text, assistantName);
  if (!res || res.mode !== "direct") return null;
  return res.command || "Hello!";
}
