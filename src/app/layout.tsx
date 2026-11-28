import type { Metadata } from "next";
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

export const metadata: Metadata = {
  title: "Ira — Tanish's Personal Assistant",
  description:
    "Owner-only 24/7 personal WhatsApp AI companion with interactive 3D avatar, full chat history memory, voice DNA, and anti-ban protection.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`dark ${wixMadefor.variable} ${dmMono.variable}`}
    >
      <body className="min-h-screen bg-[#0B0B0D] text-[#F4F4F5] font-sans antialiased selection:bg-[#E8925A]/30 selection:text-white">
        {children}
      </body>
    </html>
  );
}
