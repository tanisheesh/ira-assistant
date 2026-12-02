import makeWASocket, { GroupMetadata } from "@whiskeysockets/baileys";
import { sleep } from "../lib/anti-ban";
import {
  flushContactBook,
  getContactBookStats,
  registerContactRecord,
  resolveFormattedPhone,
  resolveSavedDisplayName,
} from "../lib/contacts";
import { logger as appLogger } from "../lib/logger";
import { getBareIdFromJid, humanizeTextMentions, normalizeJid } from "../lib/mentions";
import {
  flushDirtyChatHistories,
  getAllChatMeta,
  healStoredChatsAndFeed,
  isRedisConfigured,
  redisCommand,
  upsertChatMeta,
} from "../lib/store";

const GROUP_META_TTL_MS = 6 * 3600_000;
const GROUP_HYDRATION_INTERVAL_MS = 24 * 3600_000;
const GROUP_HYDRATION_REDIS_KEY = "ira:worker:groups:hydratedAt";

let lastContactUpsertAt = 0;

export function markContactUpsertReceived() {
  lastContactUpsertAt = Date.now();
}

export const groupMetaCache = new Map<
  string,
  {
    name: string;
    participants: Record<string, string>;
    participantJids: string[];
    fetchedAt: number;
  }
>();

/** Full Baileys group metadata for `cachedGroupMetadata` (saves a groupMetadata IQ per group send). */
const rawGroupMetadata = new Map<string, { meta: GroupMetadata; fetchedAt: number }>();

export async function getCachedGroupMetadata(jid: string): Promise<GroupMetadata | undefined> {
  const hit = rawGroupMetadata.get(jid);
  if (!hit || Date.now() - hit.fetchedAt > GROUP_META_TTL_MS) return undefined;
  return hit.meta;
}

/** Drops cached metadata when WhatsApp reports group/participant changes. */
export function invalidateGroupMetadata(jid: string) {
  rawGroupMetadata.delete(jid);
}

/** Registers every participant as a contact and builds the mention-name index for a group. */
function indexGroupParticipants(meta: GroupMetadata): {
  participants: Record<string, string>;
  participantJids: string[];
} {
  rawGroupMetadata.set(meta.id, { meta, fetchedAt: Date.now() });
  const participants: Record<string, string> = {};
  const participantJids: string[] = [];
  for (const p of meta.participants || []) {
    registerContactRecord({
      id: p.id,
      lid: p.lid,
      phoneNumber: p.phoneNumber,
      name: p.name,
      notify: p.notify,
      verifiedName: p.verifiedName,
    });
    const norm = normalizeJid(p.id);
    participantJids.push(norm);
    const known =
      resolveSavedDisplayName(norm) ||
      resolveSavedDisplayName(p.lid) ||
      resolveSavedDisplayName(p.phoneNumber);
    if (known) {
      participants[norm] = known;
      participants[getBareIdFromJid(norm)] = known;
    }
  }
  return { participants, participantJids };
}

export function resolveContactName(
  jid?: string | null,
  pushName?: string | null
): string | undefined {
  if (jid && pushName && pushName.trim()) {
    registerContactRecord({ id: jid, notify: pushName.trim() });
  }
  if (jid) {
    const saved = resolveSavedDisplayName(jid);
    if (saved) return saved;
  }
  return pushName?.trim() && /[a-zA-Z]/.test(pushName) ? pushName.trim() : undefined;
}

/**
 * Pulls a fresh snapshot of Tanish's WhatsApp phonebook (`critical_unblock_low`)
 * with event-settle debounce + heals legacy numeric LIDs across chats, dossiers, and live feed.
 */
