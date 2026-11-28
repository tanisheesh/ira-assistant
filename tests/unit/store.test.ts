import { describe, expect, it } from "vitest";
import { getChatMeta, isSafeRecordKey, upsertChatMeta } from "@/lib/store";

describe("store prototype-pollution guards and chat meta", () => {
  it("blocks forbidden prototype keys", async () => {
    expect(isSafeRecordKey("__proto__")).toBe(false);
    expect(isSafeRecordKey("constructor")).toBe(false);
    expect(isSafeRecordKey("prototype")).toBe(false);
    expect(isSafeRecordKey("")).toBe(false);
    expect(isSafeRecordKey("120363001@g.us")).toBe(true);

    expect(await getChatMeta("__proto__")).toBeNull();
    await expect(upsertChatMeta("__proto__", { name: "bad" })).rejects.toThrow(/Invalid chatId/);
  });

  it("persists and retrieves valid chat metadata cleanly", async () => {
    const cid = `unit_chat_${Date.now()}@g.us`;
    await upsertChatMeta(cid, { name: "Unit Test Group", isGroup: true, tone: "casual" });
    const loaded = await getChatMeta(cid);
    expect(loaded?.name).toBe("Unit Test Group");
    expect(loaded?.tone).toBe("casual");
  });
});
