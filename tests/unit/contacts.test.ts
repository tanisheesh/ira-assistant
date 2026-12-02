import { describe, expect, it } from "vitest";
import {
  isSavedPhonebookContact,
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

  it("treats only phonebook-saved names (not push names) as saved contacts", () => {
    const saved = "919811111111@s.whatsapp.net";
    const savedLid = "881111111111111@lid";
    const stranger = "919822222222@s.whatsapp.net";
    registerContactRecord({ id: saved, name: "Priya Didi" });
    linkLidAndPhone(savedLid, saved);
    registerContactRecord({ id: stranger, notify: "Random Seller" });

    expect(isSavedPhonebookContact(saved)).toBe(true);
    expect(isSavedPhonebookContact(savedLid)).toBe(true);
    expect(resolveSavedDisplayName(stranger)).toBe("Random Seller");
    expect(isSavedPhonebookContact(stranger)).toBe(false);
    expect(isSavedPhonebookContact(undefined)).toBe(false);
  });

  it("formats Indian phone numbers cleanly from s.whatsapp.net JIDs", () => {
    expect(resolveFormattedPhone("919876543210@s.whatsapp.net")).toBe("+91 98765 43210");
  });
});
