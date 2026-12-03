/** WhatsApp JID / LID helpers. */

/**
 * Extracts bare user ID before '@' from a WhatsApp JID or LID.
 * Example: "919876543210:12@s.whatsapp.net" -> "919876543210"
 */
export function getBareIdFromJid(jid: string): string {
  const beforeAt = jid.split("@")[0] || "";
  return beforeAt.split(":")[0] || beforeAt;
}

/**
 * Normalizes a WhatsApp JID (strips device suffix like :14 while keeping domain @s.whatsapp.net or @lid)
 */
export function normalizeJid(jid: string): string {
  if (!jid) return "";
  const [userPart, domainPart] = jid.split("@");
  if (!domainPart) return `${userPart}@s.whatsapp.net`;
  const cleanUser = userPart.split(":")[0];
  return `${cleanUser}@${domainPart}`;
}
