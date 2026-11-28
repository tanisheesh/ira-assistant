import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest, hasValidBridgeSecret } from "@/lib/auth";
import { processIncomingMessage } from "@/lib/ira-brain";
import { getOwnerName } from "@/lib/mentions";
import { dispatchWhatsAppMessage } from "@/lib/scheduler";
import { IncomingWhatsAppMessage } from "@/lib/types";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Partial<IncomingWhatsAppMessage> & {
      simulateOnly?: boolean;
      secret?: string;
    };

    const session = getSessionFromRequest(req);
    const bridgeOk = hasValidBridgeSecret(req, body.secret);
    if (!session && !bridgeOk) {
      return NextResponse.json(
        { ok: false, error: "Unauthorized" },
        { status: 401 }
      );
    }

    if (!body.text || !body.chatId) {
      return NextResponse.json(
        { error: "Missing required fields: text, chatId" },
        { status: 400 }
      );
    }

    const incoming: IncomingWhatsAppMessage = {
      messageId: body.messageId || `msg_${Date.now()}`,
      chatId: body.chatId,
      chatName: body.chatName || "WhatsApp Group",
      isGroup: body.isGroup ?? body.chatId.endsWith("@g.us"),
      senderJid: body.senderJid || "owner@s.whatsapp.net",
      senderName: body.senderName || getOwnerName(),
      fromMe: body.fromMe ?? true,
      text: body.text,
      timestamp: body.timestamp || Date.now(),
      mentionedJids: body.mentionedJids || [],
      mentionNames: body.mentionNames || {},
      quotedText: body.quotedText,
      quotedSenderJid: body.quotedSenderJid,
      quotedSenderName: body.quotedSenderName,
      ownerJid: body.ownerJid || "919999988888@s.whatsapp.net",
    };

    const result = await processIncomingMessage(incoming, {
      mode: body.simulateOnly ? "display" : "whatsapp-socket",
    });

    if (!body.simulateOnly && result.triggered && result.replyText) {
      await dispatchWhatsAppMessage({
        chatId: incoming.chatId,
        text: result.replyText,
        mentions: result.mentions,
      });
    }

    return NextResponse.json({
      ok: true,
      ...result,
    });
  } catch (err) {
    console.error("[Webhook API Error]:", err);
    return NextResponse.json(
      { ok: false, error: String(err) },
      { status: 500 }
    );
  }
}
