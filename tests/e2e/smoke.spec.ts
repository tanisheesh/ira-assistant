import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const ROUTES = ["/"];

test.describe("smoke, layout, and accessibility", () => {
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

  test("openapi spec, api docs, favicon, robots, manifest, and og image respond 200", async ({
    request,
  }) => {
    const specRes = await request.get("/api/openapi.json");
    expect(specRes.status()).toBe(200);
    const spec = (await specRes.json()) as { openapi?: string };
    expect(spec.openapi).toBe("3.1.0");

    const docsRes = await request.get("/api-docs");
    expect(docsRes.status()).toBe(200);
    expect(await docsRes.text()).toContain("@scalar/api-reference");

    for (const assetPath of [
      "/icon.svg",
      "/robots.txt",
      "/manifest.webmanifest",
      "/opengraph-image",
    ]) {
      const assetRes = await request.get(assetPath);
      expect(assetRes.status(), `Expected 200 for ${assetPath}`).toBe(200);
    }
  });

  test("footer renders dynamic year, author link, and live status", async ({ page }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const footer = page.locator("footer");
    await expect(footer).toBeVisible();
    await expect(footer).toContainText(String(new Date().getFullYear()));
    await expect(footer.locator('a[href^="https://tanisheesh.in"]')).toBeVisible();
    await expect(footer).toContainText(/All Systems Functional/i, {
      timeout: 15_000,
    });
  });

  test("login form is keyboard reachable with accessible label", async ({ page }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const emailInput = page.getByLabel(/Owner Email/i);
    await expect(emailInput).toBeVisible();
    await emailInput.fill("owner@example.com");
    await expect(page.getByRole("button", { name: /Send 6-digit login code/i })).toBeEnabled();
  });
});
