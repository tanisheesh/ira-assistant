import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        background: "#0B0B0D",
        borderRadius: 40,
        border: "4px solid #27272A",
      }}
    >
      <div
        style={{
          width: 28,
          height: 28,
          borderRadius: "50%",
          background: "#E8925A",
          marginBottom: 14,
        }}
      />
      <div
        style={{
          width: 26,
          height: 64,
          borderRadius: 13,
          background: "#F4F4F5",
        }}
      />
    </div>,
    { ...size }
  );
}
