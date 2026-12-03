import { sendOwnerPushNotification } from "./push";
import { appendAssistantSignature } from "./mentions";
import { buildMorningBriefMessage } from "./skills";
import {
  acquireReminderFireLock,
  appendActivityLog,
  getAssistantSettings,
  getMorningBriefConfig,
  getRawFocusMode,
  setFocusMode,
  takeAllMissedPings,
  updateMorningBriefConfig,
} from "./store";
import { dispatchWhatsAppMessage } from "./whatsapp-dispatch";

/** Self-Chat digests the worker sends on a timer: the morning brief and the Focus Mode expiry digest. */

/**
 * ☀️ Daily Morning Brief Dispatcher (runs every 60s in Worker):
 * At configured time (default 8:30 AM IST), sends 1 crisp brief to Tanish's Self-Chat.
 */
export async function checkAndSendMorningBrief(ownerJid?: string | null): Promise<boolean> {
  if (!ownerJid) return false;
  const settings = await getAssistantSettings();
  if (settings.paused) return false;

  const cfg = await getMorningBriefConfig();
  if (!cfg.enabled) return false;

  const tz = process.env.TIMEZONE || "Asia/Kolkata";
  const now = new Date();
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  const todayStr = `${parts.year}-${parts.month}-${parts.day}`;
  if (cfg.lastSentDate === todayStr) return false;

  const curHour = parseInt(parts.hour, 10);
  const curMin = parseInt(parts.minute, 10);
  const curTotal = curHour * 60 + curMin;
  const targetTotal = cfg.hour * 60 + cfg.minute;

  // Fire within [target, target + 15min] window once per day
  if (curTotal < targetTotal || curTotal > targetTotal + 15) {
    return false;
  }

  // Optimistic lock so we never send twice in one day
  const lockOk = await acquireReminderFireLock(`morning_brief_${todayStr}`, 3600);
  if (!lockOk) return false;

  await updateMorningBriefConfig({ lastSentDate: todayStr });
  const briefBody = await buildMorningBriefMessage();
  const finalMsg = appendAssistantSignature(briefBody);

  const ok = await dispatchWhatsAppMessage({
    chatId: ownerJid,
    text: finalMsg,
    isScheduled: true,
  });

  if (ok) {
    await appendActivityLog({
      type: "command",
      chatId: ownerJid,
      chatName: "Morning Brief",
      input: `Scheduled Daily Morning Brief (${todayStr})`,
      output: finalMsg,
    });
  }
  return ok;
}

/**
 * Auto-Expiry Focus Mode Digest:
 * When Focus Mode's `untilISO` timer expires, automatically turns Focus Mode off
 * and sends a clean digest of collected missed pings straight to Tanish's Self-Chat!
 */
export async function checkAndSendFocusExpiryDigest(ownerJid: string): Promise<boolean> {
  if (!ownerJid) return false;
  const rawFocus = await getRawFocusMode(true);
  if (!rawFocus.active || !rawFocus.untilISO) return false;
  if (new Date(rawFocus.untilISO).getTime() > Date.now()) return false;

  const lockOk = await acquireReminderFireLock(`focus_expiry_${rawFocus.untilISO}`, 300);
  if (!lockOk) return false;

  await setFocusMode({ active: false, untilISO: null });
  const missed = await takeAllMissedPings();

  const body =
    missed.length === 0
      ? "🔓 *Focus Mode ended!* Zero missed urgent pings while you were focused. ✨"
      : `🔓 *Focus Mode ended!* Here are ${missed.length} missed ping(s):\n${missed
          .slice(0, 12)
          .map((p) => `• *${p.senderName}* (${p.chatName}): ${p.text.slice(0, 100)}`)
          .join("\n")}`;

  const finalMsg = appendAssistantSignature(body);
  const ok = await dispatchWhatsAppMessage({
    chatId: ownerJid,
    text: finalMsg,
    isScheduled: true,
  });

  if (ok) {
    await appendActivityLog({
      type: "focus",
      chatId: ownerJid,
      chatName: "Focus Mode Digest",
      input: `Focus timer expired (${missed.length} missed pings)`,
      output: finalMsg,
    });
    void sendOwnerPushNotification({
      title: "Focus Mode ended",
      body:
        missed.length === 0
          ? "Zero missed urgent pings while you were focused."
          : `${missed.length} missed urgent ping(s) delivered to Self-Chat.`,
      tag: "ira-focus-expiry",
      url: "/",
    });
  }
  return ok;
}
