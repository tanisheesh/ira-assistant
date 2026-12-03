"use client";

import { useCallback, useEffect, useState } from "react";
import { DashboardState } from "@/lib/dashboard-state";
import { readJsonSafely } from "@/lib/ira-chat-merge";
import { useChatDrawer } from "./use-chat-drawer";
import { useDashboardActions } from "./use-dashboard-actions";
import { useIraChat } from "./use-ira-chat";
import { WEB_CONSOLE_CHAT_ID } from "@/lib/web-console";

export type { DrawerMessage } from "./use-chat-drawer";

export type ToastTone = "success" | "error";

export interface ToastState {
  message: string;
  tone: ToastTone;
  /** Re-runs the action that failed (error toasts only). */
  retry?: () => void;
}

type PatchExtra = { id?: string; payload?: Record<string, unknown> };
export type { IraChatMessage } from "./use-ira-chat";

/** Full snapshot poll (~16 Redis commands) — kept slow to respect the Upstash budget. */
const SNAPSHOT_POLL_MS = 15_000;
/** Lightweight connection-status poll while a QR scan is in progress (~2 commands). */
const QR_STATUS_POLL_MS = 2_000;

export function useDashboard(initial?: {
  initialAuthenticated?: boolean;
  initialEmail?: string | null;
  activeSection?: string;
}) {
  const hasServerAuth = initial?.initialAuthenticated !== undefined;
  const [authChecking, setAuthChecking] = useState(!hasServerAuth);
  const [authenticated, setAuthenticated] = useState(Boolean(initial?.initialAuthenticated));
  const [ownerEmail, setOwnerEmail] = useState<string | null>(initial?.initialEmail ?? null);
  const [data, setData] = useState<DashboardState | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [voiceDraft, setVoiceDraft] = useState("");
  const [voiceDirty, setVoiceDirty] = useState(false);
  const [awaitingQr, setAwaitingQr] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const showToast = useCallback(
    (message: string, tone: ToastTone = "success", retry?: () => void) => {
      setToast({ message, tone, retry });
    },
    []
  );
  const showError = useCallback((message: string) => showToast(message, "error"), [showToast]);
  const dismissToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.tone === "error" ? 8000 : 3200);
    return () => clearTimeout(t);
  }, [toast]);

  const fetchDashboard = useCallback(async () => {
    try {
      const res = await fetch("/api/dashboard", { cache: "no-store" });
      if (res.status === 401) {
        setAuthenticated(false);
        return;
      }
      const json = await readJsonSafely<DashboardState & { ok?: boolean }>(res);
      if (!res.ok || !json?.ok) {
        setFetchError(`Dashboard sync returned HTTP ${res.status}.`);
        return;
      }
      setData(json);
      setFetchError(null);
      if (json.workerStatus?.state === "connected") setAwaitingQr(false);
      if (json.ownerEmail) setOwnerEmail(json.ownerEmail);
      setVoiceDraft((prev) => (voiceDirty ? prev : (json.persona?.voiceDna ?? prev)));
    } catch (err) {
      setFetchError(`Could not sync dashboard state (${String(err).slice(0, 60)}).`);
    }
  }, [voiceDirty]);

  const fetchConnectionStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/dashboard?view=status", { cache: "no-store" });
      const json = await readJsonSafely<{
        ok?: boolean;
        workerStatus?: DashboardState["workerStatus"];
        historySync?: DashboardState["historySync"];
      }>(res);
      if (!res.ok || !json?.ok || !json.workerStatus) return;
      const { workerStatus, historySync } = json;
      if (workerStatus.state === "connected") {
        setAwaitingQr(false);
        void fetchDashboard();
      }
      setData((prev) =>
        prev ? { ...prev, workerStatus, historySync: historySync || prev.historySync } : prev
      );
    } catch (err) {
      setFetchError(`Could not refresh WhatsApp status (${String(err).slice(0, 60)}).`);
    }
  }, [fetchDashboard]);

  useEffect(() => {
    if (hasServerAuth) return;
    const check = async () => {
      try {
        const res = await fetch("/api/auth/me", { cache: "no-store" });
        const json = await readJsonSafely<{ authenticated?: boolean; email?: string }>(res);
        if (json?.authenticated) {
          setAuthenticated(true);
          setOwnerEmail(json.email || null);
        }
      } catch (err) {
        setFetchError(`Unable to verify session status (${String(err).slice(0, 60)}).`);
      } finally {
        setAuthChecking(false);
      }
    };
    void check();
  }, [hasServerAuth]);

  const workerState = data?.workerStatus?.state;
  const isFastQrPolling = awaitingQr || workerState === "connecting" || workerState === "qr_ready";

  useEffect(() => {
    if (!authenticated) return;
    const initialTimer = setTimeout(() => void fetchDashboard(), 0);
    const snapshotTimer = setInterval(() => {
      if (!document.hidden) void fetchDashboard();
    }, SNAPSHOT_POLL_MS);
    const statusTimer = isFastQrPolling
      ? setInterval(() => {
          if (!document.hidden) void fetchConnectionStatus();
        }, QR_STATUS_POLL_MS)
      : null;
    const onVisibilityChange = () => {
      if (!document.hidden) void fetchDashboard();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      clearTimeout(initialTimer);
      clearInterval(snapshotTimer);
      if (statusTimer) clearInterval(statusTimer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [authenticated, fetchConnectionStatus, fetchDashboard, isFastQrPolling]);

  /** Runs one dashboard action; on failure shows an error toast whose Retry re-runs it. */
  const patchDashboard = useCallback(
    async function patch(type: string, extra: PatchExtra = {}): Promise<boolean> {
      const retry = () => void patch(type, extra);
      try {
        const res = await fetch("/api/dashboard", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type, ...extra }),
        });
        if (!res.ok) {
          const body = await readJsonSafely<{ error?: string }>(res);
          showToast(body?.error || `Action failed (HTTP ${res.status}).`, "error", retry);
          return false;
        }
        await fetchDashboard();
        return true;
      } catch (err) {
        showToast(`Network error: ${String(err).slice(0, 60)}`, "error", retry);
        return false;
      }
    },
    [fetchDashboard, showToast]
  );

  const handleLogout = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    setAuthenticated(false);
    setOwnerEmail(null);
    setData(null);
  }, []);

  const iraChat = useIraChat({
    active: authenticated && initial?.activeSection === "ira",
    ownerName: data?.config?.ownerName ?? "You",
    onError: showError,
  });
  const { reset: resetIraChat, reload: reloadIraChat } = iraChat;

  const clearIraChat = useCallback(async () => {
    const ok = await patchDashboard("purge_chat", {
      payload: { chatId: WEB_CONSOLE_CHAT_ID, mode: "delete" },
    });
    if (!ok) return;
    resetIraChat();
    void reloadIraChat();
    showToast("Cleared private chat with Ira");
  }, [patchDashboard, reloadIraChat, resetIraChat, showToast]);

  const drawer = useChatDrawer({ patchDashboard, showToast, onError: showError });
  const actions = useDashboardActions({
    fetchDashboard,
    reloadIraChat,
    showToast,
    setAwaitingQr,
  });

  return {
    authChecking,
    authenticated,
    setAuthenticated,
    ownerEmail,
    setOwnerEmail,
    data,
    fetchError,
    fetchDashboard,
    patchDashboard,
    handleLogout,
    voiceDraft,
    setVoiceDraft,
    voiceDirty,
    setVoiceDirty,
    iraChat,
    clearIraChat,
    awaitingQr,
    toast,
    dismissToast,
    showToast,
    showError,
    ...actions,
    ...drawer,
  };
}

/** Everything `useDashboard` returns; tab panels take it to wire their actions. */
export type DashboardController = ReturnType<typeof useDashboard>;
