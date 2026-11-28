import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Ira — Tanish's Personal Assistant",
    short_name: "Ira",
    description:
      "Owner-only 24/7 personal WhatsApp AI assistant with 3D avatar, long-term memory, Whisper voice notes, vision, and anti-ban shield.",
    start_url: "/",
    display: "standalone",
    background_color: "#0B0B0D",
    theme_color: "#0B0B0D",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
      },
    ],
  };
}
