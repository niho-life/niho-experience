import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3100);
// A second server with the host console on (#86); the first keeps today's /host (console off).
const HOST_PORT = Number(process.env.E2E_HOST_PORT ?? 3101);
const ADMIN_READ_PORT = Number(process.env.E2E_ADMIN_READ_PORT ?? 3102);
const ADMIN_CASE_PORT = Number(process.env.E2E_ADMIN_CASE_PORT ?? 3103);
const FEE_SUMMARY_PORT = Number(process.env.E2E_FEE_SUMMARY_PORT ?? 3104);
// A server with the NIHO account login on (Epic #591): the host's entrance is one 「NIHO アカウントでログイン」 button, so the
// other host specs (which click 「NIHO でログイン」) keep the second server.
const NIHO_LOGIN_PORT = Number(process.env.E2E_NIHO_LOGIN_PORT ?? 3105);
// A server with travelers' accounts on (Epic #591, #597): the English log in page and the account page of the preview.
const TRAVELER_PORT = Number(process.env.E2E_TRAVELER_PORT ?? 3106);
// The host console and its preview tests run against the second server.
const HOST_CONSOLE_SPEC = /(host-(console|screens|editor|editor-english|bookings|ota-bookings|sales|analytics|messages|session|reviews|settings(?:-navigation)?|seller-disclosure|support|standalone-translate|pwa|embed|account-name)|admin-support)\.spec\.ts/;
const SEPARATE_PREVIEW_SPEC = /(assisted-launch|provider-operations|host-bookings-unified|host-calendar|host-airbnb-google-setup|admin-channel-workspace|write-ui)\.spec\.ts/;
const ADMIN_READ_SPEC = /admin-http-read\.spec\.ts/;
const ADMIN_CASE_SPEC = /admin-(support-case|operations|site-bookings|operators|providers)\.spec\.ts/;
// サイト予約 (#121/#128) and 運営者 (#542) also at 320px, on the same server.
const ADMIN_SITE_BOOKINGS_SPEC = /admin-(site-bookings|operators|providers)\.spec\.ts/;
const FEE_SUMMARY_SPEC = /(admin|host)-fee-summary\.spec\.ts/;
const NIHO_LOGIN_SPEC = /host-niho-login\.spec\.ts/;
// 分析の数え始め (#945) shares that server: it runs with EXPERIENCE_TRAVELER_METRICS_ENABLED too.
const TRAVELER_SPEC = /traveler-(account|metrics)\.spec\.ts/;
// Synthetic guide drafts (docs/content/guides.md), shown on the first server only. An absolute path, as the setting requires.
const GUIDE_DRAFTS_DIR = fileURLToPath(new URL("./e2e/fixtures/guide-drafts", import.meta.url));
// Cloud sandboxes ship a pre-installed Chromium; CI installs the matching one.
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined;
const serverEnv = { HOSTNAME: "127.0.0.1", EXPERIENCE_API_MODE: "mock", EXPERIENCE_PUBLIC_API_VERSION: "1.2", SITE_INDEXING: "block", NEXT_TELEMETRY_DISABLED: "1" };
const mobile = { ...devices["Pixel 5"], viewport: { width: 360, height: 780 }, launchOptions: { executablePath } };
const mobile320 = { ...devices["Pixel 5"], viewport: { width: 320, height: 720 }, launchOptions: { executablePath } };
const desktop = { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 900 }, launchOptions: { executablePath } };
const hostBaseURL = `http://127.0.0.1:${HOST_PORT}`;
// The second server offers the console as an app (#177), so its pages register /host/sw.js. Only host-pwa.spec.ts
// lets it register: a worker answering page loads would sit between the other specs and their page.route stubs.
const hostUse = { baseURL: hostBaseURL, serviceWorkers: "block" as const };
const adminReadBaseURL = `http://127.0.0.1:${ADMIN_READ_PORT}`;
const adminCaseBaseURL = `http://127.0.0.1:${ADMIN_CASE_PORT}`;
const feeSummaryBaseURL = `http://127.0.0.1:${FEE_SUMMARY_PORT}`;
const nihoLoginBaseURL = `http://127.0.0.1:${NIHO_LOGIN_PORT}`;
const travelerBaseURL = `http://127.0.0.1:${TRAVELER_PORT}`;

