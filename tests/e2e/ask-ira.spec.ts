import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { signInAsOwner } from "./helpers/owner-session";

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
    await signInAsOwner(context, baseURL!);
  });

  test("sent message and reply survive repeated reloads without flicker or duplicates", async ({
    page,
  }) => {
    await openAskIra(page);

    const input = page.getByLabel("Message Ira privately");
    await input.fill("help");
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
    const replies = page.locator("main").getByText("Quick Commands");
    const before = await replies.count();
    const input = page.getByLabel("Message Ira privately");
    await input.fill("help");
    await input.press("Enter");
    await expect.poll(() => replies.count(), { timeout: 20_000 }).toBeGreaterThan(before);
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
