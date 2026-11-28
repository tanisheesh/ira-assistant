import type { Metadata, Viewport } from "next";
import { DM_Mono, Wix_Madefor_Display } from "next/font/google";
import "./globals.css";

const wixMadefor = Wix_Madefor_Display({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-wix",
  display: "swap",
});

const dmMono = DM_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-dm-mono",
  display: "swap",
});

const APP_URL = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || "https://ira.tanisheesh.in";
const APP_TITLE = "Ira — Tanish's Personal Assistant";
const APP_DESCRIPTION =
  "Owner-only 24/7 personal WhatsApp AI assistant with Claude Haiku 4.5 intelligence, Whisper voice transcription, image vision, follow-up radar, long-term memory, and 6-layer anti-ban protection.";

export const metadata: Metadata = {
  metadataBase: new URL(APP_URL),
  applicationName: "Ira",
  title: {
    default: APP_TITLE,
    template: "%s | Ira",
  },
  description: APP_DESCRIPTION,
  authors: [{ name: "Tanish Poddar", url: "https://tanisheesh.in" }],
  creator: "Tanish Poddar",
  keywords: [
    "WhatsApp AI Assistant",
    "Personal Assistant",
    "Baileys",
    "Whisper Voice Notes",
    "Claude Haiku",
    "AI Agent",
    "Long-Term Memory",
  ],
  openGraph: {
    type: "website",
    url: APP_URL,
    siteName: "Ira",
    title: APP_TITLE,
    description: APP_DESCRIPTION,
  },
  twitter: {
    card: "summary_large_image",
    title: APP_TITLE,
    description: APP_DESCRIPTION,
  },
  icons: {
    icon: [{ url: "/icon.svg", type: "image/svg+xml" }],
    apple: [{ url: "/apple-icon", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#09090B",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`dark ${wixMadefor.variable} ${dmMono.variable}`}>
      <body className="min-h-screen bg-[#09090B] text-[#F5F4F0] font-sans antialiased selection:bg-[#E8925A]/25 selection:text-white">
        {children}
      </body>
    </html>
  );
}
