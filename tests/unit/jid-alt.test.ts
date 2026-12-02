import { describe, expect, it } from "vitest";
import { resolveGroupSenderJid, resolveKeyAlternates, splitJidPair } from "@/worker/jid-alt";

describe("Baileys 7 LID/PN key alternates", () => {
  it("splits a LID-addressed DM key into lid + pn", () => {
    const res = resolveKeyAlternates({
      remoteJid: "123456789012345@lid",
      remoteJidAlt: "919876543210@s.whatsapp.net",
    });
    expect(res.chat).toEqual({ lid: "123456789012345@lid", pn: "919876543210@s.whatsapp.net" });
    expect(res.participant).toEqual({});
  });

  it("handles PN-addressed keys with a LID alternate (order independent)", () => {
    expect(splitJidPair("919876543210@s.whatsapp.net", "123@lid")).toEqual({
      lid: "123@lid",
      pn: "919876543210@s.whatsapp.net",
    });
  });

  it("resolves group participants and ignores the group jid itself", () => {
    const key = {
      remoteJid: "120363000000000000@g.us",
      participant: "555@lid",
      participantAlt: "919000000000@s.whatsapp.net",
    };
    const res = resolveKeyAlternates(key);
    expect(res.chat).toEqual({});
    expect(res.participant).toEqual({ lid: "555@lid", pn: "919000000000@s.whatsapp.net" });
    expect(resolveGroupSenderJid(key)).toBe("555@lid");
  });

  it("falls back to the alternate or 'unknown' for group senders", () => {
    expect(resolveGroupSenderJid({ participantAlt: "91@s.whatsapp.net" })).toBe(
      "91@s.whatsapp.net"
    );
    expect(resolveGroupSenderJid({})).toBe("unknown");
  });

  it("returns an empty pair when nothing is provided", () => {
    expect(splitJidPair(null, undefined)).toEqual({});
  });
});
