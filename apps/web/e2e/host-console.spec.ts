import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// Runs against the second server (HOST_CONSOLE_ENABLED=true, mock mode); see playwright.config.ts.
const SESSION_COOKIE = "__Secure-niho_host_session";

async function signIn(page: Page, query = "") {
  await page.goto(`/host${query}`);
  await page.getByRole("link", { name: "Sign in to your host page" }).click();
  await page.waitForURL(/\/host\/(bookings|experiences|calendar|menu)(\?|$)/);
}

async function seriousViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  return results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

async function noHorizontalScroll(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

/** The header's menu button on PC (#837): the host's name, and inside it the provider switch and the person's own entries. */
const pcMenu = (page: Page) => page.getByRole("banner").locator("summary:visible");
/** The provider switch: a row of the header's menu on PC, the header's chip on phones. Only one is visible. */
const providerMenu = (page: Page) => pcMenu(page).or(page.getByRole("button", { name: /（ホストを切り替える）/ })).first();
async function openProviderSwitch(page: Page) {
  if (await pcMenu(page).count()) {
    await pcMenu(page).click();
    await page.getByRole("button", { name: /^ホストを切り替える|ホストを切り替える$/ }).click();
  } else await providerMenu(page).click();
}

/** The provider being shown, as the visible switch names it. */
async function expectProvider(page: Page, name: string) {
  await expect(providerMenu(page)).toHaveAccessibleName(new RegExp(name));
}

/** The person's own settings and sign-out live in the header's menu on PC and on メニュー on phones. */
async function openAccountMenu(page: Page) {
  const menu = pcMenu(page);
  if (await menu.count()) {
    await menu.click();
    return;
  }
  const providerId = new URL(page.url()).searchParams.get("providerId");
  await page.goto(providerId ? `/host/menu?providerId=${encodeURIComponent(providerId)}` : "/host/menu");
}

test("a host signs in from /host, switches provider, opens a section and signs out", async ({ page, context }) => {
  // /host stays the English public introduction: only the pages below it are private.
  expect((await page.goto("/host"))!.headers()["x-robots-tag"]).toBeUndefined();
  // The traveler page keeps its (preview) measurement.
  await expect.poll(() => page.evaluate(() => Array.isArray((window as Window & { __nihoEvents?: unknown[] }).__nihoEvents))).toBe(true);
  await expect(page.getByRole("link", { name: "Manage your experiences on NIHO" })).toHaveCount(0);

  await page.getByRole("link", { name: "Sign in to your host page" }).click();
  await page.waitForURL(/\/host\/bookings$/);
  await expect(page.getByRole("heading", { level: 1, name: "予約" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");

  // The console root has no analytics, no site chrome and nothing in browser storage.
  expect(await page.locator('script[src*="umami"]').count()).toBe(0);
  expect(await page.evaluate(() => "__nihoEvents" in window)).toBe(false);
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0]);
  await expect(page.getByText("Preview with sample data")).toHaveCount(0);
  const cookie = (await context.cookies()).find((c) => c.name === SESSION_COOKIE);
  expect(cookie).toMatchObject({ path: "/", httpOnly: true, secure: true, sameSite: "Lax" });

  const headers = (await page.goto("/host/home"))!.headers();
  expect(headers["cache-control"]).toContain("no-store");
  expect(headers["x-robots-tag"]).toContain("noindex");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);

  await expectProvider(page, "サンプルの台所");
  await openProviderSwitch(page);
  const studio = page.getByRole("link", { name: /サンプル工房/ });
  await expect(studio).toContainText("サンプル工房");
  await expect(studio).not.toContainText(/オーナー|スタッフ|編集者|閲覧者/);
  await studio.click();
  await page.waitForURL(/providerId=sample-provider-studio/);
  await page.waitForURL(/\/host\/experiences\?providerId=sample-provider-studio/);
  await expectProvider(page, "サンプル工房");

  const editorMenu = page.getByRole("navigation", { name: "ホストのメニュー" });
  await expect(editorMenu.getByRole("link", { name: "予約" })).toHaveCount(0);
  await expect(editorMenu.getByRole("link", { name: "売上" })).toHaveCount(0);
  await expect(editorMenu.getByRole("link", { name: "レビュー" })).toHaveCount(0);
  expect((await page.goto("/host/bookings?providerId=sample-provider-studio"))?.status()).toBe(404);
  await page.goto("/host/experiences?providerId=sample-provider-studio");
  await expect(page.getByRole("heading", { level: 1, name: "体験" })).toBeVisible();

  await openAccountMenu(page);
  await page.getByRole("button", { name: "ログアウト" }).click();
  await page.waitForURL(/\/host$/);
  await expect(page.getByRole("link", { name: "Sign in to your host page" })).toBeVisible();
  expect((await context.cookies()).some((c) => c.name === SESSION_COOKIE)).toBe(false);
  // The console's own sign-in page while the app is offered (#177; HOST_PWA_ENABLED on this server).
  await page.goto("/host/home");
  await expect(page).toHaveURL(/\/host\/launch$/);
});

test("an account without providers can ask about listing while registration is closed", async ({ page }) => {
  await signIn(page, "?mock=empty");
  await expect(page).toHaveURL(/\/host\/menu$/);
  await expect(page.getByRole("heading", { name: "メニュー" })).toBeVisible();
  await expect(page.getByRole("region", { name: "あなた" }).getByRole("link", { name: /^アカウント/ })).toHaveAttribute("href", "/host/account");
  await expect(page.getByRole("navigation", { name: "ホストのメニュー" }).getByRole("link")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "記事", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "ホストとして登録" })).toHaveCount(0);
});

