import type { Metadata, Viewport } from "next";
import { DM_Mono, Wix_Madefor_Display } from "next/font/google";
import { pageOpenGraph, SITE_URL } from "@/lib/site-url";
import "./globals.css";

const wixMadefor = Wix_Madefor_Display({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-wix",
  display: "swap",
  preload: false,
});

const dmMono = DM_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-dm-mono",
  display: "swap",
  preload: false,
});

const APP_URL = SITE_URL;
const REPO_URL = "https://github.com/tanisheesh/ira-assistant";
const APP_TITLE = "Ira — Owner-Only WhatsApp AI Assistant";
const APP_DESCRIPTION =
  "Self-hosted owner-only 24/7 WhatsApp AI assistant with Claude Haiku 4.5, Groq Whisper voice notes, vision, memory, Zero-Trace delete sync, and anti-ban.";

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
  robots: {
    index: true,
    follow: true,
    "max-image-preview": "large",
    "max-snippet": -1,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  keywords: [
    "WhatsApp AI Assistant",
    "Personal Assistant",
    "Baileys",
    "Whisper Voice Notes",
    "Claude Haiku",
    "AI Agent",
    "Long-Term Memory",
  ],
  openGraph: pageOpenGraph("/"),
  twitter: { card: "summary_large_image" },
  icons: {
    icon: [{ url: "/icon.svg", type: "image/svg+xml" }],
    apple: [{ url: "/apple-icon", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#09090B",
  colorScheme: "dark",
  viewportFit: "cover",
};

const STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": `${APP_URL}/#website`,
      name: "Ira",
      url: `${APP_URL}/`,
      description: APP_DESCRIPTION,
      inLanguage: "en",
      publisher: { "@id": "https://tanisheesh.in/#person" },
    },
    {
      "@type": "SoftwareApplication",
      "@id": `${APP_URL}/#app`,
      name: "Ira",
      applicationCategory: "CommunicationApplication",
      operatingSystem: "Web, Node.js, Linux",
      url: APP_URL,
      description: APP_DESCRIPTION,
      license: "https://www.gnu.org/licenses/gpl-3.0.en.html",
      author: { "@id": "https://tanisheesh.in/#person" },
    },
    {
      "@type": "SoftwareSourceCode",
      "@id": `${REPO_URL}#code`,
      name: "ira-assistant",
      codeRepository: REPO_URL,
      programmingLanguage: "TypeScript",
      runtimePlatform: "Node.js",
      license: "https://www.gnu.org/licenses/gpl-3.0.en.html",
      targetProduct: { "@id": `${APP_URL}/#app` },
      author: { "@id": "https://tanisheesh.in/#person" },
    },
    {
      "@type": "Person",
      "@id": "https://tanisheesh.in/#person",
      name: "Tanish Poddar",
      url: "https://tanisheesh.in",
      sameAs: [
        "https://github.com/tanisheesh",
        "https://linkedin.com/in/tanisheesh",
        "https://orcid.org/0009-0008-3809-4192",
      ],
    },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`dark ${wixMadefor.variable} ${dmMono.variable}`}>
      <body className="min-h-screen bg-[#09090B] text-[#F5F4F0] font-sans antialiased selection:bg-[#E8925A]/25 selection:text-white">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(STRUCTURED_DATA) }}
        />
        {children}
      </body>
    </html>
  );
}
