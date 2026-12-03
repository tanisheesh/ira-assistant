import type { Metadata } from "next";

/** Public origin of the deployed web app (no trailing slash). */
export const SITE_URL = (
  process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://ira.tanisheesh.in"
).replace(/\/$/, "");

/** Social card served by `src/app/opengraph-image.tsx` (and re-exported as `twitter-image`). */
export const SOCIAL_IMAGE = {
  alt: "Ira — Tanish's Personal WhatsApp AI Assistant",
  width: 1200,
  height: 630,
  type: "image/png",
} as const;

/**
 * Per-page Open Graph block. A page's `openGraph` replaces the layout's (including the root
 * file-based image), so every page sets the shared fields, its own URL and the card explicitly;
 * title and description are inherited from the page metadata.
 */
export function pageOpenGraph(path: string): NonNullable<Metadata["openGraph"]> {
  return {
    type: "website",
    siteName: "Ira",
    url: path,
    images: [{ url: "/opengraph-image", ...SOCIAL_IMAGE }],
  };
}
