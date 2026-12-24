import { defineConfig, devices } from "@playwright/test";

// The real screens, the real Go API and a real local PostgreSQL. Only Supabase Auth and
// email are faked (backend/cmd/server/fullstack_serve_test.go). Run with:
//   npx playwright test -c playwright.live.config.ts
const APP_URL = "http://localhost:3105";
const API_URL = "http://127.0.0.1:8090";

export default defineConfig({
  testDir: "./e2e-live",
  outputDir: "./test-results/playwright-live",
  globalTeardown: "./e2e-live/teardown.ts",
  timeout: 90_000,
  expect: { timeout: 20_000 },
  workers: 1,
  retries: 0,
  reporter: "list",
  use: { baseURL: APP_URL, trace: "retain-on-failure" },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], channel: "chrome" },
    },
  ],
  webServer: [
    {
      command: "go test ./cmd/server -count=1 -timeout 30m -run TestFullStackServe",
      cwd: "../backend",
      url: `${API_URL}/healthz`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        FULLSTACK_ADDR: "127.0.0.1:8090",
        FULLSTACK_APP_URL: APP_URL,
        TEST_PG_ADMIN_URL:
          process.env.TEST_PG_ADMIN_URL ??
          "postgres://postgres@localhost:5432/postgres?sslmode=disable",
      },
    },
    {
      command: "npm run dev -- --port 3105",
      url: `${APP_URL}/login`,
      reuseExistingServer: false,
      timeout: 120_000,
      // Process values win over .env.local, so a real project is never contacted.
      env: {
        NEXT_PUBLIC_API_BASE_URL: API_URL,
        NEXT_PUBLIC_SUPABASE_URL: API_URL,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "local-test-key",
        NEXT_PUBLIC_TURNSTILE_SITE_KEY: "",
      },
    },
  ],
});
