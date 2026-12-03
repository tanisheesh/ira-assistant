import { logger } from "./logger";

/** Outgoing WhatsApp delivery: the worker's in-process socket when registered, else the worker HTTP bridge. */

type DirectWhatsAppSender = (payload: {
  chatId: string;
  text: string;
  mentions?: string[];
  isScheduled?: boolean;
}) => Promise<boolean>;

let localWhatsAppSender: DirectWhatsAppSender | null = null;

export function registerLocalWhatsAppSender(sender: DirectWhatsAppSender) {
  localWhatsAppSender = sender;
}

export async function dispatchWhatsAppMessage(payload: {
  chatId: string;
  text: string;
  mentions?: string[];
  isScheduled?: boolean;
}): Promise<boolean> {
  if (localWhatsAppSender) {
    return localWhatsAppSender(payload);
  }

  const workerUrl = process.env.WA_WORKER_URL;
  const secret = process.env.BRIDGE_SECRET?.trim();
  const hfToken = process.env.WA_WORKER_HF_TOKEN;

  if (workerUrl) {
    if (!secret) {
      logger.error(
        "IraScheduler",
        "BRIDGE_SECRET is not configured — refusing unsigned dispatch to WA_WORKER_URL"
      );
      return false;
    }
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "x-bridge-secret": secret,
        Authorization: hfToken ? `Bearer ${hfToken}` : `Bearer ${secret}`,
      };
      const res = await fetch(`${workerUrl.replace(/\/$/, "")}/send`, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) return true;
    } catch (err) {
      logger.error("IraScheduler", "Failed to reach WA_WORKER_URL", err);
    }
  }

  return false;
}
