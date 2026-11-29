import { proto, WAMessage } from "@whiskeysockets/baileys";
import { IraProcessResult } from "../lib/types";

/**
 * Decides which WhatsApp message Ira's reply should visually quote:
 * 1. the exact message the owner swipe-quoted (real protobuf content), else
 * 2. the focused-topic anchor resolved from history when it is NOT one of the last two
 *    messages (in a multi-topic chat this tells everyone which topic Ira answered), else
 * 3. the owner's command in groups (legacy behaviour), else nothing.
 */
export function buildReplyAnchorQuote(params: {
  result: IraProcessResult;
  chatId: string;
  isGroup: boolean;
  triggerMessage: WAMessage;
  swipe?: {
    stanzaId?: string;
    quotedMsg?: proto.IMessage | null;
    quotedSenderJid?: string;
    quotedFromOwner: boolean;
  };
}): WAMessage | undefined {
  const { result, chatId, isGroup, swipe } = params;

  if (result.replyToQuotedTarget && swipe?.stanzaId && swipe.quotedMsg) {
    const fromMe = result.quotedFromMe ?? swipe.quotedFromOwner;
    return {
      key: {
        remoteJid: chatId,
        id: swipe.stanzaId,
        fromMe,
        ...(isGroup && swipe.quotedSenderJid ? { participant: swipe.quotedSenderJid } : {}),
      },
      message: swipe.quotedMsg,
    } as WAMessage;
  }

  const anchor = result.anchor;
  if (anchor && !anchor.isRecent && /^[A-Za-z0-9_-]{6,}$/.test(anchor.messageId)) {
    return {
      key: {
        remoteJid: chatId,
        id: anchor.messageId,
        fromMe: anchor.fromMe,
        ...(isGroup && !anchor.fromMe ? { participant: anchor.senderJid } : {}),
      },
      message: { conversation: anchor.text.slice(0, 500) },
    } as WAMessage;
  }

  return result.shouldQuoteOriginal ? params.triggerMessage : undefined;
}
