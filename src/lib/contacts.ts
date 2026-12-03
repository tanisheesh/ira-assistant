import { logger } from "./logger";
import { getBareIdFromJid, normalizeJid } from "./jid";
import { isRedisConfigured, redisCommand } from "./store";
import { updateJsonKey } from "./store/cas";
import { ContactBookSnapshot, contactState, NameEntry } from "./contacts-state";

export {
  findContactJidByName,
  isSavedPhonebookContact,
  resolveFormattedPhone,
  resolveSavedDisplayName,
} from "./contacts-lookup";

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
  if (contactState.loaded && !force && now - contactState.loadedAt < CONTACT_BOOK_TTL_MS) return;
  contactState.loaded = true;
  contactState.loadedAt = now;
  if (!isRedisConfigured()) return;

  try {
    const raw = await redisCommand<string>(["GET", CONTACTS_REDIS_KEY]);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ContactBookSnapshot>;
      contactState.book = {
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
  if (!contactState.dirty) return false;
  contactState.dirty = false;
  if (!isRedisConfigured()) return false;
  try {
    const localSnapshot = contactState.book;
    const merged = await updateJsonKey<Partial<ContactBookSnapshot>>(
      CONTACTS_REDIS_KEY,
      {},
      (remote) => mergeContactBooks(remote, localSnapshot)
    );
    // Re-apply local edits made while the flush was in flight (they mutate `localSnapshot`).
    contactState.book = mergeContactBooks(merged, localSnapshot);
    return true;
  } catch (err) {
    logger.warn("IraContacts", "Failed to flush contact book", { err: String(err) });
    contactState.dirty = true;
    return false;
  }
}

function storeNameKey(key: string, name: string, priority: number) {
  if (!key || !name || isUnusableDisplayName(name)) return;
  const trimmed = name.trim();
  const existing = contactState.book.names[key];
  if (!existing || priority >= existing.priority) {
    if (!existing || existing.name !== trimmed || existing.priority !== priority) {
      contactState.book.names[key] = { name: trimmed, priority };
      contactState.dirty = true;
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

  if (contactState.book.lidToJid[normLid] !== normPn) {
    contactState.book.lidToJid[normLid] = normPn;
    contactState.book.lidToJid[getBareIdFromJid(normLid)] = normPn;
    contactState.dirty = true;
  }
  if (contactState.book.jidToLid[normPn] !== normLid) {
    contactState.book.jidToLid[normPn] = normLid;
    contactState.book.jidToLid[getBareIdFromJid(normPn)] = normLid;
    contactState.dirty = true;
  }

  // Propagate known saved name across the newly linked pair immediately
  const lidName =
    contactState.book.names[normLid] || contactState.book.names[getBareIdFromJid(normLid)];
  const pnName =
    contactState.book.names[normPn] || contactState.book.names[getBareIdFromJid(normPn)];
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
    const pn = contactState.book.lidToJid[norm] || contactState.book.lidToJid[bare];
    if (pn) out.add(normalizeJid(pn));
  } else if (norm.endsWith("@s.whatsapp.net")) {
    const lid = contactState.book.jidToLid[norm] || contactState.book.jidToLid[bare];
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
    const linkedPn =
      contactState.book.lidToJid[jid] || contactState.book.lidToJid[getBareIdFromJid(jid)];
    if (linkedPn) {
      storeNameKey(linkedPn, bestName, bestPriority);
      storeNameKey(getBareIdFromJid(linkedPn), bestName, bestPriority);
    }
    const linkedLid =
      contactState.book.jidToLid[jid] || contactState.book.jidToLid[getBareIdFromJid(jid)];
    if (linkedLid) {
      storeNameKey(linkedLid, bestName, bestPriority);
      storeNameKey(getBareIdFromJid(linkedLid), bestName, bestPriority);
    }
  }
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
  const entries = Object.values(contactState.book.names);
  return {
    totalNames: entries.length,
    savedPhonebookNames: entries.filter((e) => e.priority >= 3).length,
    totalLidLinks: Object.keys(contactState.book.lidToJid).length,
  };
}
