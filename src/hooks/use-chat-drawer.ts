"use client";

import { useCallback, useRef, useState } from "react";
import { readJsonSafely } from "@/lib/ira-chat-merge";

export interface DrawerMessage {
  senderName: string;
  text: string;
  timestamp: string;
  fromMe: boolean;
}

/** Chat drawer (thread preview + dossier editor) with a stale-response guard. */
export function useChatDrawer(params: {
  patchDashboard: (
    type: string,
    extra?: { id?: string; payload?: Record<string, unknown> }
  ) => Promise<boolean>;
  showToast: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const { patchDashboard, showToast, onError } = params;
  const [drawerChatId, setDrawerChatId] = useState<string | null>(null);
  const [drawerMessages, setDrawerMessages] = useState<DrawerMessage[]>([]);
  const [drawerDossierDraft, setDrawerDossierDraft] = useState("");
  const [drawerRelationshipDraft, setDrawerRelationshipDraft] = useState("");
  const [drawerLoading, setDrawerLoading] = useState(false);
  const seqRef = useRef(0);

  const openChatDrawer = useCallback(
    async (chatId: string, existingDossier?: string, existingRelationship?: string) => {
      const seq = ++seqRef.current;
      setDrawerChatId(chatId);
      setDrawerDossierDraft(existingDossier || "");
      setDrawerRelationshipDraft(existingRelationship || "");
      setDrawerLoading(true);
      setDrawerMessages([]);
      try {
        const res = await fetch(`/api/dashboard?chatHistory=${encodeURIComponent(chatId)}`, {
          cache: "no-store",
        });
        const json = await readJsonSafely<{
          ok?: boolean;
          messages?: DrawerMessage[];
          meta?: { historySummary?: string; relationshipHint?: string };
        }>(res);
        if (seq !== seqRef.current) return;
        if (!json?.ok) {
          onError("Could not load this chat thread.");
          return;
        }
        setDrawerMessages(json.messages || []);
        if (json.meta?.historySummary !== undefined)
          setDrawerDossierDraft(json.meta.historySummary);
        if (json.meta?.relationshipHint !== undefined) {
          setDrawerRelationshipDraft(json.meta.relationshipHint);
        }
      } catch (err) {
        if (seq === seqRef.current)
          onError(`Network error loading chat (${String(err).slice(0, 60)}).`);
      } finally {
        if (seq === seqRef.current) setDrawerLoading(false);
      }
    },
    [onError]
  );

  const saveDrawerDossier = useCallback(async () => {
    if (!drawerChatId) return;
    const ok = await patchDashboard("update_dossier", {
      payload: {
        chatId: drawerChatId,
        historySummary: drawerDossierDraft,
        relationshipHint: drawerRelationshipDraft,
      },
    });
    if (ok) showToast("Chat context & dossier saved");
  }, [drawerChatId, drawerDossierDraft, drawerRelationshipDraft, patchDashboard, showToast]);

  return {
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
  };
}