test("/host?providerId= is carried through sign-in, and only a valid providerId", async ({ page }) => {
  await page.goto("/host?providerId=sample-provider-studio&next=https://example.test");
  await expect(page.getByRole("link", { name: "Sign in to your host page" })).toHaveAttribute("href", "/host/auth/login?providerId=sample-provider-studio");
  await page.getByRole("link", { name: "Sign in to your host page" }).click();
  await page.waitForURL("**/host/experiences?providerId=sample-provider-studio");
  await expectProvider(page, "サンプル工房");

  // Signed in: /host opens the console with that provider.
  await page.goto("/host?providerId=sample-provider-kitchen");
  await page.waitForURL("**/host/bookings?providerId=sample-provider-kitchen");
  await expectProvider(page, "サンプルの台所");

  await page.goto("/host/home?providerId=someone-else");
  await expect(page.locator("main").getByRole("alert")).toContainText("指定されたホストを開けませんでした");
});

test("an unusable providerId is not passed to the login", async ({ page }) => {
  await page.goto("/host?providerId=../../admin");
  await expect(page.getByRole("link", { name: "Sign in to your host page" })).toHaveAttribute("href", "/host/auth/login");
});

test("an expired ID token is refreshed once by the browser before the page shows", async ({ page }) => {
  const refreshes: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/host/auth/refresh") refreshes.push(request.method());
  });
  await page.goto("/host/auth/mock-login?expired=1");
  await expect(page.getByRole("heading", { level: 1, name: "予約" })).toBeVisible();
  expect(refreshes).toEqual(["POST"]);
});

