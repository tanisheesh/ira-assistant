import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const ROUTES = ["/", "/privacy", "/terms"];

test.describe("smoke, layout, SEO, and accessibility", () => {
  for (const route of ROUTES) {
    test(`renders ${route} cleanly without errors or overflow`, async ({ page }) => {
      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];
      const serverErrors: string[] = [];

      page.on("console", (msg) => {
        if (msg.type() === "error") {
          consoleErrors.push(msg.text());
        }
      });
      page.on("pageerror", (err) => {
        pageErrors.push(err.message);
      });
      page.on("response", (res) => {
        if (res.status() >= 500) {
          serverErrors.push(`${res.status()} ${res.url()}`);
        }
      });

      const response = await page.goto(route, { waitUntil: "domcontentloaded" });
      expect(response).not.toBeNull();
      expect(response?.status()).toBeLessThan(400);

      await expect(page.locator("main")).toBeVisible();
      await expect(page.locator("footer")).toContainText(/All Systems Functional/i, {
        timeout: 15_000,
      });

      const hasHorizontalOverflow = await page.evaluate(() => {
        return document.documentElement.scrollWidth > window.innerWidth;
      });
      expect(hasHorizontalOverflow).toBe(false);

      const a11y = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const severe = a11y.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(severe).toEqual([]);

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
      expect(serverErrors).toEqual([]);
    });
  }

  test("health endpoint returns 200 ok", async ({ request }) => {
    const res = await request.get("/api/health");
    expect(res.status()).toBe(200);
    const body = (await res.json()) as { status?: string };
    expect(["ok", "healthy"]).toContain(body.status);
  });

  test("SEO, AI-search, OpenAPI, static metadata, and real HTTP 404 behave properly", async ({
    request,
  }) => {
    const robotsRes = await request.get("/robots.txt");
    expect(robotsRes.status()).toBe(200);
    const robotsText = await robotsRes.text();
    expect(robotsText).not.toMatch(/^Disallow:\s*\/\s*$/m);
    expect(robotsText).toContain("GPTBot");
    expect(robotsText).toContain("sitemap.xml");

    const sitemapRes = await request.get("/sitemap.xml");
    expect(sitemapRes.status()).toBe(200);
    expect(await sitemapRes.text()).toContain("/privacy");

    const llmsRes = await request.get("/llms.txt");
    expect(llmsRes.status()).toBe(200);
    expect(await llmsRes.text()).toContain("Ira");

    const notFoundRes = await request.get("/definitely-not-a-page-404-check");
    expect(notFoundRes.status()).toBe(404);

    const specRes = await request.get("/api/openapi.json");
    expect(specRes.status()).toBe(200);
    const spec = (await specRes.json()) as { openapi?: string };
    expect(spec.openapi).toBe("3.1.0");

    const docsRes = await request.get("/api-docs");
    expect(docsRes.status()).toBe(200);
    const docsHtml = await docsRes.text();
    expect(docsHtml).toContain("@scalar/api-reference@");
    expect(docsHtml).toContain('<link rel="canonical"');
    expect(robotsText).toMatch(/^Allow:\s*\/api\/openapi\.json\s*$/m);

    for (const assetPath of [
      "/icon.svg",
      "/icon-192.png",
      "/icon-512.png",
      "/sw.js",
      "/.well-known/assetlinks.json",
      "/manifest.webmanifest",
      "/opengraph-image",
      "/twitter-image",
    ]) {
      const assetRes = await request.get(assetPath);
      expect(assetRes.status(), `Expected 200 for ${assetPath}`).toBe(200);
    }
  });

  for (const route of ROUTES) {
    test(`${route} exposes a working 1200x630 social preview card`, async ({ page, request }) => {
      await page.goto(route, { waitUntil: "domcontentloaded" });
      // Next 15 streams metadata for real browsers, so it may land outside <head>.
      const meta = (selector: string) =>
        page.locator(`meta[${selector}]`).first().getAttribute("content");

      const ogImage = await meta('property="og:image"');
      expect(ogImage, "og:image").toBeTruthy();
      expect(await meta('property="og:image:width"')).toBe("1200");
      expect(await meta('property="og:image:height"')).toBe("630");
      expect(await meta('name="twitter:card"')).toBe("summary_large_image");
      // Each page shares its own title and URL, not the homepage's.
      expect(await meta('property="og:title"')).toBe(await page.title());
      const pageUrl = new URL((await meta('property="og:url"')) ?? "");
      expect(pageUrl.pathname).toBe(route);

      for (const imageUrl of [ogImage, await meta('name="twitter:image"')]) {
        const image = new URL(imageUrl ?? "");
        // Same public origin as the page (both come from metadataBase), fetched locally.
        expect(image.origin, `origin of ${imageUrl}`).toBe(pageUrl.origin);
        const imageRes = await request.get(`${image.pathname}${image.search}`);
        expect(imageRes.status(), `Expected 200 for ${imageUrl}`).toBe(200);
        expect(imageRes.headers()["content-type"]).toMatch(/^image\//);
      }
    });
  }

  test("footer renders dynamic year, author, legal, sponsor links, and live status", async ({
    page,
  }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const footer = page.locator("footer");
    await expect(footer).toBeVisible();
    await expect(footer).toContainText(String(new Date().getFullYear()));
    await expect(footer.locator('a[href^="https://tanisheesh.in"]')).toBeVisible();
    await expect(footer.locator('a[href^="https://github.com/sponsors/tanisheesh"]')).toBeVisible();
    await expect(footer.locator('a[href^="https://buymeacoffee.com/tanisheesh"]')).toBeVisible();
    await expect(footer.locator('a[href="/privacy"]')).toBeVisible();
    await expect(footer.locator('a[href="/terms"]')).toBeVisible();
    await expect(footer.locator('a[href="/api-docs"]')).toBeVisible();
    await expect(footer).toContainText(/All Systems Functional/i, {
      timeout: 15_000,
    });
  });

  test("login form is keyboard reachable with accessible label", async ({ page }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const emailInput = page.getByLabel(/Owner Email/i);
    await expect(emailInput).toBeVisible();
    await emailInput.fill("owner@example.com");
    await expect(emailInput).toHaveValue("owner@example.com");
  });

  test("narrow 320px mobile viewport renders without horizontal overflow", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    for (const route of ROUTES) {
      await page.goto(route, { waitUntil: "domcontentloaded" });
      await expect(page.locator("main")).toBeVisible();
      const hasOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth
      );
      expect(hasOverflow, `Expected zero overflow at 320px on ${route}`).toBe(false);
    }
  });
});
