import { describe, expect, it } from "vitest";
import {
  linkLidAndPhone,
  registerContactRecord,
  resolveFormattedPhone,
  resolveSavedDisplayName,
} from "@/lib/contacts";

describe("contacts LID/PN linking and resolution", () => {
  it("resolves saved phonebook name across linked LID and phone JIDs", () => {
    const lid = "991122334455667@lid";
    const pn = "919876543210@s.whatsapp.net";

    registerContactRecord({ id: pn, name: "Arjun Bhaiya", notify: "Arjun" });
    linkLidAndPhone(lid, pn);

    expect(resolveSavedDisplayName(pn)).toBe("Arjun Bhaiya");
    expect(resolveSavedDisplayName(lid)).toBe("Arjun Bhaiya");
  });

  it("formats Indian phone numbers cleanly from s.whatsapp.net JIDs", () => {
    expect(resolveFormattedPhone("919876543210@s.whatsapp.net")).toBe("+91 98765 43210");
  });
});
