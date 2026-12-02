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
  // The console keeps the chosen host (#964): メニュー opens for it.
  await page.goto("/host/menu");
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
  // The switch keeps the host chosen in a cookie, and the address does not carry it (#964).
  await page.waitForURL(/\/host\/experiences$/);
  await expectProvider(page, "サンプル工房");
  expect((await context.cookies()).find((c) => c.name === "niho_host_provider")).toMatchObject({ value: "sample-provider-studio", path: "/host", httpOnly: true, secure: true, sameSite: "Lax" });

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
  await expect(page.getByRole("region", { name: "あなた" }).getByRole("link", { name: /アカウント$/ })).toHaveAttribute("href", "/host/account");
  await expect(page.getByRole("navigation", { name: "ホストのメニュー" }).getByRole("link")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "記事", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "ホストとして登録" })).toHaveCount(0);
});

test("/host?providerId= is carried through sign-in into the chosen host, and only a valid providerId", async ({ page }) => {
  await page.goto("/host?providerId=sample-provider-studio&next=https://example.test");
  await expect(page.getByRole("link", { name: "Sign in to your host page" })).toHaveAttribute("href", "/host/auth/login?providerId=sample-provider-studio");
  await page.getByRole("link", { name: "Sign in to your host page" }).click();
  await page.waitForURL(/\/host\/experiences$/);
  await expectProvider(page, "サンプル工房");

  // Signed in: /host opens the console with that provider.
  await page.goto("/host?providerId=sample-provider-kitchen");
  await page.waitForURL(/\/host\/bookings$/);
  await expectProvider(page, "サンプルの台所");

  // A host this account cannot open is not shown: the console stays on the host chosen so far, and says so (#964).
  await page.goto("/host/home?providerId=someone-else");
  await page.waitForURL(/\/host\/bookings$/);
  await expectProvider(page, "サンプルの台所");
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
  await page.waitForURL(/\/host\/experiences$/);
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
    await expect(page.getByRole("link", { name: /アカウント$/ })).toHaveCount(0);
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
    await page.getByRole("link", { name: /アカウント$/ }).click();
    await page.getByRole("link", { name: "メニューへ戻る" }).click();
    const logout = await page.getByRole("button", { name: "ログアウト" }).boundingBox();
    expect(logout && logout.x >= 0 && logout.x + logout.width <= 320).toBe(true);
    expect(await noHorizontalScroll(page)).toBeLessThanOrEqual(0);
  });
});

/*
 * The host stays chosen without the address (#964): a cookie keeps it, the console's links name no host, an old link's
 * `?providerId=` is taken into the cookie and dropped from the address, and each tab acts on the host it shows.
 */
