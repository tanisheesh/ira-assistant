import { jidNormalizedUser } from "@whiskeysockets/baileys";
import { z } from "zod";
import { logger as appLogger } from "../lib/logger";
import { appendAssistantSignature } from "../lib/mentions";
import { sendOwnerPushNotification } from "../lib/push";
import { isRedisConfigured, redisCommand } from "../lib/store";
import { DeafAction, decideDeafAction, DeafLadderState, emptyDeafLadderState } from "./deaf-ladder";
import { defaultReceiveHealthConfig, DeafReason, evaluateReceiveHealth } from "./receive-monitor";
import { SafeSendPayload } from "./send-dispatcher";
import { ws } from "./worker-state";

const LADDER_KEY = "ira:worker:deaf:v1";
const ALERT_SEND_TIMEOUT_MS = 20_000;

const ladderSchema = z.object({
  stage: z.enum(["ok", "recreated"]),
  stageAt: z.number(),
  exits: z.array(z.number()).max(50),
  lastAlertAt: z.number(),
  lastReason: z.enum(["decrypt_failures", "pending_sync_stuck", "silence"]).nullable(),
});

const REASON_TEXT: Record<DeafReason, string> = {
  decrypt_failures: "incoming messages decrypt nahi ho rahe the",
  pending_sync_stuck: "WhatsApp ne offline messages deliver hi nahi kiye",
  silence: "kaafi der se ek bhi message receive nahi hua",
};

let ladder: DeafLadderState | null = null;

async function loadLadder(): Promise<DeafLadderState> {
  if (ladder) return ladder;
  ladder = emptyDeafLadderState();
  if (!isRedisConfigured()) return ladder;
  const raw = await redisCommand<string>(["GET", LADDER_KEY]);
  if (!raw) return ladder;
  try {
    const parsed = ladderSchema.safeParse(JSON.parse(raw));
    if (parsed.success) ladder = parsed.data;
    else appLogger.warn("DeafGuard", "Ignoring invalid stored ladder state");
  } catch (err) {
    appLogger.warn("DeafGuard", "Stored ladder state is not JSON", { err: String(err) });
  }
  return ladder;
}

async function saveLadder(next: DeafLadderState) {
  ladder = next;
  if (!isRedisConfigured()) return;
  const ok = await redisCommand(["SET", LADDER_KEY, JSON.stringify(next), "EX", 7 * 24 * 3600]);
  if (ok === null) appLogger.warn("DeafGuard", "Could not persist deaf ladder state");
}

async function alertOwner(
  text: string,
  send: (payload: SafeSendPayload) => Promise<boolean>
): Promise<void> {
  void sendOwnerPushNotification({
    title: "Ira WhatsApp receive problem",
    body: text.replace(/[*_`]/g, "").slice(0, 160),
    tag: "ira-deaf-socket",
    url: "/",
  });
  const ownerId = ws.activeSocket?.user?.id;
  if (!ownerId) return;
  const sending = send({
    chatId: jidNormalizedUser(ownerId),
    text: appendAssistantSignature(text),
    bypassPauseCheck: true,
  });
  const timeout = new Promise<boolean>((resolve) =>
    setTimeout(() => resolve(false), ALERT_SEND_TIMEOUT_MS)
  );
  const delivered = await Promise.race([sending, timeout]);
  if (!delivered) appLogger.warn("DeafGuard", "Self-Chat alert was not delivered");
}

export interface DeafGuardDeps {
  send: (payload: SafeSendPayload) => Promise<boolean>;
  restartProcess: (reason: string) => Promise<void>;
}

/**
 * One watchdog tick (every 60s): judge receive health on the open connection and walk the
 * recreate → alert + process restart → alert-only ladder.
 */
export async function runDeafGuardTick(deps: DeafGuardDeps): Promise<DeafAction> {
  if (
    !ws.hasWorkerLock ||
    !ws.connectionOpen ||
    ws.isShuttingDown ||
    ws.isRelinkingFullSync ||
    ws.pendingPostPairingHistorySync
  ) {
    return "none";
  }
  const now = Date.now();
  const health = evaluateReceiveHealth(ws.receive, now, defaultReceiveHealthConfig());
  ws.deafReason = health.healthy ? null : (health.reason ?? null);

  const current = await loadLadder();
  const { action, next } = decideDeafAction(current, health, now, ws.receive.lastDecodedAt);
  if (action !== "none" || next.exits.length !== current.exits.length) await saveLadder(next);

  const reason = health.reason ? REASON_TEXT[health.reason] : "";
  if (action === "reset") {
    ws.needsRelink = false;
    appLogger.info("DeafGuard", "Receiving recovered; ladder reset");
  } else if (action === "recreate") {
    appLogger.warn("DeafGuard", "Socket looks deaf; recreating connection", {
      reason: health.reason,
    });
    ws.activeSocket?.end(new Error(`Deaf socket recreate (${health.reason})`));
  } else if (action === "restart") {
    appLogger.error("DeafGuard", "Socket still deaf after recreate; restarting process", {
      reason: health.reason,
      exitsInWindow: next.exits.length,
    });
    await alertOwner(
      `*WhatsApp receive issue:* ${reason}. Maine worker ko restart kar diya hai. 2 minute baad \`ira status\` bhej ke check kar lena.`,
      deps.send
    );
    await deps.restartProcess(`deaf:${health.reason}`);
  } else if (action === "alert_only") {
    ws.needsRelink = true;
    appLogger.error("DeafGuard", "Restart limit reached; owner must relink", {
      reason: health.reason,
    });
    await alertOwner(
      `*WhatsApp receive issue:* ${reason}, aur 3 restarts ke baad bhi theek nahi hua. Dashboard → Settings → *Link / New QR* se ek baar relink kar do.`,
      deps.send
    );
  }
  return action;
}