export default defineConfig({
  testDir: "./e2e",
  // Assisted launch uses its one-server config; the default matrix starts five unrelated servers.
  testIgnore: SEPARATE_PREVIEW_SPEC,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "retain-on-failure",
    launchOptions: { executablePath },
  },
  projects: [
    { name: "mobile-360", testIgnore: [SEPARATE_PREVIEW_SPEC, HOST_CONSOLE_SPEC, ADMIN_READ_SPEC, ADMIN_CASE_SPEC, FEE_SUMMARY_SPEC, NIHO_LOGIN_SPEC, TRAVELER_SPEC], use: mobile },
    { name: "desktop", testIgnore: [SEPARATE_PREVIEW_SPEC, HOST_CONSOLE_SPEC, ADMIN_READ_SPEC, ADMIN_CASE_SPEC, FEE_SUMMARY_SPEC, NIHO_LOGIN_SPEC, TRAVELER_SPEC], use: desktop },
    { name: "host-mobile-360", testMatch: HOST_CONSOLE_SPEC, testIgnore: [SEPARATE_PREVIEW_SPEC, ADMIN_CASE_SPEC], use: { ...mobile, ...hostUse } },
    { name: "host-support-mobile-320", testMatch: /host-support\.spec\.ts/, testIgnore: SEPARATE_PREVIEW_SPEC, use: { ...mobile320, ...hostUse } },
    { name: "host-desktop", testMatch: HOST_CONSOLE_SPEC, testIgnore: [SEPARATE_PREVIEW_SPEC, ADMIN_CASE_SPEC], use: { ...desktop, ...hostUse } },
    { name: "host-niho-login-mobile-360", testMatch: NIHO_LOGIN_SPEC, testIgnore: SEPARATE_PREVIEW_SPEC, use: { ...mobile, baseURL: nihoLoginBaseURL, serviceWorkers: "block" as const } },
    { name: "host-niho-login-desktop", testMatch: NIHO_LOGIN_SPEC, testIgnore: SEPARATE_PREVIEW_SPEC, use: { ...desktop, baseURL: nihoLoginBaseURL, serviceWorkers: "block" as const } },
    { name: "traveler-account-mobile-320", testMatch: TRAVELER_SPEC, testIgnore: SEPARATE_PREVIEW_SPEC, use: { ...mobile320, baseURL: travelerBaseURL, serviceWorkers: "block" as const } },
    { name: "traveler-account-mobile-360", testMatch: TRAVELER_SPEC, testIgnore: SEPARATE_PREVIEW_SPEC, use: { ...mobile, baseURL: travelerBaseURL, serviceWorkers: "block" as const } },
    { name: "traveler-account-desktop", testMatch: TRAVELER_SPEC, testIgnore: SEPARATE_PREVIEW_SPEC, use: { ...desktop, baseURL: travelerBaseURL, serviceWorkers: "block" as const } },
    { name: "admin-read-mobile-360", testMatch: ADMIN_READ_SPEC, testIgnore: [SEPARATE_PREVIEW_SPEC, ADMIN_CASE_SPEC], use: { ...mobile, baseURL: adminReadBaseURL } },
    { name: "admin-read-desktop", testMatch: ADMIN_READ_SPEC, testIgnore: [SEPARATE_PREVIEW_SPEC, ADMIN_CASE_SPEC], use: { ...desktop, baseURL: adminReadBaseURL } },
    { name: "admin-case-mobile-360", testMatch: ADMIN_CASE_SPEC, testIgnore: SEPARATE_PREVIEW_SPEC, use: { ...mobile, baseURL: adminCaseBaseURL } },
    { name: "admin-case-desktop", testMatch: ADMIN_CASE_SPEC, testIgnore: SEPARATE_PREVIEW_SPEC, use: { ...desktop, baseURL: adminCaseBaseURL } },
    { name: "admin-site-bookings-mobile-320", testMatch: ADMIN_SITE_BOOKINGS_SPEC, testIgnore: SEPARATE_PREVIEW_SPEC, use: { ...mobile320, baseURL: adminCaseBaseURL } },
    { name: "fee-summary-mobile-360", testMatch: FEE_SUMMARY_SPEC, testIgnore: SEPARATE_PREVIEW_SPEC, use: { ...mobile, baseURL: feeSummaryBaseURL } },
    { name: "fee-summary-desktop", testMatch: FEE_SUMMARY_SPEC, testIgnore: SEPARATE_PREVIEW_SPEC, use: { ...desktop, baseURL: feeSummaryBaseURL } },
  ],
  webServer: [
    {
      command: "sh scripts/start-standalone.sh",
      url: `http://127.0.0.1:${PORT}/experiences`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: { ...serverEnv, PORT: String(PORT), GUIDE_DRAFTS_DIR, EXPERIENCE_GROUP_INQUIRY_PREVIEW_ENABLED: "true", HOST_PILOT_CONTACT_URL: "https://example.test/host-contact" },
    },
    {
      command: "sh scripts/start-standalone.sh",
      url: `${hostBaseURL}/host`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      // SITE_URL is this server's origin: the console's same-origin check compares against it.
      // MOCK_CATALOG=pilot, as in the mock preview deployment: the console's experiences are the
      // pilot listings, so their public experience pages open here too.
      env: { ...serverEnv, PORT: String(HOST_PORT), HOST_CONSOLE_ENABLED: "true", HOST_PWA_ENABLED: "true", HOST_PUSH_ENABLED: "true", HOST_SUPPORT_SETTINGS_PREVIEW_ENABLED: "true", ADMIN_SUPPORT_CONSOLE_ENABLED: "true", EXPERIENCE_EMBED_ENABLED: "true", SITE_URL: hostBaseURL, MOCK_CATALOG: "pilot" },
    },
    {
      command: "sh scripts/start-standalone.sh",
      url: `${adminReadBaseURL}/admin`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: { ...serverEnv, PORT: String(ADMIN_READ_PORT), ADMIN_SUPPORT_CONSOLE_ENABLED: "true", ADMIN_SUPPORT_READ_PREVIEW_ENABLED: "true", SITE_URL: adminReadBaseURL },
    },
    {
      command: "sh scripts/start-standalone.sh",
      url: `${adminCaseBaseURL}/admin`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: { ...serverEnv, PORT: String(ADMIN_CASE_PORT), ADMIN_SUPPORT_CONSOLE_ENABLED: "true", ADMIN_SUPPORT_READ_PREVIEW_ENABLED: "true", ADMIN_SUPPORT_CASE_PREVIEW_ENABLED: "true", ADMIN_OPERATIONS_PREVIEW_ENABLED: "true", ADMIN_SITE_BOOKINGS_PREVIEW_ENABLED: "true", ADMIN_PRODUCT_OPERATORS_PREVIEW_ENABLED: "true", ADMIN_PRODUCT_WORKSPACES_PREVIEW_ENABLED: "true", SITE_URL: adminCaseBaseURL },
    },
    {
      command: "sh scripts/start-standalone.sh",
      url: `${feeSummaryBaseURL}/admin`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: { ...serverEnv, PORT: String(FEE_SUMMARY_PORT), HOST_CONSOLE_ENABLED: "true", ADMIN_SUPPORT_CONSOLE_ENABLED: "true", ADMIN_SUPPORT_READ_PREVIEW_ENABLED: "true", EXPERIENCE_FEE_SUMMARY_PREVIEW_ENABLED: "true", SITE_URL: feeSummaryBaseURL },
    },
    {
      command: "sh scripts/start-standalone.sh",
      url: `${nihoLoginBaseURL}/host`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: { ...serverEnv, PORT: String(NIHO_LOGIN_PORT), HOST_CONSOLE_ENABLED: "true", EXPERIENCE_HOST_NIHO_LOGIN_ENABLED: "true", SITE_URL: nihoLoginBaseURL, MOCK_CATALOG: "pilot" },
    },
    {
      command: "sh scripts/start-standalone.sh",
      url: `${travelerBaseURL}/account/sign-in`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: { ...serverEnv, PORT: String(TRAVELER_PORT), EXPERIENCE_TRAVELER_ACCOUNTS_ENABLED: "true", EXPERIENCE_TRAVELER_METRICS_ENABLED: "true", SITE_URL: travelerBaseURL, MOCK_CATALOG: "pilot" },
    },
  ],
});
