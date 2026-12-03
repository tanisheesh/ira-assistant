import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { signInAsOwner } from "./helpers/owner-session";

/** Sidebar / bottom-bar order in src/components/features/sidebar-nav.tsx. */
const TABS = ["overview", "ira", "chats", "reminders", "memory", "setup"] as const;

function navButtons(page: Page, isMobile: boolean) {
  const nav = page.getByRole("navigation", {
    name: isMobile ? "Mobile navigation" : "Primary navigation",
  });
  return nav.getByRole("button");
}

async function expectAccessibleAndContained(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth
  );
  expect(overflow, "horizontal overflow").toBe(false);
  const a11y = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(a11y.violations.filter((v) => v.impact === "critical" || v.impact === "serious")).toEqual(
    []
  );
}

test.describe("owner dashboard", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    await signInAsOwner(context, baseURL!);
  });

  test("every tab renders without errors, overflow or serious a11y violations", async ({
    page,
  }, testInfo) => {
    const problems: string[] = [];
    page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`));
    page.on("console", (msg) => {
      if (msg.type() === "error") problems.push(`console: ${msg.text()}`);
    });
    page.on("response", (res) => {
      if (res.status() >= 500) problems.push(`${res.status()} ${res.url()}`);
    });

    await page.goto("/", { waitUntil: "domcontentloaded" });
    const buttons = navButtons(page, testInfo.project.name.startsWith("mobile"));
    await expect(buttons).toHaveCount(TABS.length);

    for (const [index, tab] of TABS.entries()) {
      await buttons.nth(index).click();
      await expect(buttons.nth(index), tab).toHaveAttribute("aria-current", "page");
      await expect(page.getByRole("status", { name: "Loading dashboard data" })).toHaveCount(0, {
        timeout: 15_000,
      });
      await expectAccessibleAndContained(page);
    }

    expect(problems).toEqual([]);
  });

  test("shows a loading skeleton until dashboard data arrives", async ({ page }) => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(
      (url) => url.pathname === "/api/dashboard" && url.search === "",
      async (route) => {
        await gate;
        await route.continue();
      }
    );

    await page.goto("/", { waitUntil: "domcontentloaded" });
    const skeleton = page.getByRole("status", { name: "Loading dashboard data" });
    await expect(skeleton).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("main").getByText(/^(?:No .*|.* is empty)$/)).toHaveCount(0);

    release();
    await expect(skeleton).toHaveCount(0, { timeout: 15_000 });
  });

  test("a failed dashboard load shows a retryable error instead of empty data", async ({
    page,
  }) => {
    let fail = true;
    await page.route(
      (url) => url.pathname === "/api/dashboard" && url.search === "",
      async (route) => {
        if (fail && route.request().method() === "GET") {
          await route.fulfill({ status: 503, contentType: "application/json", body: "{}" });
          return;
        }
        await route.continue();
      }
    );

    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("Dashboard data unavailable")).toBeVisible({ timeout: 15_000 });

    fail = false;
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByText("Dashboard data unavailable")).toHaveCount(0, { timeout: 15_000 });
  });
});

test("404 page is accessible and contained", async ({ page }) => {
  const res = await page.goto("/this-route-does-not-exist", { waitUntil: "domcontentloaded" });
  expect(res?.status()).toBe(404);
  await expectAccessibleAndContained(page);
});
