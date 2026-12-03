import { getAssistantName, getOwnerName } from "./assistant-identity";

/**
 * Converts standard Markdown into native WhatsApp formatting and enforces Ira's
 * female first-person Hindi verb grammar across every outgoing reply.
 */
export function normalizeToWhatsAppMarkdown(text: string): string {
  if (!text) return "";

  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const normalizedLines = lines.map((line) => {
    if (/^\s*>/.test(line)) return line;

    let out = line;

    // 1. Markdown headings (# Title / ## Title / ### Title) -> WhatsApp *Title*
    out = out.replace(/^\s{0,3}#{1,6}\s+(.+?)\s*#*$/, (_, heading: string) => {
      const cleanHeading = heading.replace(/^\*+|\*+$/g, "").trim();
      return `*${cleanHeading}*`;
    });

    // 2. Markdown links [label](https://...) -> label (https://...)
    out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, "$1 ($2)");

    // 3. Markdown double-asterisk / double-underscore bold -> WhatsApp *bold*
    out = out.replace(/\*\*([^*\n]+?)\*\*/g, "*$1*");
    out = out.replace(/__([^_\n]+?)__/g, "*$1*");

    // 4. Markdown strikethrough ~~text~~ -> WhatsApp ~text~
    out = out.replace(/~~([^~\n]+?)~~/g, "~$1~");

    // 5. Markdown bullet lines (- item or * item) -> clean WhatsApp "• item"
    out = out.replace(/^\s*[-*]\s+(.+)$/, "• $1");

    // 6. Fix accidental masculine 1st-person Hindi verbs ("de raha hoon" -> "de rahi hu")
    // Strictly 1st-person only — NEVER touch 2nd/3rd-person male verbs like "tu kar raha tha"!
    out = out.replace(
      /\b(de|kar|bhej|bata|dekh|bol|likh|sun|soch|rakh|ja|aa|le|mil|padh|check\s+kar|add\s+kar|set\s+kar)\s+raha\s+(hoon|hu|hun)\b/gi,
      (_, verb: string) => `${verb} rahi hu`
    );
    out = out.replace(
      /\b(main|mai|mein)\s+([^.!?\n]{0,35}?)\b(de|kar|bhej|bata|dekh|bol|likh|sun|soch|rakh|ja|aa|le)\s+raha\s+tha\b/gi,
      (_, pron: string, mid: string, verb: string) => `${pron} ${mid}${verb} rahi thi`
    );
    out = out.replace(
      /\b(kar|de|bhej|bata|dekh|bol|likh|rakh)\s+dunga\b/gi,
      (_, v: string) => `${v} dungi`
    );
    out = out.replace(
      /\b(kar|de|bhej|bata|dekh|bol|likh|rakh)\s+lunga\b/gi,
      (_, v: string) => `${v} lungi`
    );

    return out;
  });

  return normalizedLines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * ALWAYS appends the required quote signature block:
 * `> Message from Ira, Tanish's Assistant`
 */
export function appendAssistantSignature(
  message: string,
  assistantName = getAssistantName(),
  ownerName = getOwnerName()
): string {
  const clean = normalizeToWhatsAppMarkdown(message);
  const signature = `> Message from ${assistantName}, ${ownerName}'s Assistant`;
  if (!clean) return signature;
  if (clean.includes(`> Message from ${assistantName}`)) {
    return clean;
  }
  return `${clean}\n\n${signature}`;
}

export function isAssistantOwnOutput(text: string, assistantName = getAssistantName()): boolean {
  if (!text) return false;
  return (
    text.includes(`> Message from ${assistantName}`) ||
    text.includes(`Message from ${assistantName},`)
  );
}
