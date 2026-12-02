import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  getSentMessage,
  rememberSentMessage,
  resetSentMessageStoreForTest,
} from "@/worker/sent-message-store";
import { installFakeUpstash } from "../helpers/fake-upstash";

describe("sent message store (Baileys getMessage for retry receipts)", () => {
  let fake: ReturnType<typeof installFakeUpstash>;

  beforeEach(() => {
    fake = installFakeUpstash();
    resetSentMessageStoreForTest();
  });

  afterEach(() => {
    fake.restore();
    resetSentMessageStoreForTest();
  });

  it("returns the stored message for its id", async () => {
    await rememberSentMessage("MSG1", { conversation: "hello" });
    const got = await getSentMessage({ id: "MSG1", remoteJid: "1@s.whatsapp.net" });
    expect(got?.conversation).toBe("hello");
  });

  it("survives a process restart via the Redis copy", async () => {
    await rememberSentMessage("MSG2", {
      extendedTextMessage: { text: "*bold* reply", contextInfo: { stanzaId: "Q1" } },
    });
    resetSentMessageStoreForTest();
    const got = await getSentMessage({ id: "MSG2" });
    expect(got?.extendedTextMessage?.text).toBe("*bold* reply");
    expect(got?.extendedTextMessage?.contextInfo?.stanzaId).toBe("Q1");
  });

  it("returns undefined for unknown ids, missing ids and empty payloads", async () => {
    await rememberSentMessage("EMPTY", null);
    expect(await getSentMessage({ id: "NOPE" })).toBeUndefined();
    expect(await getSentMessage({})).toBeUndefined();
    expect(await getSentMessage({ id: "EMPTY" })).toBeUndefined();
  });

  it("keeps working from RAM when Redis writes fail", async () => {
    fake.failNextCommands(1);
    await rememberSentMessage("MSG3", { conversation: "ram only" });
    expect((await getSentMessage({ id: "MSG3" }))?.conversation).toBe("ram only");
  });
});
