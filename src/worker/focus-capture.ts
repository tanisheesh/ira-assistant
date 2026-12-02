import { resolveSavedDisplayName } from "../lib/contacts";
import { appendAssistantSignature } from "../lib/mentions";
import { sendOwnerPushNotification } from "../lib/push";
import { addMissedPing, getFocusMode } from "../lib/store";
import { isOwnerJid, OwnerIds } from "./live-context";
import { SafeSendPayload } from "./send-dispatcher";
import { ws } from "./worker-state";

const AUTO_REPLY_COOLDOWN_MS = 12 * 3600_000;

/**
 * Focus Mode: collects urgent DMs and group mentions of the owner as missed pings, pushes a
 * notification, and (only for saved phonebook contacts, 12h cooldown) sends one away reply.
 */
export async function captureFocusPing(args: {
  chatId: string;
  chatName: string;
  isGroup: boolean;
  senderName: string;
  text: string;
  mentionedJids: string[];
  timestampIso: string;
  owner: OwnerIds;
  send: (payload: SafeSendPayload) => Promise<boolean>;
}) {
  const focus = await getFocusMode();
  if (!focus.active) return;
  const { chatId, chatName, isGroup, senderName, owner } = args;
  const mentionsOwner = args.mentionedJids.some((mj) => isOwnerJid(mj, owner));
  if (isGroup && !mentionsOwner) return;

  await addMissedPing({
    chatId,
    chatName,
    senderName,
    text: args.text,
    timestamp: args.timestampIso,
    isMention: mentionsOwner,
  });
  void sendOwnerPushNotification({
    title: `Focus Ping: ${senderName}`,
    body: `${isGroup ? `[${chatName}] ` : ""}${args.text.slice(0, 140)}`,
    tag: `ira-focus-${chatId}`,
    url: "/",
  });

  // Anti-Ban: only auto-reply to saved phonebook contacts (never unknown numbers).
  if (isGroup || !focus.autoReplyInDms || !resolveSavedDisplayName(chatId)) return;
  const lastAuto = ws.focusAutoRepliedChats.get(chatId) || 0;
  if (Date.now() - lastAuto <= AUTO_REPLY_COOLDOWN_MS) return;
  ws.focusAutoRepliedChats.set(chatId, Date.now());
  const untilStr = focus.untilISO
    ? ` till ${new Date(focus.untilISO).toLocaleTimeString("en-IN", {
        timeZone: process.env.TIMEZONE || "Asia/Kolkata",
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
      })}`
    : "";
  const awayText = appendAssistantSignature(
    `Hey ${senderName}! ${owner.ownerName} is currently ${focus.reason || "busy"}${untilStr}. I've noted your message and will flag it as soon as he's free! ✨`
  );
  void args.send({ chatId, text: awayText });
}
