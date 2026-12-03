import crypto from "crypto";
import http from "http";
import { z } from "zod";
import { logger } from "../lib/logger";

const MAX_BODY_BYTES = 64 * 1024;

const workerSendSchema = z.object({
  chatId: z.string().trim().min(1).max(200),
  text: z.string().trim().min(1).max(16_000),
  mentions: z.array(z.string().trim().min(1).max(160)).max(100).optional(),
});

const healSessionSchema = z.object({
  jid: z
    .string()
    .trim()
    .min(3)
    .max(120)
    .regex(/^[0-9a-zA-Z._:-]+@(s\.whatsapp\.net|lid|g\.us)$/, "Invalid WhatsApp JID"),
});

export interface WorkerBridgeDeps {
  getHealthPayload: () => Record<string, unknown>;
  isConnected: () => boolean;
  onSyncContacts: () => Promise<Record<string, unknown>>;
  onHealDossiers: () => Promise<Record<string, unknown>>;
  onRelinkFullSync: () => Promise<Record<string, unknown>>;
  onDisconnectWhatsApp?: () => Promise<Record<string, unknown>>;
  /** Manual Signal repair: evicts sessions (user JID) or sender keys (group JID) for one JID. */
  onHealSession?: (jid: string) => Promise<Record<string, unknown>>;
  onSendMessage: (payload: {
    chatId: string;
    text: string;
    mentions?: string[];
  }) => Promise<boolean>;
}

function isAuthorizedBridge(req: http.IncomingMessage): boolean {
  const expected = process.env.BRIDGE_SECRET?.trim();
  if (!expected) return false;

  const safeEq = (candidate?: string): boolean => {
    if (!candidate) return false;
    const a = Buffer.from(candidate, "utf-8");
    const b = Buffer.from(expected, "utf-8");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };

  const authHeader = typeof req.headers.authorization === "string" ? req.headers.authorization : "";
  const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const bridgeHeader =
    typeof req.headers["x-bridge-secret"] === "string" ? req.headers["x-bridge-secret"].trim() : "";

  return safeEq(bearerToken) || safeEq(bridgeHeader);
}

function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf-8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, body: Record<string, unknown>) {
  // Health and bridge answers are live state: never cache them at a proxy or CDN.
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

export function createWorkerHttpServer(deps: WorkerBridgeDeps): http.Server {
  const allowedOrigin = process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://ira.tanisheesh.in";

  return http.createServer(async (req, res) => {
    const origin = typeof req.headers.origin === "string" ? req.headers.origin : "";
    if (origin && (origin === allowedOrigin || origin.startsWith("http://localhost:"))) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
    }
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, x-bridge-secret");

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;

    // Public read-only liveness endpoint for Render & QStash keep-alive
    if (req.method === "GET" && (pathname === "/health" || pathname === "/")) {
      sendJson(res, 200, deps.getHealthPayload());
      return;
    }

    // Central fail-closed bridge auth gate for ALL mutating worker routes
    if (!isAuthorizedBridge(req)) {
      sendJson(res, 401, { ok: false, error: "Unauthorized" });
      return;
    }

    if (req.method !== "POST") {
      sendJson(res, 405, { ok: false, error: "Method not allowed" });
      return;
    }

    try {
      if (pathname === "/sync-contacts") {
        if (!deps.isConnected()) {
          sendJson(res, 503, { ok: false, error: "WhatsApp not connected" });
          return;
        }
        const result = await deps.onSyncContacts();
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (pathname === "/heal-dossiers") {
        const result = await deps.onHealDossiers();
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (pathname === "/relink-full-sync") {
        const result = await deps.onRelinkFullSync();
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (pathname === "/disconnect-whatsapp") {
        if (!deps.onDisconnectWhatsApp) {
          sendJson(res, 501, { ok: false, error: "Disconnect handler not configured" });
          return;
        }
        const result = await deps.onDisconnectWhatsApp();
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (pathname === "/heal-session") {
        if (!deps.onHealSession) {
          sendJson(res, 501, { ok: false, error: "Heal handler not configured" });
          return;
        }
        const parsed = healSessionSchema.safeParse(await readJsonBody(req));
        if (!parsed.success) {
          sendJson(res, 400, {
            ok: false,
            error: parsed.error.issues[0]?.message || "Invalid heal payload",
          });
          return;
        }
        const result = await deps.onHealSession(parsed.data.jid);
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (pathname === "/send") {
        const raw = await readJsonBody(req);
        const parsed = workerSendSchema.safeParse(raw);
        if (!parsed.success) {
          sendJson(res, 400, {
            ok: false,
            error: parsed.error.issues[0]?.message || "Invalid message payload",
          });
          return;
        }
        if (!deps.isConnected()) {
          sendJson(res, 503, { ok: false, error: "WhatsApp socket not connected" });
          return;
        }
        const ok = await deps.onSendMessage(parsed.data);
        sendJson(res, ok ? 200 : 429, { ok });
        return;
      }

      sendJson(res, 404, { ok: false, error: "Not found" });
    } catch (err) {
      logger.error("WorkerBridge", "Bridge request failed", err);
      sendJson(res, 500, { ok: false, error: "Internal worker error" });
    }
  });
}
