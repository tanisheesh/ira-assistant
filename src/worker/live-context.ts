import { WAMessage } from "@whiskeysockets/baileys";
import { linkLidAndPhone, resolveFormattedPhone, resolveSavedDisplayName } from "../lib/contacts";
import { getBareIdFromJid, normalizeJid } from "../lib/mentions";
import { groupMetaCache, resolveContactName, resolveGroupInfo } from "./group-sync";
import { resolveGroupSenderJid, resolveKeyAlternates } from "./jid-alt";
import { WorkerSocket } from "./worker-state";

export interface OwnerIds {
  ownerJid?: string;
  ownerLid?: string;
  ownerName: string;
}

export interface LiveMessageContext {
  senderJid: string;
  senderName: string;
  chatName: string;
  mentionNames: Record<string, string>;
  groupParticipantJids: string[];
}

export function isOwnerJid(jid: string | undefined, owner: OwnerIds): boolean {
  if (!jid) return false;
  const norm = normalizeJid(jid);
  return Boolean(
    (owner.ownerJid && norm === owner.ownerJid) || (owner.ownerLid && norm === owner.ownerLid)
  );
}

/** Cross-links LID ↔ PN whenever the v7 message key carries both addressing forms. */
export function linkKeyAlternates(msg: WAMessage) {
  const { chat, participant } = resolveKeyAlternates(msg.key);
  if (chat.lid && chat.pn) linkLidAndPhone(chat.lid, chat.pn);
  if (participant.lid && participant.pn) linkLidAndPhone(participant.lid, participant.pn);
}

/** Resolves sender/chat display names and the mention-name index for a live message. */
export async function resolveLiveMessageContext(args: {
  sock: WorkerSocket;
  msg: WAMessage;
  chatId: string;
  isGroup: boolean;
  fromMe: boolean;
  mentionedJids: string[];
  owner: OwnerIds;
}): Promise<LiveMessageContext> {
  const { sock, msg, chatId, isGroup, fromMe, owner } = args;
  const alternates = resolveKeyAlternates(msg.key);

  const senderJid = fromMe
    ? owner.ownerJid || "me"
    : isGroup
      ? resolveGroupSenderJid(msg.key)
      : chatId;

  const senderName = fromMe
    ? owner.ownerName
    : resolveContactName(senderJid, msg.pushName) ||
      resolveSavedDisplayName(alternates.participant.pn) ||
      resolveSavedDisplayName(alternates.chat.pn) ||
      resolveFormattedPhone(senderJid) ||
      (senderJid !== "unknown" ? getBareIdFromJid(senderJid) : "Member");

  let chatName = isGroup
    ? groupMetaCache.get(chatId)?.name || `Group (${chatId.slice(0, 8)})`
    : resolveSavedDisplayName(chatId) ||
      resolveSavedDisplayName(alternates.chat.pn) ||
      resolveContactName(chatId, fromMe ? undefined : msg.pushName) ||
      resolveFormattedPhone(chatId) ||
      (isOwnerJid(chatId, owner) ? `${owner.ownerName} (Self-Chat)` : getBareIdFromJid(chatId));

  const mentionNames: Record<string, string> = {};
  let groupParticipantJids: string[] = [];

  if (isGroup) {
    const info = groupMetaCache.get(chatId) || (await resolveGroupInfo(sock, chatId));
    chatName = info.name;
    Object.assign(mentionNames, info.participants);
    groupParticipantJids = info.participantJids;
    for (const pJid of groupParticipantJids) {
      const saved = resolveSavedDisplayName(pJid);
      if (saved) {
        mentionNames[pJid] = saved;
        mentionNames[getBareIdFromJid(pJid)] = saved;
      }
    }
  }

  for (const mJid of args.mentionedJids) {
    const norm = normalizeJid(mJid);
    const resolved = resolveContactName(norm);
    if (resolved) {
      mentionNames[norm] = resolved;
      mentionNames[getBareIdFromJid(norm)] = resolved;
    }
  }

  return { senderJid, senderName, chatName, mentionNames, groupParticipantJids };
}
