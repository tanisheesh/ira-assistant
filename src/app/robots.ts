import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const baseUrl =
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || "https://ira.tanisheesh.in";

  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/api-docs"],
      disallow: ["/api/"],
    },
    host: baseUrl,
  };
}
