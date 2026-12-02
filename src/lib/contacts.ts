import { logger } from "./logger";
import { getBareIdFromJid, normalizeJid } from "./mentions";
import { isRedisConfigured, redisCommand } from "./store";
import { updateJsonKey } from "./store/cas";

/**
 * Persistent Unified WhatsApp Contact & LID Book (`ira:contacts:v2`).
 *
 * Solves WhatsApp Multi-Device LID resolution cleanly:
 * - Maps `@lid` <-> `@s.whatsapp.net` <-> bareId bidirectionally
 * - Strictly prefers Phonebook Saved Name (`c.name`, priority 3)
 *   over Verified Business Name (priority 2) over PushName (`c.notify`, priority 1)
 * - Persists to Upstash Redis so worker restarts NEVER lose saved contact names!
 */

const CONTACTS_REDIS_KEY = "ira:contacts:v2";

interface NameEntry {
  name: string;
  priority: number; // 3 = phonebook saved name, 2 = verifiedName, 1 = pushName
}

interface ContactBookSnapshot {
  names: Record<string, NameEntry>;
  lidToJid: Record<string, string>;
  jidToLid: Record<string, string>;
}

let book: ContactBookSnapshot = {
  names: {},
  lidToJid: {},
  jidToLid: {},
};
let loaded = false;
let loadedAt = 0;
let dirty = false;
const CONTACT_BOOK_TTL_MS = 5 * 60_000;

function isUnusableDisplayName(str?: string | null): boolean {
  if (!str) return true;
  const clean = str.trim();
  if (!clean) return true;
  // Reject bare numeric phone/LID IDs
  if (/^\+?\d{7,}$/.test(clean.replace(/[\s\-()]/g, ""))) return true;
  // Reject weird symbol/punctuation/emoji-only pushNames like "?" or "..." or lone emojis!
  if (!/[a-zA-Z]/.test(clean)) return true;
  return false;
}

export async function loadContactBook(force = false): Promise<void> {
  const now = Date.now();
  if (loaded && !force && now - loadedAt < CONTACT_BOOK_TTL_MS) return;
  loaded = true;
  loadedAt = now;
  if (!isRedisConfigured()) return;

  try {
    const raw = await redisCommand<string>(["GET", CONTACTS_REDIS_KEY]);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ContactBookSnapshot>;
      book = {
        names: parsed.names || {},
        lidToJid: parsed.lidToJid || {},
        jidToLid: parsed.jidToLid || {},
      };
    }
  } catch (err) {
    logger.warn("IraContacts", "Failed to load contact book", { err: String(err) });
  }
}

/**
 * Merges two contact book snapshots: higher-priority names win (ties go to `local`, the
 * newest observation), and LID links are unioned so neither process drops the other's data.
 */
export function mergeContactBooks(
  remote: Partial<ContactBookSnapshot>,
  local: ContactBookSnapshot
): ContactBookSnapshot {
  const names: Record<string, NameEntry> = { ...(remote.names || {}) };
  for (const [key, entry] of Object.entries(local.names)) {
    const existing = names[key];
    if (!existing || entry.priority >= existing.priority) names[key] = entry;
  }
  return {
    names,
    lidToJid: { ...(remote.lidToJid || {}), ...local.lidToJid },
    jidToLid: { ...(remote.jidToLid || {}), ...local.jidToLid },
  };
}

export async function flushContactBook(): Promise<boolean> {
  if (!dirty) return false;
  dirty = false;
  if (!isRedisConfigured()) return false;
  try {
    const localSnapshot = book;
    const merged = await updateJsonKey<Partial<ContactBookSnapshot>>(
      CONTACTS_REDIS_KEY,
      {},
      (remote) => mergeContactBooks(remote, localSnapshot)
    );
    // Re-apply local edits made while the flush was in flight (they mutate `localSnapshot`).
    book = mergeContactBooks(merged, localSnapshot);
    return true;
  } catch (err) {
    logger.warn("IraContacts", "Failed to flush contact book", { err: String(err) });
    dirty = true;
    return false;
  }
}

function storeNameKey(key: string, name: string, priority: number) {
  if (!key || !name || isUnusableDisplayName(name)) return;
  const trimmed = name.trim();
  const existing = book.names[key];
  if (!existing || priority >= existing.priority) {
    if (!existing || existing.name !== trimmed || existing.priority !== priority) {
      book.names[key] = { name: trimmed, priority };
      dirty = true;
    }
  }
}

/**
 * Cross-links a WhatsApp LID (`100000000000013@lid`) and Phone JID (`9198...@s.whatsapp.net`)
 */
export function linkLidAndPhone(lid?: string | null, phoneJid?: string | null) {
  if (!lid || !phoneJid) return;
  const normLid = normalizeJid(lid);
  const normPn = normalizeJid(phoneJid);
  if (!normLid.endsWith("@lid") || !normPn.endsWith("@s.whatsapp.net")) return;

  if (book.lidToJid[normLid] !== normPn) {
    book.lidToJid[normLid] = normPn;
    book.lidToJid[getBareIdFromJid(normLid)] = normPn;
    dirty = true;
  }
  if (book.jidToLid[normPn] !== normLid) {
    book.jidToLid[normPn] = normLid;
    book.jidToLid[getBareIdFromJid(normPn)] = normLid;
    dirty = true;
  }

  // Propagate known saved name across the newly linked pair immediately
  const lidName = book.names[normLid] || book.names[getBareIdFromJid(normLid)];
  const pnName = book.names[normPn] || book.names[getBareIdFromJid(normPn)];
  if (pnName && (!lidName || pnName.priority >= lidName.priority)) {
    storeNameKey(normLid, pnName.name, pnName.priority);
    storeNameKey(getBareIdFromJid(normLid), pnName.name, pnName.priority);
  } else if (lidName && (!pnName || lidName.priority >= pnName.priority)) {
    storeNameKey(normPn, lidName.name, lidName.priority);
    storeNameKey(getBareIdFromJid(normPn), lidName.name, lidName.priority);
  }
}

