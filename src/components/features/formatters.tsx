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

export function renderMessageBody(text: string): React.ReactNode {
  const lines = text.split("\n");
  return (
    <div className="space-y-1">
      {lines.map((line, i) => {
        if (line.trim().startsWith("> Message from")) {
          return (
            <div
              key={i}
              className="mt-2 pt-1.5 border-t border-white/10 text-[11px] font-mono text-[#E8925A]/90"
            >
              {line.replace(/^>\s*/, "")}
            </div>
          );
        }
        return (
          <p key={i} className="leading-relaxed break-words">
            {line || "\u00A0"}
          </p>
        );
      })}
    </div>
  );
}
