import { randomUUID } from "crypto";
import { after, NextRequest, NextResponse } from "next/server";
import {
  badRequestResponse,
  parseJsonBody,
  rateLimitedResponse,
  readBodyText,
  unauthorizedResponse,
} from "@/lib/api/route-guards";
import { getSessionFromRequest, hasValidBridgeSecret } from "@/lib/auth";
import { processIncomingMessage } from "@/lib/ira-brain";
import { logger } from "@/lib/logger";
import { getOwnerName } from "@/lib/mentions";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { dispatchWhatsAppMessage } from "@/lib/scheduler";
import { IncomingWhatsAppMessage } from "@/lib/types";
import { webhookMessageSchema } from "@/lib/validators";

/**
 * Serverless functions freeze after responding; `after()` keeps background memory
 * extraction alive until it completes. Outside a request scope (scripts/tests) the task
 * simply runs detached.
 */
function deferUntilAfterResponse(task: () => Promise<unknown>) {
  const run = async () => {
    try {
      await task();
    } catch (err) {
      logger.warn("WebhookAPI", "Deferred brain task failed", { err: String(err) });
    }
  };
  try {
    after(run);
  } catch (scopeErr) {
    logger.info("WebhookAPI", "after() unavailable; running task detached", {
      reason: String(scopeErr).slice(0, 80),
    });
    void run();
  }
}

export async function POST(req: NextRequest) {
  try {
    // Authenticate before reading or parsing the body (bridge secret only via headers).
    const session = await getSessionFromRequest(req);
    if (!session && !hasValidBridgeSecret(req)) return unauthorizedResponse();

    const rl = await checkRateLimit({
      bucket: "webhook_post",
      identifier: session?.email || getClientIp(req),
      limit: 30,
      windowSeconds: 60,
    });
    if (!rl.allowed) return rateLimitedResponse(rl);

    const rawBody = await readBodyText(req);
    if (rawBody === null) return badRequestResponse("Request body too large");
    const parsed = webhookMessageSchema.safeParse(parseJsonBody(rawBody));
    if (!parsed.success) {
      return badRequestResponse(
        parsed.error.issues[0]?.message || "Missing or invalid required fields: text, chatId"
      );
    }

    const body = parsed.data;
    const incoming: IncomingWhatsAppMessage = {
      messageId: body.messageId || `web_${randomUUID()}`,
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
      defer: deferUntilAfterResponse,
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
    logger.error("WebhookAPI", "Incoming webhook processing failed", err);
    return NextResponse.json(
      { ok: false, error: "Failed to process incoming message" },
      { status: 500 }
    );
  }
}
