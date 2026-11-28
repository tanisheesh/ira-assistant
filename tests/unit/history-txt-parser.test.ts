import { describe, expect, it } from "vitest";
import { parseWhatsAppTxtExport } from "@/lib/history-txt-parser";

describe("WhatsApp .txt export parser", () => {
  it("parses Android DD/MM 12-hour, iOS 24-hour, multiline continuation, and skips media omitted", () => {
    const raw = [
      "28/11/2026, 2:15 pm - Tanish: Meeting at 5pm",
      "bring the deck too",
      "28/11/2026, 2:16 pm - Dev: <Media omitted>",
      "[11/28/26, 14:20:00] Dev: Done, PR #266 ready",
    ].join("\n");

    const parsed = parseWhatsAppTxtExport({
      chatId: "import_test@imported",
      chatName: "Test Group",
      rawText: raw,
      isGroup: true,
      ownerName: "Tanish",
    });

    expect(parsed).toHaveLength(2);
    expect(parsed[0].fromMe).toBe(true);
    expect(parsed[0].text).toBe("Meeting at 5pm bring the deck too");
    expect(parsed[0].timestampISO).toBe("2026-11-28T08:45:00.000Z");

    expect(parsed[1].fromMe).toBe(false);
    expect(parsed[1].senderName).toBe("Dev");
    expect(parsed[1].timestampISO).toBe("2026-11-28T08:50:00.000Z");
  });
});
