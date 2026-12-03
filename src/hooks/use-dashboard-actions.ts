"use client";

import { useCallback, useState } from "react";
import { readJsonSafely } from "@/lib/ira-chat-merge";
import type { ToastTone } from "./use-dashboard";

async function patchJson<T>(type: string, payload?: Record<string, unknown>): Promise<T | null> {
  const res = await fetch("/api/dashboard", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload ? { type, payload } : { type }),
  });
  return readJsonSafely<T>(res);
}

/** Long-running dashboard actions (worker bridge calls, imports, backups) with busy states. */
export function useDashboardActions(params: {
  fetchDashboard: () => Promise<void>;
  reloadIraChat: () => Promise<void>;
  showToast: (msg: string, tone?: ToastTone) => void;
  setAwaitingQr: (value: boolean) => void;
}) {
  const { fetchDashboard, reloadIraChat, showToast, setAwaitingQr } = params;
  const [firingId, setFiringId] = useState<string | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [txtUploading, setTxtUploading] = useState(false);
  const [contactsSyncing, setContactsSyncing] = useState(false);
  const [contactsNotice, setContactsNotice] = useState<string | null>(null);
  const [compacting, setCompacting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const reportError = useCallback(
    (label: string, err: unknown) => showToast(`${label} (${String(err).slice(0, 60)})`, "error"),
    [showToast]
  );

  const handleFireReminder = useCallback(
    async (reminderId: string) => {
      setFiringId(reminderId);
      try {
        const res = await fetch("/api/remind", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reminderId }),
        });
        if (res.ok) showToast("Reminder sent");
        else showToast(`Could not fire reminder (HTTP ${res.status})`, "error");
        await fetchDashboard();
      } catch (err) {
        reportError("Could not fire reminder", err);
      } finally {
        setFiringId(null);
      }
    },
    [fetchDashboard, reportError, showToast]
  );

  const executeFullHistorySync = useCallback(async () => {
    setSyncBusy(true);
    setAwaitingQr(true);
    setSyncNotice(null);
    try {
      const json = await patchJson<{ ok?: boolean; message?: string; error?: string }>(
        "start_full_history_sync"
      );
      if (!json?.ok) {
        setAwaitingQr(false);
        showToast(json?.error || "Could not start WhatsApp pairing.", "error");
        return;
      }
      const notice = json.message || "Generating fresh WhatsApp QR code...";
      setSyncNotice(notice);
      showToast(notice);
      await fetchDashboard();
    } catch (err) {
      setAwaitingQr(false);
      setSyncNotice("Could not reach worker. Try again.");
      reportError("Could not reach worker", err);
    } finally {
      setSyncBusy(false);
    }
  }, [fetchDashboard, reportError, setAwaitingQr, showToast]);

  const executeDisconnectWhatsApp = useCallback(async () => {
    setSyncBusy(true);
    setAwaitingQr(false);
    try {
      const json = await patchJson<{ ok?: boolean; message?: string; error?: string }>(
        "disconnect_whatsapp"
      );
      if (json?.ok) showToast(json.message || "WhatsApp disconnected");
      else showToast(json?.error || "Could not disconnect WhatsApp", "error");
      await fetchDashboard();
    } catch (err) {
      reportError("Could not reach WhatsApp worker", err);
    } finally {
      setSyncBusy(false);
    }
  }, [fetchDashboard, reportError, setAwaitingQr, showToast]);

  const handleManualRefresh = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await Promise.all([fetchDashboard(), reloadIraChat()]);
      showToast("Synced with Ira");
    } finally {
      setRefreshing(false);
    }
  }, [fetchDashboard, refreshing, reloadIraChat, showToast]);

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
        const json = await patchJson<{
          ok?: boolean;
          messagesParsed?: number;
          memoriesSaved?: number;
          error?: string;
        }>("import_chat_txt", { chatName, rawText, isGroup: true });
        if (json?.ok) {
          setSyncNotice(
            `Imported ${json.messagesParsed ?? 0} messages from "${chatName}" and extracted ${json.memoriesSaved ?? 0} memories.`
          );
        } else {
          showToast(json?.error || "Import failed.", "error");
        }
        await fetchDashboard();
      } catch (err) {
        reportError("Chat import failed", err);
      } finally {
        setTxtUploading(false);
      }
    },
    [fetchDashboard, reportError, showToast]
  );

  const handleSyncContacts = useCallback(async () => {
    if (contactsSyncing) return;
    setContactsSyncing(true);
    setContactsNotice(null);
    try {
      const json = await patchJson<{
        ok?: boolean;
        savedPhonebookNames?: number;
        chatsHealed?: number;
        error?: string;
      }>("sync_contacts");
      if (json?.ok) {
        const notice = `Synced ${json.savedPhonebookNames ?? 0} saved contacts · healed ${json.chatsHealed ?? 0} chats.`;
        setContactsNotice(notice);
        showToast(notice);
      } else {
        showToast(json?.error || "Contact sync failed.", "error");
      }
      await fetchDashboard();
    } catch (err) {
      reportError("Contact sync failed", err);
    } finally {
      setContactsSyncing(false);
    }
  }, [contactsSyncing, fetchDashboard, reportError, showToast]);

  const handleCompactMemories = useCallback(async () => {
    if (compacting) return;
    setCompacting(true);
    try {
      const json = await patchJson<{
        ok?: boolean;
        removed?: number;
        before?: number;
        after?: number;
      }>("compact_memories");
      if (json?.ok) {
        setSyncNotice(
          `Compacted memories: removed ${json.removed} duplicates (${json.before} → ${json.after}).`
        );
      } else {
        showToast("Memory compaction failed.", "error");
      }
      await fetchDashboard();
    } catch (err) {
      reportError("Memory compaction failed", err);
    } finally {
      setCompacting(false);
    }
  }, [compacting, fetchDashboard, reportError, showToast]);

  const handleExportBackup = useCallback(async () => {
    try {
      const res = await fetch("/api/dashboard?export=backup", { cache: "no-store" });
      if (!res.ok) {
        showToast(`Could not export backup (HTTP ${res.status})`, "error");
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
    } catch (err) {
      reportError("Backup export failed", err);
    }
  }, [reportError, showToast]);

  return {
    firingId,
    handleFireReminder,
    syncBusy,
    syncNotice,
    executeFullHistorySync,
    executeDisconnectWhatsApp,
    refreshing,
    handleManualRefresh,
    txtUploading,
    handleUploadTxtExport,
    contactsSyncing,
    contactsNotice,
    handleSyncContacts,
    compacting,
    handleCompactMemories,
    handleExportBackup,
  };
}
