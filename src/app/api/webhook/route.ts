import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest, hasValidBridgeSecret } from "@/lib/auth";
import { processIncomingMessage } from "@/lib/ira-brain";
import { getOwnerName } from "@/lib/mentions";
import { dispatchWhatsAppMessage } from "@/lib/scheduler";
import { IncomingWhatsAppMessage } from "@/lib/types";
import { webhookMessageSchema } from "@/lib/validators";

export async function POST(req: NextRequest) {
  try {
    const rawBody: unknown = await req.json().catch(() => null);
    const rawSecret =
      typeof rawBody === "object" &&
      rawBody !== null &&
      "secret" in rawBody &&
      typeof (rawBody as { secret?: unknown }).secret === "string"
        ? (rawBody as { secret: string }).secret
        : undefined;

    const session = getSessionFromRequest(req);
    const bridgeOk = hasValidBridgeSecret(req, rawSecret);
    if (!session && !bridgeOk) {
      return NextResponse.json(
        { ok: false, error: "Unauthorized" },
        { status: 401 }
      );
    }

    const parsed = webhookMessageSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error:
            parsed.error.issues[0]?.message ||
            "Missing or invalid required fields: text, chatId",
        },
        { status: 400 }
      );
    }

    const body = parsed.data;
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
