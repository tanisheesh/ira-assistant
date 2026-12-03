import { afterEach, describe, expect, it, vi } from "vitest";

describe("site-url", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("falls back to the production origin without a trailing slash", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
    const { SITE_URL } = await import("@/lib/site-url");
    expect(SITE_URL).toBe("https://ira.tanisheesh.in");
  });

  it("trims whitespace and one trailing slash from NEXT_PUBLIC_APP_URL", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "  https://preview.example.test/  ");
    const { SITE_URL } = await import("@/lib/site-url");
    expect(SITE_URL).toBe("https://preview.example.test");
  });

  it("gives every page its own URL and the 1200x630 social card", async () => {
    const { pageOpenGraph, SOCIAL_IMAGE } = await import("@/lib/site-url");
    const og = pageOpenGraph("/privacy");
    expect(og).toMatchObject({ type: "website", siteName: "Ira", url: "/privacy" });
    expect(og.images).toEqual([{ url: "/opengraph-image", ...SOCIAL_IMAGE }]);
    expect(SOCIAL_IMAGE).toMatchObject({ width: 1200, height: 630 });
  });
});
