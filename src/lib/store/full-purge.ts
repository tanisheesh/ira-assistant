import { ActivityLog, MemoryNote } from "../types";
import { KEEP, updateJsonKey } from "./cas";
import { purgeChatFromStore } from "./chat-purge";
import { STORE_KEYS } from "./redis-core";
import { purgeSentMessagesForChats } from "./sent-messages";
import { deleteMissedPingsByChatIds } from "./settings-store";

/**
 * Zero-Trace Chat Purge (Clear Chat OR Delete Chat) across all aliases:
 * chat history, live feed, chat meta (via tombstoned purge), activity logs, missed pings,
 * and memories (auto-memories on clear; every chat/person memory on delete).
 */
export async function purgeFullChatTrace(
  rawChatIds: string[],
  mode: "clear" | "delete"
): Promise<{
  historyCleared: number;
  feedRemoved: number;
  logsRemoved: number;
  memoriesRemoved: number;
  pingsRemoved: number;
  metaAffected: number;
}> {
  const chatIds = Array.from(new Set(rawChatIds.filter(Boolean)));
  if (chatIds.length === 0) {
    return {
      historyCleared: 0,
      feedRemoved: 0,
      logsRemoved: 0,
      memoriesRemoved: 0,
      pingsRemoved: 0,
      metaAffected: 0,
    };
  }

  const targetSet = new Set(chatIds);
  const storeRes = await purgeChatFromStore(chatIds, mode);
  const pingsRemoved = await deleteMissedPingsByChatIds(chatIds);
  await purgeSentMessagesForChats(chatIds);

  let logsRemoved = 0;
  await updateJsonKey<ActivityLog[]>(STORE_KEYS.logs, [], (logs) => {
    const next = logs.filter((l) => !targetSet.has(l.chatId));
    logsRemoved = logs.length - next.length;
    return logsRemoved > 0 ? next : KEEP;
  });

  let memoriesRemoved = 0;
  await updateJsonKey<MemoryNote[]>(STORE_KEYS.memories, [], (memories) => {
    const next = memories.filter((m) => {
      const matchesChat = Boolean(m.chatId && targetSet.has(m.chatId));
      const matchesPerson = Boolean(m.personJid && targetSet.has(m.personJid));
      if (mode === "delete") return !matchesChat && !matchesPerson;
      return !(matchesChat && m.source === "auto");
    });
    memoriesRemoved = memories.length - next.length;
    return memoriesRemoved > 0 ? next : KEEP;
  });

  return { ...storeRes, logsRemoved, memoriesRemoved, pingsRemoved };
}
