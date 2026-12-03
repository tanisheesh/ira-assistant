import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site-url";

export default function robots(): MetadataRoute.Robots {
  const disallowed = ["/api/"];
  // Public, read-only API docs and status that /llms.txt links to stay crawlable.
  const allowed = ["/", "/api/openapi.json", "/api/health"];

  return {
    rules: [
      {
        userAgent: "*",
        allow: allowed,
        disallow: disallowed,
      },
      {
        userAgent: [
          "GPTBot",
          "OAI-SearchBot",
          "ChatGPT-User",
          "ClaudeBot",
          "PerplexityBot",
          "Google-Extended",
        ],
        allow: allowed,
        disallow: disallowed,
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
