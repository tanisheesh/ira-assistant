import pino from "pino";
import { getLinkedChatJids } from "../lib/contacts";
import { logger as appLogger, sanitizeLogValue } from "../lib/logger";
import { purgeFullChatTrace } from "../lib/store";
import { isIgnoredChatJid } from "./message-extractor";
import { ws } from "./worker-state";

/**
 * Baileys logger. Runs at `warn` by default (override with BAILEYS_LOG_LEVEL) so decrypt
 * failures, retry receipts and offline-sync problems are visible in the worker logs — they
 * used to be completely silent.
 *
 * It also intercepts WhatsApp's `clearChatAction` app-state mutations (Baileys parses them
 * in `processSyncAction` at debug level without emitting an event), so "Clear Chat" on
 * WhatsApp wipes Ira's trace in real time.
 */
export function createBaileysLogger(): pino.Logger {
  const base = pino({ level: process.env.BAILEYS_LOG_LEVEL || "warn" });

  const handleUnprocessable = (obj: unknown, msg?: string) => {
    if (msg !== "unprocessable update" || !obj || typeof obj !== "object") return;
    if (ws.connectedAtMs <= 0 || Date.now() - ws.connectedAtMs <= 10_000) return;
    const rec = obj as {
      id?: string;
      syncAction?: { index?: string[]; syncAction?: { value?: { clearChatAction?: unknown } } };
    };
    const isClearChat =
      Boolean(rec.syncAction?.syncAction?.value?.clearChatAction) ||
      rec.syncAction?.index?.[0] === "clearChat";
    const targetChatId = rec.id || rec.syncAction?.index?.[1];
    if (!isClearChat || !targetChatId || isIgnoredChatJid(targetChatId)) return;

    const aliases = getLinkedChatJids(targetChatId);
    purgeFullChatTrace(aliases.length > 0 ? aliases : [targetChatId], "clear")
      .then((res) =>
        appLogger.info("ZeroTraceSync", "Cleared chat trace from WhatsApp Clear Chat", {
          chatId: sanitizeLogValue(targetChatId, 50),
          ...res,
        })
      )
      .catch((err: unknown) =>
        appLogger.warn("ZeroTraceSync", "Clear Chat purge failed", { err: String(err) })
      );
  };

  const wrap = (inner: pino.Logger): pino.Logger =>
    new Proxy(inner, {
      get(target, prop, receiver) {
        if (prop === "child") {
          return (bindings: pino.Bindings) => wrap(target.child(bindings));
        }
        if (prop === "debug") {
          return (obj: unknown, msg?: string, ...rest: unknown[]) => {
            handleUnprocessable(obj, msg);
            (target.debug as (...args: unknown[]) => void).call(target, obj, msg, ...rest);
          };
        }
        const val = Reflect.get(target, prop, receiver);
        return typeof val === "function" ? val.bind(target) : val;
      },
    });

  return wrap(base);
}
