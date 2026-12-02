import { Contact } from "@whiskeysockets/baileys";
import { linkLidAndPhone, registerContactRecord } from "../lib/contacts";
import { groupMetaCache, invalidateGroupMetadata, markContactUpsertReceived } from "./group-sync";
import { isIgnoredChatJid } from "./message-extractor";
import { WorkerSocket } from "./worker-state";

/** Baileys 7 contact shape → phonebook record (`phoneNumber` replaced v6's `jid`). */
export function registerBaileysContact(c: Partial<Contact>) {
  registerContactRecord({
    id: c.id,
    lid: c.lid,
    phoneNumber: c.phoneNumber,
    name: c.name,
    notify: c.notify,
    verifiedName: c.verifiedName,
  });
}

export function linkLidPnMappings(mappings: { lid: string; pn: string }[] | undefined) {
  for (const m of mappings || []) {
    if (m?.lid && m?.pn) linkLidAndPhone(m.lid, m.pn);
  }
}

/** Phonebook, LID↔PN mapping and group-name listeners. */
export function registerContactListeners(sock: WorkerSocket) {
  sock.ev.on("contacts.upsert", (contacts) => {
    markContactUpsertReceived();
    for (const c of contacts) registerBaileysContact(c);
  });

  sock.ev.on("contacts.update", (updates) => {
    markContactUpsertReceived();
    for (const c of updates) registerBaileysContact(c);
  });

  // Baileys 7 learns LID↔PN pairs from the protocol; keep Zero-Trace aliases linked.
  sock.ev.on("lid-mapping.update", (mapping) => {
    linkLidPnMappings([mapping]);
  });

  sock.ev.on("chats.upsert", (chats) => {
    for (const ch of chats) {
      if (!ch.id || isIgnoredChatJid(ch.id)) continue;
      // Register saved names in phonebook only — never create empty 0-message phantom chats.
      if (ch.name && !ch.id.endsWith("@g.us")) {
        registerContactRecord({ id: ch.id, name: ch.name });
      }
    }
  });

  sock.ev.on("groups.upsert", (groups) => {
    for (const g of groups) {
      if (!g.id || !g.subject) continue;
      groupMetaCache.set(g.id, {
        name: g.subject,
        participants: {},
        participantJids: [],
        fetchedAt: Date.now(),
      });
    }
  });

  sock.ev.on("groups.update", (updates) => {
    for (const g of updates) if (g.id) invalidateGroupMetadata(g.id);
  });

  sock.ev.on("group-participants.update", ({ id }) => {
    invalidateGroupMetadata(id);
  });
}
