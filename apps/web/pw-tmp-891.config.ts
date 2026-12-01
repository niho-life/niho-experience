import { defineConfig, devices } from "@playwright/test";
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined;
const mobile = { ...devices["Pixel 5"], viewport: { width: 360, height: 780 }, launchOptions: { executablePath } };
const desktop = { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 900 }, launchOptions: { executablePath } };
export default defineConfig({
  testDir: "./e2e", testMatch: /host-publication-workspace\.spec\.ts/, workers: 1, retries: 0, reporter: "line", timeout: 90000,
  projects: [{ name: "desktop", use: desktop }, { name: "mobile-360", use: mobile }],
});
