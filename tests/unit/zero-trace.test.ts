import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getLinkedChatJids, linkLidAndPhone } from "@/lib/contacts";
import {
  addMissedPing,
  appendActivityLog,
  appendChatHistory,
  deleteMessagesFromChatStore,
  flushDirtyChatHistories,
  getAllChatMeta,
  getChatHistory,
  listActivityLogs,
  listAllMemories,
  listLiveFeed,
  listMissedPings,
  pruneEmptyPhantomChats,
  purgeFullChatTrace,
  recordContinuousChatRead,
  rekeyChatHistoryEntry,
  upsertChatMeta,
  upsertMemoryNote,
} from "@/lib/store";

describe("Zero-Trace WhatsApp delete, clear, and phantom-chat pruning", () => {
  const prevRedis = process.env.UPSTASH_REDIS_REST_URL;

  beforeEach(() => {
    delete process.env.UPSTASH_REDIS_REST_URL;
  });

  afterEach(() => {
    if (prevRedis === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = prevRedis;
  });

  it("cross-links LID and phone JIDs cleanly for alias-aware purges", () => {
    linkLidAndPhone("100000000000002@lid", "919876543210@s.whatsapp.net");
    const fromLid = getLinkedChatJids("100000000000002@lid");
    const fromPn = getLinkedChatJids("919876543210@s.whatsapp.net");
    expect(fromLid).toContain("100000000000002@lid");
    expect(fromLid).toContain("919876543210@s.whatsapp.net");
    expect(fromPn).toContain("100000000000002@lid");
  });

  it("surgically removes a single deleted/revoked message from history, live feed, and preview", async () => {
    const chatId = "100000000000002@lid";
    const t1 = new Date(Date.now() - 5000).toISOString();
    const t2 = new Date().toISOString();

    await recordContinuousChatRead({
      messageId: "msg_keep_1",
      chatId,
      chatName: "Younger Brother",
      isGroup: false,
      senderName: "Younger Brother",
      fromMe: false,
      text: "Iced coffee tonight",
      timestampISO: t1,
    });
    await appendChatHistory(chatId, {
      messageId: "msg_keep_1",
      senderName: "Younger Brother",
      senderJid: chatId,
      text: "Iced coffee tonight",
      timestamp: t1,
      fromMe: false,
    });

    await recordContinuousChatRead({
      messageId: "msg_del_2",
      chatId,
      chatName: "Younger Brother",
      isGroup: false,
      senderName: "Tanish",
      fromMe: true,
      text: "ira remind him he said something",
      timestampISO: t2,
    });
    await appendChatHistory(chatId, {
      messageId: "msg_del_2",
      senderName: "Tanish",
      senderJid: "owner",
      text: "ira remind him he said something",
      timestamp: t2,
      fromMe: true,
    });
    await flushDirtyChatHistories();

    const res = await deleteMessagesFromChatStore({
      chatIds: [chatId],
      messageIds: ["msg_del_2"],
    });
    expect(res.historyRemoved).toBe(1);
    expect(res.feedRemoved).toBe(1);

    const history = await getChatHistory(chatId, 20);
    expect(history.map((m) => m.messageId)).toEqual(["msg_keep_1"]);

    const feed = await listLiveFeed();
    expect(feed.some((f) => f.id === "msg_del_2")).toBe(false);

    const meta = (await getAllChatMeta(true))[chatId];
    expect(meta?.lastMessagePreview).toBe("Iced coffee tonight");

    // Re-keying Ira's stored reply to Baileys sent.key.id makes Ira's replies deletable too!
    await appendChatHistory(chatId, {
      messageId: "msg_del_2:reply",
      senderName: "Tanish (Ira)",
      senderJid: "owner",
      text: "Chhote cold coffee kahan hai",
      timestamp: new Date().toISOString(),
      fromMe: true,
      isAssistantReply: true,
    });
    await rekeyChatHistoryEntry(chatId, "msg_del_2:reply", "wa_ira_sent_99");
    expect((await getChatHistory(chatId, 20)).some((m) => m.messageId === "wa_ira_sent_99")).toBe(
      true
    );
    const delIra = await deleteMessagesFromChatStore({
      chatIds: [chatId],
      messageIds: ["wa_ira_sent_99"],
    });
    expect(delIra.historyRemoved).toBe(1);
  });

  it("wipes all traces on Clear Chat and removes chat card completely on Delete Chat", async () => {
    const chatId = "999111222333@lid";
    const now = new Date().toISOString();

    await recordContinuousChatRead({
      messageId: "msg_secret_1",
      chatId,
      chatName: "Private Friend",
      isGroup: false,
      senderName: "Private Friend",
      fromMe: false,
      text: "Secret message",
      timestampISO: now,
    });
    await appendChatHistory(chatId, {
      messageId: "msg_secret_1",
      senderName: "Private Friend",
      senderJid: chatId,
      text: "Secret message",
      timestamp: now,
      fromMe: false,
    });
    await upsertChatMeta(chatId, { historySummary: "Old summary dossier" }, true);
    await flushDirtyChatHistories();

    await appendActivityLog({
      type: "command",
      chatId,
      chatName: "Private Friend",
      input: "ira hi",
      output: "hello",
    });
    await addMissedPing({
      chatId,
      chatName: "Private Friend",
      senderName: "Private Friend",
      text: "Ping",
      timestamp: now,
      isMention: false,
    });
    await upsertMemoryNote({
      id: "mem_auto_priv",
      category: "chat_specific",
      key: "secret_note",
      content: "Auto learned secret",
      tags: [],
      chatId,
      source: "auto",
      createdAt: now,
      updatedAt: now,
    });

    // Clear Chat resets dossier & wipes messages/feed/logs/auto-memories while keeping card stub
    await purgeFullChatTrace([chatId], "clear");
    expect(await getChatHistory(chatId, 10)).toHaveLength(0);
    expect((await listLiveFeed()).some((f) => f.chatId === chatId)).toBe(false);
    expect((await listActivityLogs()).some((l) => l.chatId === chatId)).toBe(false);
    expect((await listMissedPings()).some((p) => p.chatId === chatId)).toBe(false);
    expect((await listAllMemories()).some((m) => m.id === "mem_auto_priv")).toBe(false);
    const clearedMeta = (await getAllChatMeta(true))[chatId];
    expect(clearedMeta?.historySummary).toBeUndefined();
    expect(clearedMeta?.messageCount).toBe(0);

    // Delete Chat removes the chat card from chatsMeta completely!
    await purgeFullChatTrace([chatId], "delete");
    expect((await getAllChatMeta(true))[chatId]).toBeUndefined();
  });

  it("prunes empty 0-message phantom chats while keeping real active chats", async () => {
    await upsertChatMeta("phantom_empty_1@lid", { name: "Random Spam", isGroup: false }, true);
    await upsertChatMeta(
      "active_chat_1@lid",
      {
        name: "Real Friend",
        isGroup: false,
        messageCount: 12,
        lastMessageAt: new Date().toISOString(),
      },
      true
    );

    const pruned = await pruneEmptyPhantomChats();
    expect(pruned).toBeGreaterThanOrEqual(1);
    const all = await getAllChatMeta(true);
    expect(all["phantom_empty_1@lid"]).toBeUndefined();
    expect(all["active_chat_1@lid"]).toBeDefined();
  });
});
