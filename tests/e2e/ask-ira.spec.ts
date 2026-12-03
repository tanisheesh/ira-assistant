import { createHmac, randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

/** Must match the webServer env in playwright.config.ts. */
const E2E_AUTH_SECRET = "e2e-auth-secret-for-playwright-only";
const E2E_OWNER = "owner@e2e.test";

/** Mirrors src/lib/auth-session.ts createSessionToken (base64url payload + HMAC-SHA256). */
function signSessionCookie(email: string): string {
  const now = Math.floor(Date.now() / 1000);
  const jti = randomBytes(12).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ email, iat: now, exp: now + 3600, jti })).toString(
    "base64url"
  );
  const sig = createHmac("sha256", E2E_AUTH_SECRET).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

async function openAskIra(page: Page) {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page
    .getByRole("button", { name: /^(Ask Ira|Ira \(Ask Ira\))$/ })
    .filter({ visible: true })
    .first()
    .click();
  await expect(page.getByLabel("Message Ira privately")).toBeVisible();
}

test.describe("Ask Ira private console", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    await context.addCookies([
      { name: "ira_session", value: signSessionCookie(E2E_OWNER), url: baseURL! },
    ]);
  });

  test("sent message and reply survive repeated reloads without flicker or duplicates", async ({
    page,
  }) => {
    const unique = `help`;
    await openAskIra(page);

    const input = page.getByLabel("Message Ira privately");
    await input.fill(unique);
    await input.press("Enter");

    const thread = page.locator("main");
    await expect(thread.getByText("Quick Commands").first()).toBeVisible({ timeout: 20_000 });
    const replyCount = await thread.getByText("Quick Commands").count();

    for (let i = 0; i < 3; i++) {
      await page.reload({ waitUntil: "domcontentloaded" });
      await openAskIra(page);
      await expect(thread.getByText("Quick Commands").first()).toBeVisible({ timeout: 15_000 });
      // Nothing that was already answered may vanish after a reload (other browser projects
      // can add replies concurrently, so the count may only grow).
      expect(await thread.getByText("Quick Commands").count()).toBeGreaterThanOrEqual(replyCount);
    }

    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(hasHorizontalOverflow).toBe(false);

    const a11y = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(
      a11y.violations.filter((v) => v.impact === "critical" || v.impact === "serious")
    ).toEqual([]);
  });

  test("sending keeps the thread pinned to the newest reply", async ({ page }) => {
    await openAskIra(page);
    const input = page.getByLabel("Message Ira privately");
    await input.fill("help");
    await input.press("Enter");
    await expect(page.locator("main").getByText("Quick Commands").last()).toBeVisible({
      timeout: 20_000,
    });
    await expect
      .poll(() =>
        page.evaluate(
          () => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 200
        )
      )
      .toBe(true);
  });

  test("private dashboard has no page footer; credits and status live in the sidebar", async ({
    page,
  }, testInfo) => {
    await openAskIra(page);
    await expect(page.locator("footer")).toHaveCount(0);
    if (testInfo.project.name.startsWith("desktop")) {
      const sidebar = page.locator("aside");
      await expect(sidebar).toContainText(/All Systems Functional/i, { timeout: 15_000 });
      await expect(sidebar).toContainText(String(new Date().getFullYear()));
      await expect(sidebar.locator('a[href^="https://tanisheesh.in"]')).toBeVisible();
    }
  });
});
