import { describe, expect, it } from "vitest";
import {
  appendAssistantSignature,
  detectWakeInvocation,
  getBareIdFromJid,
  humanizeTextMentions,
  isAssistantOwnOutput,
  normalizeJid,
} from "@/lib/mentions";

describe("mentions and wake-word parsing", () => {
  it("normalizes multi-device JIDs and extracts bare IDs", () => {
    expect(normalizeJid("919000000001:14@s.whatsapp.net")).toBe(
      "919000000001@s.whatsapp.net"
    );
    expect(getBareIdFromJid("919000000001:14@s.whatsapp.net")).toBe(
      "919000000001"
    );
    expect(getBareIdFromJid("100000000000012@lid")).toBe("100000000000012");
  });

  it("detects direct, bare, and inline Ira wake invocations", () => {
    const direct = detectWakeInvocation("Ira remind @Dev at 2pm", "Ira");
    expect(direct).toEqual({
      mode: "direct",
      command: "remind @Dev at 2pm",
      bareInvocation: false,
    });

    const bare = detectWakeInvocation("ira", "Ira");
    expect(bare).toEqual({
      mode: "direct",
      command: "",
      bareInvocation: true,
    });

    const directPrefix = detectWakeInvocation("bhai ira se pooch le", "Ira");
    expect(directPrefix?.mode).toBe("direct");

    const inline = detectWakeInvocation(
      "kal 2 baje meeting ka yaad dilana ira",
      "Ira"
    );
    expect(inline?.mode).toBe("inline");

    expect(detectWakeInvocation("viral video dekho", "Ira")).toBeNull();
    expect(detectWakeInvocation("normal chat message", "Ira")).toBeNull();
  });

  it("appends mandatory signature once and detects own outputs", () => {
    const signed = appendAssistantSignature("Done!", "Ira", "Tanish");
    expect(signed).toContain("> Message from Ira, Tanish's Assistant");
    expect(isAssistantOwnOutput(signed, "Ira")).toBe(true);
    expect(isAssistantOwnOutput("Normal message", "Ira")).toBe(false);

    // Idempotent if called twice
    const doubleSigned = appendAssistantSignature(signed, "Ira", "Tanish");
    expect(doubleSigned.match(/Message from Ira/g)?.length).toBe(1);
  });

  it("humanizes numeric @JID mentions using known contact names", () => {
    const humanized = humanizeTextMentions("Ping @100000000000012 asap", {
      "100000000000012": "Dev",
    });
    expect(humanized).toBe("Ping @Dev asap");
  });
});
