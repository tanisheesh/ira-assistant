import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { linkLidAndPhone } from "@/lib/contacts";
import { deleteMessagesFromChatStore, purgeFullChatTrace } from "@/lib/store";
import { getSentMessage, rememberSentMessage } from "@/worker/sent-message-store";
import { installFakeUpstash } from "../helpers/fake-upstash";

const CHAT = "919000000001@s.whatsapp.net";

describe("sent message store (Baileys getMessage for retry receipts)", () => {
  let fake: ReturnType<typeof installFakeUpstash>;

  beforeEach(() => {
    fake = installFakeUpstash();
  });

  afterEach(() => {
    fake.restore();
  });

  it("returns the stored message for its chat + id", async () => {
    await rememberSentMessage(CHAT, "MSG1", {
      extendedTextMessage: { text: "*bold* reply", contextInfo: { stanzaId: "Q1" } },
    });
    const got = await getSentMessage({ id: "MSG1", remoteJid: CHAT });
    expect(got?.extendedTextMessage?.text).toBe("*bold* reply");
    expect(got?.extendedTextMessage?.contextInfo?.stanzaId).toBe("Q1");
  });

  it("finds a message when the retry receipt uses the chat's linked LID", async () => {
    const lid = "777000000001@lid";
    linkLidAndPhone(lid, CHAT);
    await rememberSentMessage(CHAT, "MSG2", { conversation: "hello" });
    expect((await getSentMessage({ id: "MSG2", remoteJid: lid }))?.conversation).toBe("hello");
  });

  it("returns undefined for unknown ids, missing keys and empty payloads", async () => {
    await rememberSentMessage(CHAT, "EMPTY", null);
    expect(await getSentMessage({ id: "NOPE", remoteJid: CHAT })).toBeUndefined();
    expect(await getSentMessage({ remoteJid: CHAT })).toBeUndefined();
    expect(await getSentMessage({ id: "EMPTY", remoteJid: CHAT })).toBeUndefined();
  });

  it("never throws when Redis fails (send path must not break)", async () => {
    fake.failNextCommands(1);
    await expect(rememberSentMessage(CHAT, "MSG3", { conversation: "x" })).resolves.toBeUndefined();
    fake.failNextCommands(1);
    await expect(getSentMessage({ id: "MSG3", remoteJid: CHAT })).resolves.toBeUndefined();
  });

  it("Zero-Trace: a deleted / revoked message is no longer retrievable", async () => {
    await rememberSentMessage(CHAT, "DEL1", { conversation: "secret" });
    await rememberSentMessage(CHAT, "KEEP1", { conversation: "keep" });
    await deleteMessagesFromChatStore({ chatIds: [CHAT], messageIds: ["DEL1"] });
    expect(await getSentMessage({ id: "DEL1", remoteJid: CHAT })).toBeUndefined();
    expect((await getSentMessage({ id: "KEEP1", remoteJid: CHAT }))?.conversation).toBe("keep");
  });

  it("Zero-Trace: clearing / deleting the chat removes every stored message", async () => {
    await rememberSentMessage(CHAT, "A", { conversation: "a" });
    await rememberSentMessage(CHAT, "B", { conversation: "b" });
    await purgeFullChatTrace([CHAT], "clear");
    expect(await getSentMessage({ id: "A", remoteJid: CHAT })).toBeUndefined();
    expect(await getSentMessage({ id: "B", remoteJid: CHAT })).toBeUndefined();
  });
});
