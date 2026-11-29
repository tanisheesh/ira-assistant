import React from "react";

export function formatUptime(sec?: number): string {
  if (!sec || sec < 0) return "0m";
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  if (hrs >= 24) return `${Math.floor(hrs / 24)}d ${hrs % 24}h`;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m`;
}

export function getTimeGreeting(): string {
  const hr = new Date().getHours();
  if (hr < 12) return "Good morning";
  if (hr < 17) return "Good afternoon";
  return "Good evening";
}

/**
 * Renders WhatsApp inline formatting (*bold*, _italic_, ~strike~, `code`) safely as React nodes.
 */
function renderWhatsAppInline(line: string): React.ReactNode[] {
  const tokenRx = /(`[^`]+`|\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g;
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let key = 0;

  for (const match of line.matchAll(tokenRx)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      parts.push(line.slice(lastIndex, idx));
    }
    const token = match[0];
    if (token.startsWith("`") && token.endsWith("`")) {
      parts.push(
        <code
          key={key++}
          className="font-mono text-[11px] bg-white/[0.07] text-[#E8925A] px-1.5 py-0.5 rounded"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      parts.push(
        <strong key={key++} className="font-semibold text-[#F5F4F0]">
          {token.slice(1, -1)}
        </strong>
      );
    } else if (token.startsWith("_") && token.endsWith("_")) {
      parts.push(
        <em key={key++} className="italic text-[#B4B2AC]">
          {token.slice(1, -1)}
        </em>
      );
    } else if (token.startsWith("~") && token.endsWith("~")) {
      parts.push(
        <s key={key++} className="line-through text-[#8B8A84]">
          {token.slice(1, -1)}
        </s>
      );
    } else {
      parts.push(token);
    }
    lastIndex = idx + token.length;
  }

  if (lastIndex < line.length) {
    parts.push(line.slice(lastIndex));
  }
  return parts;
}

export function renderMessageBody(text: string): React.ReactNode {
  const normalized = text.replace(/\*\*([^*\n]+?)\*\*/g, "*$1*");
  const lines = normalized.split("\n");
  return (
    <div className="space-y-1">
      {lines.map((line, i) => {
        if (line.trim().startsWith("> Message from")) {
          return (
            <div
              key={i}
              className="mt-2 pt-1.5 border-t border-white/[0.08] text-[11px] font-mono text-[#E8925A]/90"
            >
              {line.replace(/^>\s*/, "")}
            </div>
          );
        }
        if (line.trim().startsWith("> ")) {
          return (
            <blockquote
              key={i}
              className="pl-2.5 border-l-2 border-[#E8925A]/50 text-[#B4B2AC] text-xs"
            >
              {renderWhatsAppInline(line.replace(/^\s*>\s*/, ""))}
            </blockquote>
          );
        }
        return (
          <p key={i} className="leading-relaxed break-words">
            {line ? renderWhatsAppInline(line) : "\u00A0"}
          </p>
        );
      })}
    </div>
  );
}
