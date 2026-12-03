import { analyzeAndUpdateVoiceDna, isGoodStyleSample } from "./persona";
import { digestChatHistoryToDossier } from "./history-digest";
import { parseWhatsAppTxtExport } from "./history-txt-parser";
import { getOwnerName } from "./mentions";
import {
  appendActivityLog,
  appendStyleSample,
  flushDirtyChatHistories,
  mergeHistoricalChatMessages,
} from "./store";
import { ChatHistoryEntry } from "./types";

/**
 * Parses standard WhatsApp exported `.txt` chat files (Android & iOS formats!)
 * so Tanish can also upload years-old chat exports directly from the Dashboard!
 */
export async function importWhatsAppTxtExport(params: {
  chatName: string;
  rawText: string;
  isGroup?: boolean;
}): Promise<{
  messagesParsed: number;
  memoriesSaved: number;
  styleSamplesAdded: number;
}> {
  const ownerName = getOwnerName();
  const cleanChatName =
    params.chatName
      .replace(/^WhatsApp Chat with\s+/i, "")
      .replace(/\.txt$/i, "")
      .trim() || "Imported Chat";
  const chatId = `import_${cleanChatName.toLowerCase().replace(/[^a-z0-9]+/g, "_")}@imported`;

  const parsed = parseWhatsAppTxtExport({
    chatId,
    chatName: cleanChatName,
    rawText: params.rawText,
    isGroup: params.isGroup ?? true,
    ownerName,
  });

  if (parsed.length === 0) {
    return { messagesParsed: 0, memoriesSaved: 0, styleSamplesAdded: 0 };
  }

  // Keep latest 600 messages for deep digestion (fast & comprehensive)
  const bounded = parsed.slice(-600);
  let styleSamplesAdded = 0;
  const ownerMsgs = bounded.filter((m) => m.fromMe && isGoodStyleSample(m.text));
  const step = Math.max(1, Math.floor(ownerMsgs.length / 20));
  for (let i = 0; i < ownerMsgs.length && styleSamplesAdded < 20; i += step) {
    await appendStyleSample({
      text: ownerMsgs[i].text,
      capturedAt: ownerMsgs[i].timestampISO,
      chatType: bounded[0].isGroup ? "group" : "dm",
    });
    styleSamplesAdded++;
  }

  const entries: ChatHistoryEntry[] = bounded.map((r) => ({
    senderName: r.senderName,
    senderJid: r.senderJid,
    text: r.text,
    timestamp: r.timestampISO,
    fromMe: r.fromMe,
  }));

  await mergeHistoricalChatMessages(chatId, entries);
  await flushDirtyChatHistories([chatId]);

  const digest = await digestChatHistoryToDossier({
    chatId,
    chatName: cleanChatName,
    isGroup: params.isGroup ?? true,
    messages: entries,
  });

  if (styleSamplesAdded >= 3) {
    await analyzeAndUpdateVoiceDna(true);
  }

  await appendActivityLog({
    type: "memory",
    chatId,
    chatName: cleanChatName,
    input: `Imported WhatsApp chat export (${parsed.length} msgs)`,
    output: `Indexed ${bounded.length} historical messages from "${cleanChatName}", updated deep dossier, extracted ${digest.memoriesSaved} long-term memories & ${styleSamplesAdded} style samples.`,
  });

  return {
    messagesParsed: parsed.length,
    memoriesSaved: digest.memoriesSaved,
    styleSamplesAdded,
  };
}