export async function syncPhonebookFromWhatsApp(sock: ReturnType<typeof makeWASocket>): Promise<{
  savedPhonebookNames: number;
  chatsHealed: number;
  dossiersHealed: number;
  feedHealed: number;
}> {
  try {
    appLogger.info("PhonebookSync", "Resyncing saved contacts snapshot");
    await sock.authState.keys.set({
      "app-state-sync-version": { critical_unblock_low: null },
    });
    await sock.resyncAppState(["critical_unblock_low"], true);

    const waitStart = Date.now();
    await sleep(1800);
    while (Date.now() - lastContactUpsertAt < 1800 && Date.now() - waitStart < 12_000) {
      await sleep(500);
    }

    await flushContactBook();
    const healed = await healStoredChatsAndFeed(
      (cid) => resolveSavedDisplayName(cid) || resolveFormattedPhone(cid),
      (summary, pNames) => humanizeTextMentions(summary, pNames || {})
    );
    const stats = getContactBookStats();
    appLogger.info("PhonebookSync", "Completed", {
      savedNames: stats.savedPhonebookNames,
      ...healed,
    });
    return { savedPhonebookNames: stats.savedPhonebookNames, ...healed };
  } catch (err) {
    appLogger.warn("PhonebookSync", "Sync failed", { err: String(err) });
    return {
      savedPhonebookNames: getContactBookStats().savedPhonebookNames,
      chatsHealed: 0,
      dossiersHealed: 0,
      feedHealed: 0,
    };
  }
}

/**
 * 24-hour cached group hydration (Anti-Ban: avoids firing heavy groupFetchAllParticipating IQ on every reconnect).
 */
export async function hydrateAllParticipatingGroups(sock: ReturnType<typeof makeWASocket>) {
  try {
    const existingMeta = await getAllChatMeta(false);
    const cachedGroups = Object.values(existingMeta).filter((m) => m.isGroup);
    if (cachedGroups.length > 0 && isRedisConfigured()) {
      const lastHydratedRaw = await redisCommand<string>(["GET", GROUP_HYDRATION_REDIS_KEY]);
      const lastHydratedMs = lastHydratedRaw ? Number(lastHydratedRaw) : 0;
      if (lastHydratedMs > 0 && Date.now() - lastHydratedMs < GROUP_HYDRATION_INTERVAL_MS) {
        for (const g of cachedGroups) {
          groupMetaCache.set(g.chatId, {
            name: g.name,
            participants: g.participantNames || {},
            participantJids: g.participantJids || [],
            fetchedAt: lastHydratedMs,
          });
        }
        appLogger.info("IraWorker", "Loaded cached groups from Redis (0 IQ calls)", {
          count: cachedGroups.length,
        });
        return;
      }
    }

    const groups = await sock.groupFetchAllParticipating();
    let count = 0;
    for (const [jid, meta] of Object.entries(groups)) {
      if (!jid || !meta?.subject) continue;
      const { participants, participantJids } = indexGroupParticipants(meta);
      groupMetaCache.set(jid, {
        name: meta.subject,
        participants,
        participantJids,
        fetchedAt: Date.now(),
      });
      if (existingMeta[jid]) {
        await upsertChatMeta(
          jid,
          { name: meta.subject, isGroup: true, participantNames: participants, participantJids },
          false
        );
      }
      count++;
    }
    await flushDirtyChatHistories();
    await flushContactBook();
    if (isRedisConfigured()) {
      await redisCommand(["SET", GROUP_HYDRATION_REDIS_KEY, String(Date.now()), "EX", 48 * 3600]);
    }
    appLogger.info("IraWorker", "Hydrated WhatsApp groups into live context registry", { count });
  } catch (err) {
    appLogger.warn("IraWorker", "Group hydration skipped", { err: String(err) });
  }
}

export async function resolveGroupInfo(
  sock: ReturnType<typeof makeWASocket>,
  chatId: string
): Promise<{
  name: string;
  participants: Record<string, string>;
  participantJids: string[];
}> {
  const cached = groupMetaCache.get(chatId);
  if (cached && Date.now() - cached.fetchedAt < GROUP_META_TTL_MS) {
    return {
      name: cached.name,
      participants: cached.participants,
      participantJids: cached.participantJids,
    };
  }

  try {
    const meta = await sock.groupMetadata(chatId);
    const { participants, participantJids } = indexGroupParticipants(meta);
    const entry = {
      name: meta.subject || `Group (${chatId.slice(0, 8)})`,
      participants,
      participantJids,
      fetchedAt: Date.now(),
    };
    groupMetaCache.set(chatId, entry);
    await upsertChatMeta(
      chatId,
      { name: entry.name, isGroup: true, participantNames: participants, participantJids },
      false
    );
    return { name: entry.name, participants, participantJids };
  } catch (err) {
    appLogger.warn("IraWorker", "Group metadata fetch failed; using cached info", {
      err: String(err).slice(0, 120),
    });
    return {
      name: cached?.name || `Group (${chatId.slice(0, 8)})`,
      participants: cached?.participants || {},
      participantJids: cached?.participantJids || [],
    };
  }
}
