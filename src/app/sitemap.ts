import type { MetadataRoute } from "next";

const SITE_URL = (process.env.NEXT_PUBLIC_APP_URL ?? "https://ira.tanisheesh.in").replace(
  /\/$/,
  ""
);

const STATIC_ROUTES: Array<{
  path: string;
  lastModified: string;
  changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"];
  priority: number;
}> = [
  { path: "/", lastModified: "2026-11-29", changeFrequency: "weekly", priority: 1.0 },
  { path: "/api-docs", lastModified: "2026-11-29", changeFrequency: "monthly", priority: 0.7 },
  { path: "/privacy", lastModified: "2026-11-29", changeFrequency: "yearly", priority: 0.3 },
  { path: "/terms", lastModified: "2026-11-29", changeFrequency: "yearly", priority: 0.3 },
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return STATIC_ROUTES.map((route) => ({
    url: `${SITE_URL}${route.path === "/" ? "" : route.path}`,
    lastModified: new Date(route.lastModified),
    changeFrequency: route.changeFrequency,
    priority: route.priority,
  }));
}
