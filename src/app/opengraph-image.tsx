import { ImageResponse } from "next/og";
import { SOCIAL_IMAGE } from "@/lib/site-url";

export const alt = SOCIAL_IMAGE.alt;
export const size = { width: SOCIAL_IMAGE.width, height: SOCIAL_IMAGE.height };
export const contentType = SOCIAL_IMAGE.type;

const CAPABILITIES = [
  "24/7 WhatsApp",
  "Claude Haiku 4.5",
  "Whisper Voice",
  "Vision",
  "Long-Term Memory",
  "Anti-Ban Shield",
];

export default function OpenGraphImage() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: "64px 72px",
        background: "#0B0B0D",
        color: "#F4F4F5",
        fontFamily: "system-ui, -apple-system, sans-serif",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <div
            style={{
              width: 14,
              height: 14,
              borderRadius: "50%",
              background: "#E8925A",
            }}
          />
          <span
            style={{
              fontSize: 20,
              letterSpacing: "0.18em",
              textTransform: "uppercase",
              color: "#A1A1AA",
            }}
          >
            IRA · PRIVATE COMMAND CENTER
          </span>
        </div>
        <span style={{ fontSize: 20, color: "#E8925A" }}>ira.tanisheesh.in</span>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 20, maxWidth: 960 }}>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "baseline",
            fontSize: 64,
            fontWeight: 800,
            lineHeight: 1.08,
            letterSpacing: "-0.03em",
            color: "#FFFFFF",
          }}
        >
          <span>Quietly running your&nbsp;</span>
          <span style={{ color: "#E8925A" }}>WhatsApp</span>
          <span>, 24/7.</span>
        </div>
        <div style={{ display: "flex", fontSize: 26, lineHeight: 1.4, color: "#A1A1AA" }}>
          Owner-only personal WhatsApp AI assistant with Claude Haiku 4.5 intelligence, voice note
          transcription, image vision, reminders, follow-up radar, and persistent memory.
        </div>
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          borderTop: "1px solid #27272A",
          paddingTop: 28,
        }}
      >
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          {CAPABILITIES.map((cap) => (
            <span
              key={cap}
              style={{
                fontSize: 17,
                color: "#E4E4E7",
                background: "#141416",
                border: "1px solid #27272A",
                borderRadius: 999,
                padding: "8px 18px",
              }}
            >
              {cap}
            </span>
          ))}
        </div>
        <span style={{ fontSize: 18, color: "#A1A1AA" }}>by Tanish Poddar</span>
      </div>
    </div>,
    { ...size }
  );
}
