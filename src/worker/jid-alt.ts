/**
 * Baileys 7 exposes each JID's alternate addressing form on the message key
 * (`remoteJidAlt` for the chat, `participantAlt` for a group sender). WhatsApp now
 * addresses many users by LID (`@lid`) instead of phone number (`@s.whatsapp.net`);
 * this splits any pair into `{ lid, pn }` so contacts, mentions and Zero-Trace aliases
 * stay linked.
 */

export interface JidPair {
  lid?: string;
  pn?: string;
}

export interface KeyWithAlternates {
  remoteJid?: string | null;
  remoteJidAlt?: string | null;
  participant?: string | null;
  participantAlt?: string | null;
}

export function splitJidPair(a?: string | null, b?: string | null): JidPair {
  const pair: JidPair = {};
  for (const jid of [a, b]) {
    if (!jid) continue;
    if (jid.endsWith("@lid")) pair.lid = pair.lid || jid;
    else if (jid.endsWith("@s.whatsapp.net")) pair.pn = pair.pn || jid;
  }
  return pair;
}

/** LID/PN pairs for the chat and (in groups) the sender, from a v7 message key. */
export function resolveKeyAlternates(key: KeyWithAlternates): {
  chat: JidPair;
  participant: JidPair;
} {
  return {
    chat: splitJidPair(key.remoteJid, key.remoteJidAlt),
    participant: splitJidPair(key.participant, key.participantAlt),
  };
}

/** Best available sender id for a group message (stable participant id, then alternates). */
export function resolveGroupSenderJid(key: KeyWithAlternates): string {
  return key.participant || key.participantAlt || "unknown";
}
