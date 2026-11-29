"use client";

import { useCallback, useEffect, useState } from "react";
import { DashboardState } from "@/components/features/dashboard-types";

export interface IraChatMessage {
  id: string;
  senderName: string;
  text: string;
  timestamp: string;
  fromMe: boolean;
  isAssistantReply?: boolean;
  latencyMs?: number;
}

export interface DrawerMessage {
  senderName: string;
  text: string;
  timestamp: string;
  fromMe: boolean;
}

export function useDashboard(initial?: {
  initialAuthenticated?: boolean;
  initialEmail?: string | null;
}) {
  const hasServerAuth = initial?.initialAuthenticated !== undefined;
  const [authChecking, setAuthChecking] = useState(!hasServerAuth);
  const [authenticated, setAuthenticated] = useState(Boolean(initial?.initialAuthenticated));
  const [ownerEmail, setOwnerEmail] = useState<string | null>(initial?.initialEmail ?? null);
  const [data, setData] = useState<DashboardState | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const [voiceDraft, setVoiceDraft] = useState("");
  const [voiceDirty, setVoiceDirty] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [iraMessages, setIraMessages] = useState<IraChatMessage[]>([]);
  const [iraChatLoading, setIraChatLoading] = useState(false);
  const [firingId, setFiringId] = useState<string | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [txtUploading, setTxtUploading] = useState(false);
  const [contactsSyncing, setContactsSyncing] = useState(false);
  const [contactsNotice, setContactsNotice] = useState<string | null>(null);
  const [compacting, setCompacting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [awaitingQr, setAwaitingQr] = useState(false);

  const [drawerChatId, setDrawerChatId] = useState<string | null>(null);
  const [drawerMessages, setDrawerMessages] = useState<DrawerMessage[]>([]);
  const [drawerDossierDraft, setDrawerDossierDraft] = useState("");
  const [drawerRelationshipDraft, setDrawerRelationshipDraft] = useState("");
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const t = setTimeout(() => setToastMessage(null), 3200);
    return () => clearTimeout(t);
  }, [toastMessage]);

  const fetchDashboard = useCallback(async () => {
    try {
      const res = await fetch("/api/dashboard", { cache: "no-store" });
      if (res.status === 401) {
        setAuthenticated(false);
        return;
      }
      if (!res.ok) {
        setFetchError(`Dashboard sync returned HTTP ${res.status}.`);
        return;
      }
      const json = (await res.json()) as DashboardState & { ok?: boolean };
      if (json.ok) {
        setData(json);
        setFetchError(null);
        if (json.workerStatus?.state === "connected") {
          setAwaitingQr(false);
        }
        if (json.ownerEmail) setOwnerEmail(json.ownerEmail);
        setVoiceDraft((prev) => {
          if (voiceDirty) return prev;
          return json.persona?.voiceDna ?? prev;
        });
      }
    } catch {
      setFetchError("Could not sync dashboard state. Check your connection.");
    }
  }, [voiceDirty]);

  useEffect(() => {
    if (hasServerAuth) return;
    const check = async () => {
      try {
        const res = await fetch("/api/auth/me", { cache: "no-store" });
        const json = (await res.json()) as {
          authenticated?: boolean;
          email?: string;
        };
        if (json.authenticated) {
          setAuthenticated(true);
          setOwnerEmail(json.email || null);
        }
      } catch {
        setFetchError("Unable to verify session status.");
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
    const initialTimer = setTimeout(() => {
      void fetchDashboard();
    }, 0);

    // Fast 2s polling while generating/scanning WhatsApp QR; cost-optimized 15s polling otherwise!
    const pollMs = isFastQrPolling ? 2_000 : 15_000;
    const interval = setInterval(() => {
      if (typeof document === "undefined" || !document.hidden) {
        void fetchDashboard();
      }
    }, pollMs);

    const onVisibilityChange = () => {
      if (!document.hidden) {
        void fetchDashboard();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [authenticated, fetchDashboard, isFastQrPolling]);

  const patchDashboard = useCallback(
    async (type: string, extra: { id?: string; payload?: Record<string, unknown> } = {}) => {
      try {
        const res = await fetch("/api/dashboard", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type, ...extra }),
        });
        if (!res.ok) {
          setFetchError("Action failed. Please retry.");
          return;
        }
        await fetchDashboard();
      } catch {
        setFetchError("Network error while updating dashboard.");
      }
    },
    [fetchDashboard]
  );

  const handleLogout = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    setAuthenticated(false);
    setOwnerEmail(null);
    setData(null);
  }, []);

  const fetchIraChatHistory = useCallback(async (showSpinner = false) => {
    if (showSpinner) setIraChatLoading(true);
    try {
      const res = await fetch("/api/dashboard?chatHistory=web_console%40local", {
        cache: "no-store",
      });
      if (!res.ok) return;
      const json = (await res.json()) as {
        messages?: Array<{
          messageId?: string;
          senderName: string;
          text: string;
          timestamp: string;
          fromMe: boolean;
          isAssistantReply?: boolean;
        }>;
      };
      const loaded = (json.messages || []).map((m, idx) => ({
        id: m.messageId || `hist_${idx}_${m.timestamp}`,
        senderName: m.senderName,
        text: m.text,
        timestamp: m.timestamp,
        fromMe: m.fromMe,
        isAssistantReply:
          Boolean(m.isAssistantReply) ||
          /\(ira\)$/i.test(m.senderName.trim()) ||
          m.text.includes("> Message from"),
      }));
      setIraMessages(loaded);
    } catch {
      // ignore transient network errors
    } finally {
      setIraChatLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch("/api/dashboard?chatHistory=web_console%40local", {
          cache: "no-store",
        });
        if (!res.ok || cancelled) return;
        const json = (await res.json()) as {
          messages?: Array<{
            messageId?: string;
            senderName: string;
            text: string;
            timestamp: string;
            fromMe: boolean;
            isAssistantReply?: boolean;
          }>;
        };
        if (cancelled) return;
        setIraMessages(
          (json.messages || []).map((m, idx) => ({
            id: m.messageId || `hist_${idx}_${m.timestamp}`,
            senderName: m.senderName,
            text: m.text,
            timestamp: m.timestamp,
            fromMe: m.fromMe,
            isAssistantReply:
              Boolean(m.isAssistantReply) ||
              /\(ira\)$/i.test(m.senderName.trim()) ||
              m.text.includes("> Message from"),
          }))
        );
      } catch {
        // ignore transient network errors
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [authenticated]);

  const handleAskIra = useCallback(
    async (prompt: string) => {
      const cleaned = prompt.trim();
      if (!cleaned || thinking) return;
      const ownerName = data?.config?.ownerName || "Tanish";
      const optimisticId = `local_${Date.now()}`;
      setIraMessages((prev) => [
        ...prev,
        {
          id: optimisticId,
          senderName: ownerName,
          text: cleaned,
          timestamp: new Date().toISOString(),
          fromMe: true,
          isAssistantReply: false,
        },
      ]);
      setThinking(true);
      try {
        const res = await fetch("/api/webhook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chatId: "web_console@local",
            chatName: "Private Command",
            isGroup: false,
            senderName: ownerName,
            fromMe: true,
            text: /^ira\b/i.test(cleaned) ? cleaned : `Ira ${cleaned}`,
            simulateOnly: true,
          }),
        });
        const json = (await res.json()) as {
          replyText?: string;
          latencyMs?: number;
        };
        if (json.replyText) {
          setIraMessages((prev) => [
            ...prev,
            {
              id: `ira_${Date.now()}`,
              senderName: `${ownerName} (Ira)`,
              text: json.replyText || "",
              timestamp: new Date().toISOString(),
              fromMe: true,
              isAssistantReply: true,
              latencyMs: json.latencyMs,
            },
          ]);
        }
        await fetchDashboard();
      } finally {
        setThinking(false);
      }
    },
    [data?.config?.ownerName, fetchDashboard, thinking]
  );

  const clearIraChat = useCallback(async () => {
    await patchDashboard("purge_chat", {
      payload: { chatId: "web_console@local", mode: "delete" },
    });
    setIraMessages([]);
    showToast("Cleared private chat with Ira");
  }, [patchDashboard, showToast]);

  const handleFireReminder = useCallback(
    async (reminderId: string) => {
      setFiringId(reminderId);
      try {
        await fetch("/api/remind", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reminderId }),
        });
        await fetchDashboard();
      } finally {
        setFiringId(null);
      }
    },
    [fetchDashboard]
  );

  const executeFullHistorySync = useCallback(async () => {
    setSyncBusy(true);
    setAwaitingQr(true);
    setSyncNotice(null);
    try {
      const res = await fetch("/api/dashboard", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "start_full_history_sync" }),
      });
      const json = (await res.json()) as { message?: string };
      const notice = json.message || "Generating fresh WhatsApp QR code...";
      setSyncNotice(notice);
      showToast(notice);
      await fetchDashboard();
    } catch {
      setAwaitingQr(false);
      setSyncNotice("Could not reach worker. Try again.");
      showToast("Could not reach worker");
    } finally {
      setSyncBusy(false);
    }
  }, [fetchDashboard, showToast]);

  const executeDisconnectWhatsApp = useCallback(async () => {
    setSyncBusy(true);
    setAwaitingQr(false);
    try {
      const res = await fetch("/api/dashboard", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "disconnect_whatsapp" }),
      });
      const json = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      showToast(
        json.ok
          ? json.message || "WhatsApp disconnected"
          : json.error || "Could not disconnect WhatsApp"
      );
      await fetchDashboard();
    } catch {
      showToast("Could not reach WhatsApp worker");
    } finally {
      setSyncBusy(false);
    }
  }, [fetchDashboard, showToast]);

  const handleManualRefresh = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await Promise.all([fetchDashboard(), fetchIraChatHistory()]);
      showToast("Synced with Ira");
    } finally {
      setRefreshing(false);
    }
  }, [fetchDashboard, fetchIraChatHistory, refreshing, showToast]);

  const handleUploadTxtExport = useCallback(
    async (file: File) => {
      setTxtUploading(true);
      setSyncNotice(null);
      try {
        const rawText = await file.text();
        const chatName = file.name
          .replace(/^WhatsApp Chat with /i, "")
          .replace(/\.txt$/i, "")
          .trim();
        const res = await fetch("/api/dashboard", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: "import_chat_txt",
            payload: { chatName, rawText, isGroup: true },
          }),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          messagesImported?: number;
          memoriesExtracted?: number;
          error?: string;
        };
        setSyncNotice(
          json.ok
            ? `Imported ${json.messagesImported} messages from "${chatName}" and extracted ${json.memoriesExtracted} memories.`
            : json.error || "Import failed."
        );
        await fetchDashboard();
      } finally {
        setTxtUploading(false);
      }
    },
    [fetchDashboard]
  );

  const handleSyncContacts = useCallback(async () => {
    if (contactsSyncing) return;
    setContactsSyncing(true);
    setContactsNotice(null);
    try {
      const res = await fetch("/api/dashboard", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "sync_contacts" }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        savedPhonebookNames?: number;
        chatsHealed?: number;
        error?: string;
      };
      const notice = json.ok
        ? `Synced ${json.savedPhonebookNames} saved contacts · healed ${json.chatsHealed} chats.`
        : json.error || "Contact sync failed.";
      setContactsNotice(notice);
      showToast(notice);
      await fetchDashboard();
    } finally {
      setContactsSyncing(false);
    }
  }, [contactsSyncing, fetchDashboard, showToast]);

  const handleCompactMemories = useCallback(async () => {
    if (compacting) return;
    setCompacting(true);
    try {
      const res = await fetch("/api/dashboard", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "compact_memories" }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        removed?: number;
        before?: number;
        after?: number;
      };
      if (json.ok) {
        setSyncNotice(
          `Compacted memories: removed ${json.removed} duplicates (${json.before} → ${json.after}).`
        );
      }
      await fetchDashboard();
    } finally {
      setCompacting(false);
    }
  }, [compacting, fetchDashboard]);

  const openChatDrawer = useCallback(
    async (chatId: string, existingDossier?: string, existingRelationship?: string) => {
      setDrawerChatId(chatId);
      setDrawerDossierDraft(existingDossier || "");
      setDrawerRelationshipDraft(existingRelationship || "");
      setDrawerLoading(true);
      setDrawerMessages([]);
      try {
        const res = await fetch(`/api/dashboard?chatHistory=${encodeURIComponent(chatId)}`, {
          cache: "no-store",
        });
        const json = (await res.json()) as {
          ok?: boolean;
          messages?: DrawerMessage[];
          meta?: { historySummary?: string; relationshipHint?: string };
        };
        if (json.ok) {
          setDrawerMessages(json.messages || []);
          if (json.meta?.historySummary !== undefined) {
            setDrawerDossierDraft(json.meta.historySummary);
          }
          if (json.meta?.relationshipHint !== undefined) {
            setDrawerRelationshipDraft(json.meta.relationshipHint);
          }
        }
      } finally {
        setDrawerLoading(false);
      }
    },
    []
  );

  const saveDrawerDossier = useCallback(async () => {
    if (!drawerChatId) return;
    await patchDashboard("update_dossier", {
      payload: {
        chatId: drawerChatId,
        historySummary: drawerDossierDraft,
        relationshipHint: drawerRelationshipDraft,
      },
    });
    showToast("Chat context & dossier saved");
  }, [drawerChatId, drawerDossierDraft, drawerRelationshipDraft, patchDashboard, showToast]);

  const handleExportBackup = useCallback(async () => {
    try {
      const res = await fetch("/api/dashboard?export=backup", { cache: "no-store" });
      if (!res.ok) {
        setFetchError("Could not export backup.");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `ira-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast("Backup exported");
    } catch {
      setFetchError("Backup export failed.");
    }
  }, [showToast]);

  return {
    authChecking,
    authenticated,
    setAuthenticated,
    ownerEmail,
    setOwnerEmail,
    data,
    fetchError,
    fetchDashboard,
    refreshing,
    handleManualRefresh,
    patchDashboard,
    handleLogout,
    voiceDraft,
    setVoiceDraft,
    voiceDirty,
    setVoiceDirty,
    thinking,
    iraMessages,
    iraChatLoading,
    fetchIraChatHistory,
    handleAskIra,
    clearIraChat,
    firingId,
    handleFireReminder,
    syncBusy,
    awaitingQr,
    syncNotice,
    executeFullHistorySync,
    executeDisconnectWhatsApp,
    txtUploading,
    handleUploadTxtExport,
    contactsSyncing,
    contactsNotice,
    handleSyncContacts,
    compacting,
    handleCompactMemories,
    drawerChatId,
    setDrawerChatId,
    drawerMessages,
    drawerDossierDraft,
    setDrawerDossierDraft,
    drawerRelationshipDraft,
    setDrawerRelationshipDraft,
    drawerLoading,
    openChatDrawer,
    saveDrawerDossier,
    toastMessage,
    setToastMessage,
    showToast,
    handleExportBackup,
  };
}
