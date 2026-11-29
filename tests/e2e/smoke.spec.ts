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
    expect(await docsRes.text()).toContain("@scalar/api-reference");

    for (const assetPath of [
      "/icon.svg",
      "/icon-192.png",
      "/icon-512.png",
      "/sw.js",
      "/.well-known/assetlinks.json",
      "/manifest.webmanifest",
      "/opengraph-image",
    ]) {
      const assetRes = await request.get(assetPath);
      expect(assetRes.status(), `Expected 200 for ${assetPath}`).toBe(200);
    }
  });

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