test.describe("the host stays chosen, out of the address (#964)", () => {
  const dock = (page: Page) => page.getByRole("navigation", { name: "ホストのメニュー" });
  /**
   * The console's own page links on screen that name a host (the host switch, shut, has none on screen). A link to カレンダー for an
   * experience names its host on purpose (the calendar never guesses it); the address it opens does not.
   */
  const pageLinksNamingHost = (page: Page) => page.locator("a[href^='/host/']").evaluateAll((links) => links
    .map((link) => link.getAttribute("href") ?? "")
    .filter((href) => href.includes("providerId=") && !/^\/host\/(api|auth|calendar\/)/.test(href) && !/^\/host\/calendar\?providerId=[^&]+&experience=/.test(href)));
  const named = (page: Page) => new URL(page.url()).searchParams.has("providerId");

  test("one host: no page's address or link names it, wherever the host goes", async ({ page }) => {
    await signIn(page, "?mock=payments-pending");
    expect(named(page)).toBe(false);
    const count = await dock(page).getByRole("link").count();
    expect(count).toBeGreaterThan(2);
    for (let index = 0; index < count; index++) {
      const link = dock(page).getByRole("link").nth(index);
      const href = (await link.getAttribute("href"))!;
      expect(href, href).not.toContain("providerId");
      await link.click();
      await page.waitForURL((url) => url.pathname === href.split("?")[0]);
      await expect(page.locator("main")).toBeVisible();
      expect(named(page), href).toBe(false);
      expect(await pageLinksNamingHost(page), href).toEqual([]);
    }
    // アカウント lists each host (closing one leads to that host's screens): those rows name their host on purpose, and the
    // address still does not.
    await page.goto("/host/account");
    expect(named(page)).toBe(false);
  });

  test("two hosts: after the switch every page is that host's, and no address names it", async ({ page }) => {
    await signIn(page);
    await expectProvider(page, "サンプルの台所");
    await openProviderSwitch(page);
    await page.getByRole("link", { name: /サンプル工房/ }).click();
    await page.waitForURL(/\/host\/experiences$/);
    await expectProvider(page, "サンプル工房");
    await dock(page).getByRole("link", { name: "カレンダー", exact: true }).click();
    await page.waitForURL(/\/host\/calendar$/);
    await expectProvider(page, "サンプル工房");
    expect(await pageLinksNamingHost(page)).toEqual([]);
    // A page opened afresh is still that host's.
    await page.goto("/host/experiences");
    await expectProvider(page, "サンプル工房");
    // And back.
    await openProviderSwitch(page);
    await page.getByRole("link", { name: /サンプルの台所/ }).click();
    await page.waitForURL(/\/host\/experiences$/);
    await expectProvider(page, "サンプルの台所");
  });

  test("an old link with ?providerId= opens that host and leaves only the rest of the address", async ({ page, context }) => {
    await signIn(page);
    await page.goto("/host/calendar?providerId=sample-provider-studio&view=month");
    await expect(page).toHaveURL(/\/host\/calendar\?view=month$/);
    await expectProvider(page, "サンプル工房");
    expect((await context.cookies()).find((cookie) => cookie.name === "niho_host_provider")?.value).toBe("sample-provider-studio");
    // An empty one is only taken out.
    await page.goto("/host/calendar?providerId=&view=week");
    await expect(page).toHaveURL(/\/host\/calendar\?view=week$/);
    await expectProvider(page, "サンプル工房");
  });

  test("links to hosts this account cannot open, one after another, do not lose the host chosen so far, and say so only there", async ({ page }) => {
    const writtenBack = () => page.waitForResponse((response) => response.url().endsWith("/host/api/chosen-provider") && response.request().method() === "POST");
    await signIn(page);
    let wrote = writtenBack();
    await page.goto("/host/menu?providerId=sample-provider-studio");
    expect((await wrote).status()).toBe(204);
    await expectProvider(page, "サンプル工房");
    for (const stranger of ["someone-else", "someone-else-too"]) {
      wrote = writtenBack();
      await page.goto(`/host/menu?providerId=${stranger}`);
      await expect(page).toHaveURL(/\/host\/menu$/);
      await expectProvider(page, "サンプル工房");
      await expect(page.locator("main"), stranger).toContainText("指定されたホストを開けませんでした");
      await expect(page.locator("main")).not.toContainText(stranger);
      // The page wrote the host it opened back, checked: the studio stays chosen.
      expect((await wrote).status()).toBe(204);
    }
    // The next page stays on the studio, without the notice.
    await page.goto("/host/menu");
    await expectProvider(page, "サンプル工房");
    await expect(page.locator("main")).not.toContainText("指定されたホストを開けませんでした");
  });

  test("a sign-in as another account does not open the host the last one chose, and a logout forgets it", async ({ page, context }) => {
    await signIn(page);
    await page.goto("/host/menu?providerId=sample-provider-studio");
    await expectProvider(page, "サンプル工房");
    // Another account on this browser (one host, the garden): the studio is not theirs, so their own host opens.
    await page.goto("/host/auth/mock-login?mock=payments-pending");
    await page.waitForURL(/\/host\/(bookings|experiences|calendar|menu)(\?|$)/);
    await page.goto("/host/menu");
    await expect(page.locator("main")).toContainText("サンプルの庭");
    await expect(page.locator("main")).not.toContainText("サンプル工房");
    await page.locator("main").getByRole("button", { name: "ログアウト" }).click();
    await page.waitForURL(/\/host(\/launch)?$/);
    expect((await context.cookies()).filter((cookie) => cookie.name.startsWith("niho_host_provider"))).toEqual([]);
  });

  test("a tab that was not drawn again: its next page has the frame of the host that page is for (#964)", async ({ page, context }) => {
    await signIn(page);
    await expectProvider(page, "サンプルの台所");
    // Another tab chooses the studio and is closed at once (before it has said anything to this one).
    const other = await context.newPage();
    await other.goto("/host/menu?providerId=sample-provider-studio");
    await other.close();
    await expectProvider(page, "サンプルの台所");
    await dock(page).getByRole("link", { name: "体験", exact: true }).click();
    await page.waitForURL(/\/host\/experiences$/);
    await expectProvider(page, "サンプル工房");
    await expect(dock(page).getByRole("link", { name: "予約", exact: true })).toHaveCount(0);
    // Back: the page this tab drew before (the kitchen's), with the kitchen's frame; forward: the studio's again.
    await page.goBack();
    await page.waitForURL(/\/host\/bookings$/);
    await expectProvider(page, "サンプルの台所");
    await page.goForward();
    await page.waitForURL(/\/host\/experiences$/);
    await expectProvider(page, "サンプル工房");
  });

  test("a link inside the console that names a host opens that host, frame and all (a client navigation to ?providerId=)", async ({ page, context }) => {
    // The office's list of 支援設定 (open in this preview) links each host; the studio's role (an editor) goes on to 設定, naming the studio.
    await page.route("**/host/api/support-settings**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/host/api/support-settings") return route.fulfill({ json: { hosts: [{ kind: "EXPERIENCE_PROVIDER", id: "sample-provider-studio", displayName: "サンプル工房" }], limit: 100, truncated: false } });
      return route.fulfill({ status: 404, json: { error: "not_found" } });
    });
    await signIn(page);
    await expectProvider(page, "サンプルの台所");
    await page.goto("/host/support");
    await page.getByRole("link", { name: /サンプル工房/ }).click();
    await page.waitForURL(/\/host\/(settings|profile)$/);
    await expect(page.locator("main")).toContainText("サンプル工房");
    expect((await context.cookies()).find((cookie) => cookie.name === "niho_host_provider")?.value).toBe("sample-provider-studio");
    await page.goto("/host/menu");
    await expectProvider(page, "サンプル工房");
  });

  test("two tabs: each names the host it shows to the API, and its next page follows the other tab's choice", async ({ page, context }) => {
    await signIn(page);
    await expectProvider(page, "サンプルの台所");
    const other = await context.newPage();
    await other.goto("/host/menu?providerId=sample-provider-studio");
    await expect(other).toHaveURL(/\/host\/menu$/);
    await expectProvider(other, "サンプル工房");

    // This tab still shows the kitchen and acts on it: its calls name it, whatever the cookie says now.
    await expectProvider(page, "サンプルの台所");
    const badges = page.waitForRequest((request) => request.url().includes("/host/api/badges"));
    await page.evaluate(() => window.dispatchEvent(new Event("host-badges-refresh")));
    expect(new URL((await badges).url()).searchParams.get("providerId")).toBe("sample-provider-kitchen");

    // Its next page is the host the other tab chose, and so is its header.
    await dock(page).getByRole("link", { name: "体験", exact: true }).click();
    await page.waitForURL(/\/host\/experiences$/);
    await expectProvider(page, "サンプル工房");
    await other.close();
  });

  test("two tabs: a write is for the host its tab shows (PC: the analytics share link)", async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== "host-desktop", "The header names the host on every PC page.");
    await signIn(page);
    await page.goto("/host/analytics");
    await expectProvider(page, "サンプルの台所");
    const other = await context.newPage();
    await other.goto("/host/menu?providerId=sample-provider-studio");
    await expectProvider(other, "サンプル工房");
    await other.close();

    const sent: string[] = [];
    await page.route("**/host/api/analytics/share-links?**", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      sent.push(route.request().url());
      await route.fulfill({ status: 503, json: { error: "unavailable" } });
    });
    await page.getByRole("region", { name: "共有リンク", exact: true }).getByRole("button", { name: "リンクを作る" }).click();
    const dialog = page.getByRole("dialog", { name: "共有リンクを作る" });
    await dialog.getByLabel("置き場所").fill("e2e two tabs");
    await dialog.getByRole("button", { name: "リンクを作る" }).click();
    await expect.poll(() => sent.length).toBe(1);
    expect(new URL(sent[0]!).searchParams.get("providerId")).toBe("sample-provider-kitchen");
    await expectProvider(page, "サンプルの台所");
  });
});
