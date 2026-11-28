import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Ira — Tanish's Personal WhatsApp AI Assistant",
  description:
    "Owner-only multipurpose WhatsApp AI assistant with full chat context, Tanish style cloning, 3-layer memory, recurring reminders & 6-layer Anti-Ban shield.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#0b141a] text-[#e9edef] antialiased">
        {children}
      </body>
    </html>
  );
}