test("the browser relay exposes only the read-only identity endpoint; provider APIs stay server-side", async ({ page }) => {
  await signIn(page);
  const result = await page.evaluate(async () => {
    const list = await fetch("/host/api/experience-providers");
    const other = await fetch("/host/api/users");
    const me = await fetch("/host/api/auth/me");
    const change = await fetch("/host/api/experience-providers", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    return { list: list.status, other: other.status, me: me.status, change: change.status, cache: list.headers.get("cache-control") };
  });
  expect(result).toEqual({ list: 404, other: 404, me: 200, change: 404, cache: expect.stringContaining("no-store") });
  const crossSite = await page.request.post("/host/api/experience-providers", { headers: { origin: "https://evil.example.test" }, data: {} });
  expect(crossSite.status()).toBe(404);
});

test("signed-out visitors cannot open the console", async ({ page }) => {
  await page.goto("/host/home");
  await expect(page).toHaveURL(/\/host\/launch$/);
  await expect(page.getByRole("link", { name: "NIHO でログイン" })).toBeVisible();
  const missing = await page.goto("/host/no-such-page");
  expect(missing?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "ページが見つかりません" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
});

test("login errors explain what happened and offer to try again", async ({ page }) => {
  await page.goto("/host/auth/callback?code=x&state=yyyyyyyyyyyyyyyyyyyyyyyy");
  await expect(page).toHaveURL(/\/host\/auth\/error\?reason=expired$/);
  await expect(page.locator("main").getByRole("alert")).toContainText("時間切れ");
  await expect(page.getByRole("link", { name: "もう一度ログイン" })).toHaveAttribute("href", "/host/auth/login");
});

test("keyboard users can skip to content and switch providers", async ({ page }) => {
  await signIn(page);
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "本文へ移動" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();
  const switcher = providerMenu(page);
  await switcher.focus();
  await page.keyboard.press("Enter");
  if (await pcMenu(page).count()) {
    // PC: the switch is the first row of the header's menu.
    await page.getByRole("button", { name: /ホストを切り替える$/ }).focus();
    await page.keyboard.press("Enter");
  }
  const studio = page.getByRole("link", { name: /サンプル工房/ });
  await expect(studio).toBeVisible();
  await studio.focus();
  await page.keyboard.press("Enter");
  await page.waitForURL(/providerId=sample-provider-studio/);
  await expectProvider(page, "サンプル工房");
});

test("host pages have no serious accessibility violations and fit the screen", async ({ page }) => {
  await page.goto("/host");
  expect(await seriousViolations(page)).toEqual([]);
  await signIn(page);
  for (const path of ["/host/home", "/host/experiences"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await seriousViolations(page), path).toEqual([]);
    expect(await noHorizontalScroll(page), path).toBeLessThanOrEqual(0);
  }
  const summary = pcMenu(page);
  if (await summary.count()) {
    await summary.click();
    expect(await seriousViolations(page), "menu open").toEqual([]);
    await page.keyboard.press("Escape");
    await expect(summary).toBeFocused();
    await expect(page.getByRole("link", { name: "アカウント", exact: true })).toHaveCount(0);
  }
  await page.goto("/host/auth/error?reason=state");
  expect(await seriousViolations(page), "login error").toEqual([]);
});

test.describe("320px narrow phone", () => {
  test.use({ viewport: { width: 320, height: 640 } });
  test.beforeEach(({}, testInfo) => test.skip(testInfo.project.name !== "host-mobile-360"));

  test("the console frame and its menus fit", async ({ page }) => {
    await signIn(page);
    expect(await noHorizontalScroll(page)).toBeLessThanOrEqual(0);
    for (const label of ["予約", "カレンダー", "体験", "メッセージ", "メニュー"]) {
      const box = await page.getByRole("navigation", { name: "ホストのメニュー" }).getByRole("link", { name: label }).boundingBox();
      expect(box && box.x >= 0 && box.x + box.width <= 320, label).toBe(true);
    }
    // The compact provider mark stays inside the header row.
    const chip = await providerMenu(page).boundingBox();
    expect(chip && chip.x >= 0 && chip.x + chip.width <= 320, "provider mark").toBe(true);
    await page.getByRole("navigation", { name: "ホストのメニュー" }).getByRole("link", { name: "メニュー" }).click();
    await page.getByRole("link", { name: /^アカウント/ }).click();
    await page.getByRole("link", { name: "メニューへ戻る" }).click();
    const logout = await page.getByRole("button", { name: "ログアウト" }).boundingBox();
    expect(logout && logout.x >= 0 && logout.x + logout.width <= 320).toBe(true);
    expect(await noHorizontalScroll(page)).toBeLessThanOrEqual(0);
  });
});
