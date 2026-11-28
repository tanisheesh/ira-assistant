import { HistoricalMessageRecord } from "./history-sync";
import { getOwnerName } from "./mentions";

const WA_TXT_LINE_RX =
  /^(?:\[)?(\d{1,2}\/\d{1,2}\/\d{2,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[aApP][mM])?)(?:\]\s*|\s*-\s*)([^:]+):\s*(.+)$/;

const IGNORED_EXPORT_BODY_RX =
  /<media omitted>|this message was deleted|messages and calls are end-to-end encrypted/i;

/**
 * Pure parser for Android & iOS WhatsApp `.txt` chat exports.
 * Handles DD/MM/YY (India default) vs MM/DD/YY (US), 12h/24h times, and multiline messages.
 */
export function parseWhatsAppTxtExport(params: {
  chatId: string;
  chatName: string;
  rawText: string;
  isGroup: boolean;
  ownerName?: string;
}): HistoricalMessageRecord[] {
  const ownerName = params.ownerName || getOwnerName();
  const ownerLower = ownerName.toLowerCase();
  const lines = params.rawText.split(/\r?\n/);
  const parsed: HistoricalMessageRecord[] = [];
  let idx = 0;

  for (const rawLine of lines) {
    const line = rawLine.replace(/^\u200e/, "").trim();
    if (!line) continue;

    const match = line.match(WA_TXT_LINE_RX);
    if (!match) {
      if (parsed.length > 0 && parsed[parsed.length - 1].text.length < 400) {
        parsed[parsed.length - 1].text += ` ${line}`;
      }
      continue;
    }

    const [, dateStr, timeStr, rawSender, body] = match;
    if (IGNORED_EXPORT_BODY_RX.test(body)) continue;

    const senderName = rawSender.trim();
    const fromMe =
      senderName.toLowerCase().includes(ownerLower) || senderName.toLowerCase() === "you";

    let timestampISO = new Date().toISOString();
    const dateParts = dateStr.split("/").map((n) => parseInt(n, 10));
    if (dateParts.length === 3) {
      const yr = dateParts[2] < 100 ? 2000 + dateParts[2] : dateParts[2];
      const isUSFormat = dateParts[1] > 12 && dateParts[0] <= 12;
      const month = isUSFormat ? dateParts[0] : dateParts[1];
      const day = isUSFormat ? dateParts[1] : dateParts[0];

      let hh = 12;
      let mm = 0;
      const tm = timeStr.match(/(\d{1,2}):(\d{2})(?::\d{2})?\s*([aApP][mM])?/);
      if (tm) {
        hh = parseInt(tm[1], 10);
        mm = parseInt(tm[2], 10);
        const mer = tm[3]?.toLowerCase();
        if (mer === "pm" && hh < 12) hh += 12;
        if (mer === "am" && hh === 12) hh = 0;
      }

      const parsedDate = new Date(
        `${yr}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+05:30`
      );
      if (!Number.isNaN(parsedDate.getTime())) {
        timestampISO = parsedDate.toISOString();
      }
    }

    parsed.push({
      messageId: `txt_${Date.now()}_${idx++}`,
      chatId: params.chatId,
      chatName: params.chatName,
      isGroup: params.isGroup,
      senderName: fromMe ? ownerName : senderName,
      senderJid: fromMe
        ? "owner@imported"
        : `${senderName.toLowerCase().replace(/\s+/g, "_")}@imported`,
      fromMe,
      text: body.trim(),
      timestampISO,
    });
  }

  return parsed;
}
