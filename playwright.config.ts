import { defineConfig, devices } from "@playwright/test";

const port = process.env.E2E_PORT ?? "3100";
const baseURL = process.env.BASE_URL ?? `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 60_000,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : 2,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "desktop-chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 800 },
      },
    },
    {
      name: "mobile-chromium",
      use: {
        ...devices["Pixel 7"],
        viewport: { width: 375, height: 812 },
      },
    },
  ],
  webServer: process.env.BASE_URL
    ? undefined
    : {
        command: `pnpm exec next start -p ${port}`,
        url: `${baseURL}/api/health`,
        reuseExistingServer: false,
        timeout: 120_000,
        env: {
          // Test-only owner session for authenticated dashboard specs (tests/e2e/ask-ira.spec.ts).
          AUTH_SECRET: "e2e-auth-secret-for-playwright-only",
          DASHBOARD_ALLOWED_EMAILS: "owner@e2e.test",
          // `next start` also reads a local `.env`; blank (defined) values win over it, so a local
          // e2e run always uses the in-memory store and never touches production services.
          UPSTASH_REDIS_REST_URL: "",
          UPSTASH_REDIS_REST_TOKEN: "",
          QSTASH_TOKEN: "",
          WA_WORKER_URL: "",
          BRIDGE_SECRET: "",
          OPENROUTER_API_KEY: "",
          GROQ_API_KEY: "",
          GITHUB_TOKEN: "",
          SMTP_PASS: "",
          VAPID_PRIVATE_KEY: "",
        },
      },
});
