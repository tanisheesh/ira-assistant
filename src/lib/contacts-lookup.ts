import { getBareIdFromJid, normalizeJid } from "./jid";
import { contactState, NameEntry } from "./contacts-state";

/** Read side of the contact book: names, saved-contact checks, name search and phone formatting. */

/** Best known name entry for a JID/LID/bare id, following LID <-> PN links. */
function lookupNameEntry(jidOrId?: string | null): NameEntry | undefined {
  if (!jidOrId) return undefined;
  const norm = jidOrId.includes("@") ? normalizeJid(jidOrId) : jidOrId.trim();
  const bare = getBareIdFromJid(norm);

  const direct = contactState.book.names[norm] || contactState.book.names[bare];
  if (direct?.name) return direct;

  const linkedPn = contactState.book.lidToJid[norm] || contactState.book.lidToJid[bare];
  if (linkedPn) {
    const found =
      contactState.book.names[linkedPn] || contactState.book.names[getBareIdFromJid(linkedPn)];
    if (found?.name) return found;
  }

  const linkedLid = contactState.book.jidToLid[norm] || contactState.book.jidToLid[bare];
  if (linkedLid) {
    const found =
      contactState.book.names[linkedLid] || contactState.book.names[getBareIdFromJid(linkedLid)];
    if (found?.name) return found;
  }

  return undefined;
}

/**
 * Resolves ANY JID, LID, or bare numeric ID into the best known display name (saved phonebook
 * name first, then verified business name, then push name).
 */
export function resolveSavedDisplayName(jidOrId?: string | null): string | undefined {
  return lookupNameEntry(jidOrId)?.name;
}

/** True only when the owner actually saved this contact in the phonebook (not a push name). */
export function isSavedPhonebookContact(jidOrId?: string | null): boolean {
  return lookupNameEntry(jidOrId)?.priority === 3;
}

/**
 * Looks up a person's exact WhatsApp JID by name (e.g. "Sam" -> "100000000000013@lid" or "9198...@s.whatsapp.net").
 * Prioritizes `preferredJids` (participants of the current group!) so the returned JID matches
 * the group's exact addressing mode (`@lid` vs `@s.whatsapp.net`) for guaranteed clickable blue tags!
 */
export function findContactJidByName(
  nameQuery: string,
  preferredJids: string[] = [],
  extraNameMap: Record<string, string> = {}
): { jid: string; displayName: string } | null {
  const q = nameQuery.trim().toLowerCase().replace(/^@/, "");
  if (!q || q.length < 2) return null;

  const scoreMatch = (candidateName: string): number => {
    const c = candidateName.trim().toLowerCase();
    if (!c) return 0;
    if (c === q) return 100;
    const firstWord = c.split(/\s+/)[0];
    if (firstWord === q) return 90;
    if (c.startsWith(q)) return 80;
    if (c.split(/\s+/).some((w) => w.startsWith(q))) return 70;
    if (c.includes(q)) return 50;
    return 0;
  };

  // 1. Search current group participants FIRST (exact addressing mode guaranteed!)
  let bestGroup: { jid: string; displayName: string; score: number } | null = null;
  for (const rawJid of preferredJids) {
    const jid = normalizeJid(rawJid);
    const bare = getBareIdFromJid(jid);
    const displayName = extraNameMap[jid] || extraNameMap[bare] || resolveSavedDisplayName(jid);
    if (!displayName) continue;
    const s = scoreMatch(displayName);
    if (s > 0 && (!bestGroup || s > bestGroup.score)) {
      bestGroup = { jid, displayName, score: s };
    }
  }
  if (bestGroup) {
    return { jid: bestGroup.jid, displayName: bestGroup.displayName };
  }

  // 2. Fallback: search extraNameMap (stored participantNames in ChatMeta)
  let bestExtra: { jid: string; displayName: string; score: number } | null = null;
  for (const [k, v] of Object.entries(extraNameMap)) {
    if (!k.includes("@")) continue;
    const s = scoreMatch(v);
    if (s > 0 && (!bestExtra || s > bestExtra.score)) {
      bestExtra = { jid: normalizeJid(k), displayName: v, score: s };
    }
  }
  if (bestExtra) {
    return { jid: bestExtra.jid, displayName: bestExtra.displayName };
  }

  // 3. Fallback: search global saved contact book
  let bestGlobal: { jid: string; displayName: string; score: number } | null = null;
  for (const [k, entry] of Object.entries(contactState.book.names)) {
    if (!k.includes("@")) continue;
    const s = scoreMatch(entry.name) + entry.priority;
    if (s > 3 && (!bestGlobal || s > bestGlobal.score)) {
      bestGlobal = { jid: k, displayName: entry.name, score: s };
    }
  }
  if (bestGlobal) {
    return { jid: bestGlobal.jid, displayName: bestGlobal.displayName };
  }

  return null;
}

/**
 * Resolves a human-formatted phone number (e.g. "+91 98652 08017") for an unsaved contact's LID or JID.
 */
export function resolveFormattedPhone(jidOrId?: string | null): string | undefined {
  if (!jidOrId) return undefined;
  const norm = jidOrId.includes("@") ? normalizeJid(jidOrId) : jidOrId.trim();
  const bare = getBareIdFromJid(norm);

  let pnJid: string | undefined;
  if (norm.endsWith("@s.whatsapp.net")) {
    pnJid = norm;
  } else {
    pnJid = contactState.book.lidToJid[norm] || contactState.book.lidToJid[bare];
  }

  if (!pnJid) return undefined;
  const digits = getBareIdFromJid(pnJid).replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) {
    return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  }
  if (digits.length >= 10 && digits.length <= 15) {
    return `+${digits}`;
  }
  return undefined;
}