/**
 * Returns all known JID aliases for a chat (the normalized JID itself PLUS any cross-linked
 * `@lid` <-> `@s.whatsapp.net` counterpart) so delete/clear purges leave zero orphan traces!
 */
export function getLinkedChatJids(chatId: string): string[] {
  const norm = normalizeJid(chatId);
  if (!norm) return [];
  const out = new Set<string>([norm]);
  const bare = getBareIdFromJid(norm);

  if (norm.endsWith("@lid")) {
    const pn = book.lidToJid[norm] || book.lidToJid[bare];
    if (pn) out.add(normalizeJid(pn));
  } else if (norm.endsWith("@s.whatsapp.net")) {
    const lid = book.jidToLid[norm] || book.jidToLid[bare];
    if (lid) out.add(normalizeJid(lid));
  }
  return Array.from(out);
}

/**
 * Indexes a Baileys Contact / GroupParticipant / Chat contact record with ALL aliases (`id`, `lid`, `jid`)
 */
export function registerContactRecord(rec: {
  id?: string | null;
  lid?: string | null;
  jid?: string | null;
  phoneNumber?: string | null;
  name?: string | null;
  verifiedName?: string | null;
  notify?: string | null;
}) {
  const candidates = [rec.id, rec.lid, rec.jid, rec.phoneNumber]
    .filter((x): x is string => Boolean(x))
    .map(normalizeJid);

  const lidCandidate = candidates.find((c) => c.endsWith("@lid"));
  const pnCandidate = candidates.find((c) => c.endsWith("@s.whatsapp.net"));
  if (lidCandidate && pnCandidate) {
    linkLidAndPhone(lidCandidate, pnCandidate);
  }

  // Pick best name with strict priority: Phonebook Saved Name > Verified > PushName
  let bestName: string | null = null;
  let bestPriority = 0;
  if (rec.name && !isUnusableDisplayName(rec.name)) {
    bestName = rec.name.trim();
    bestPriority = 3;
  } else if (rec.verifiedName && !isUnusableDisplayName(rec.verifiedName)) {
    bestName = rec.verifiedName.trim();
    bestPriority = 2;
  } else if (rec.notify && !isUnusableDisplayName(rec.notify)) {
    bestName = rec.notify.trim();
    bestPriority = 1;
  }

  if (!bestName) return;

  for (const jid of candidates) {
    storeNameKey(jid, bestName, bestPriority);
    storeNameKey(getBareIdFromJid(jid), bestName, bestPriority);

    // Also propagate via existing lid <-> pn links
    const linkedPn = book.lidToJid[jid] || book.lidToJid[getBareIdFromJid(jid)];
    if (linkedPn) {
      storeNameKey(linkedPn, bestName, bestPriority);
      storeNameKey(getBareIdFromJid(linkedPn), bestName, bestPriority);
    }
    const linkedLid = book.jidToLid[jid] || book.jidToLid[getBareIdFromJid(jid)];
    if (linkedLid) {
      storeNameKey(linkedLid, bestName, bestPriority);
      storeNameKey(getBareIdFromJid(linkedLid), bestName, bestPriority);
    }
  }
}

/** Best known name entry for a JID/LID/bare id, following LID <-> PN links. */
function lookupNameEntry(jidOrId?: string | null): NameEntry | undefined {
  if (!jidOrId) return undefined;
  const norm = jidOrId.includes("@") ? normalizeJid(jidOrId) : jidOrId.trim();
  const bare = getBareIdFromJid(norm);

  const direct = book.names[norm] || book.names[bare];
  if (direct?.name) return direct;

  const linkedPn = book.lidToJid[norm] || book.lidToJid[bare];
  if (linkedPn) {
    const found = book.names[linkedPn] || book.names[getBareIdFromJid(linkedPn)];
    if (found?.name) return found;
  }

  const linkedLid = book.jidToLid[norm] || book.jidToLid[bare];
  if (linkedLid) {
    const found = book.names[linkedLid] || book.names[getBareIdFromJid(linkedLid)];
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
  for (const [k, entry] of Object.entries(book.names)) {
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
    pnJid = book.lidToJid[norm] || book.lidToJid[bare];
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

/**
 * Manually sets a saved display name (from Dashboard Rename) with top priority (3).
 */
export async function setManualContactName(jidOrId: string, displayName: string): Promise<void> {
  await loadContactBook(true);
  registerContactRecord({ id: jidOrId, name: displayName });
  await flushContactBook();
}

export function getContactBookStats(): {
  totalNames: number;
  savedPhonebookNames: number;
  totalLidLinks: number;
} {
  const entries = Object.values(book.names);
  return {
    totalNames: entries.length,
    savedPhonebookNames: entries.filter((e) => e.priority >= 3).length,
    totalLidLinks: Object.keys(book.lidToJid).length,
  };
}
