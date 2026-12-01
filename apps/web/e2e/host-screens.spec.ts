import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { japaneseHeadingsOutsideW6, japaneseTextOutsideNihoSans, japaneseTextOutsideWeightScale } from "./support/japanese-type";

// The console screens (#84 / #88) on synthetic data. Runs against the second server
// (HOST_CONSOLE_ENABLED=true, mock mode; see playwright.config.ts): the mock sign-in
// makes a session for the synthetic NIHO, and nothing here talks to NIHO.

const CONSOLE_PAGES = ["/host/menu", "/host/experiences", "/host/experiences/community-dinner", "/host/calendar", "/host/bookings", "/host/messages", "/host/reviews", "/host/sales", "/host/members", "/host/settings", "/host/account"];
const PREVIEW_NOTE = "プレビュー（合成データ）· 体験・予約・売上・口座は架空で、保存されません";

/** The header's daily screens (PC) and the bottom tabs (phones) share one name; only the one for the width is exposed. */
const menu = (page: Page) => page.getByRole("navigation", { name: "ホストのメニュー" });
/** The header's menu button on PC (#837): the host's name; its panel holds 売上・レビュー・記事・設定 and the person's entries. */
const headerMenu = (page: Page) => page.getByRole("banner").locator("summary:visible");
/** 設定 is in the header's menu on PC and on メニュー on phones. */
async function openSettings(page: Page) {
  if (await headerMenu(page).count()) {
    await headerMenu(page).click();
    await page.getByRole("banner").getByRole("link", { name: "設定", exact: true }).click();
  } else {
    await menu(page).getByRole("link", { name: "メニュー" }).click();
    await page.getByRole("link", { name: "設定", exact: true }).click();
  }
}
const isDesktop = (projectName: string) => projectName === "host-desktop";
/** From lg 設定 moves on to its first item that reads nothing from outside (#844); wait for that before looking at the page. */
async function settle(page: Page, path: string, projectName: string) {
  if (path === "/host/settings" && isDesktop(projectName)) await page.waitForURL(/\/host\/profile\?providerId=/);
}
const overflowX = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function signIn(page: Page, query = "") {
  await page.goto(`/host/auth/mock-login${query}`);
  await page.waitForURL(/\/host\/(bookings|experiences|calendar|menu)(\?|$)/);
}

test("/host/home redirects to the first screen and menu owns reviews and sales", async ({ page }) => {
  await signIn(page);
  await expect(page).toHaveURL(/\/host\/bookings$/);
  await expect(page.getByRole("heading", { level: 1, name: "予約" })).toBeVisible();
  await page.goto("/host/menu");
  await expect(page.getByRole("heading", { level: 1, name: "メニュー" })).toBeAttached();
  await expect(page.getByRole("main").getByRole("link", { name: "売上", exact: true })).toHaveAttribute("href", "/host/sales");
  await expect(page.getByRole("main").getByRole("link", { name: /レビュー/ })).toHaveAttribute("href", "/host/reviews");
  await expect(page.getByRole("note")).toHaveText(PREVIEW_NOTE);
});

test("ホストの上部ヘッダーとスマホのメニューが画面幅に収まる", async ({ page }, testInfo) => {
  await signIn(page);
  if (isDesktop(testInfo.project.name)) {
    const operations = page.getByRole("region", { name: "運営" });
    for (const width of [768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/host/settings");
      await expect(menu(page).getByRole("link")).toHaveText(["予約", "カレンダー", "体験", "メッセージ"]);
      await expect(page.getByRole("banner").getByRole("link", { name: "メニュー" })).toHaveCount(0);
      const header = (await page.getByRole("banner").boundingBox())!;
      expect(header.height, `${width}px header`).toBe(72);
      expect(await page.getByRole("banner").evaluate((element) => element.scrollWidth - element.clientWidth), `${width}px header row`).toBe(0);
      if (width < 1024) {
        const cards = await operations.getByRole("link").all();
        const boxes = await Promise.all(cards.map((card) => card.boundingBox()));
        expect(new Set(boxes.map((box) => box?.x)).size, `${width}px`).toBe(3);
      } else {
        // From lg (#844) the cards give way to the two panes: the left list is 設定's index, and the overview moves on to the first item that reads nothing from outside.
        await page.waitForURL(/\/host\/profile\?providerId=sample-provider-kitchen$/);
        const list = page.getByRole("navigation", { name: "設定の項目", exact: true });
        await expect(list, `${width}px list`).toBeVisible();
        await expect(list.getByRole("link").first(), `${width}px first item`).toBeVisible();
        await expect(list.locator('[aria-current="page"]'), `${width}px chosen once`).toHaveCount(1);
        await expect(list.getByRole("link", { name: "プロフィール", exact: true }), `${width}px first item chosen`).toHaveAttribute("aria-current", "page");
      }
      expect(await overflowX(page), `${width}px`).toBe(0);
    }
    // Another item is marked once in the list too, and the two panes fit.
    for (const width of [1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/host/settings?section=notifications");
      await expect(page.getByRole("navigation", { name: "設定の項目", exact: true }).locator('[aria-current="page"]'), `${width}px chosen`).toHaveCount(1);
      expect(await overflowX(page), `${width}px chosen`).toBe(0);
    }
  } else {
    await page.goto("/host/menu");
    const personal = page.getByRole("region", { name: "あなた" });
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 780 });
      await expect(personal.getByRole("link")).toHaveCount(4);
      await expect(page.getByRole("button", { name: "ログアウト" })).toHaveCount(1);
      expect(await personal.getByRole("link", { name: "体験サイトを見る" }).evaluate((link) => getComputedStyle(link).position)).not.toBe("fixed");
      expect(await overflowX(page), `${width}px`).toBe(0);
    }
  }
});

test("console links carry ?providerId=, and each provider has its own data", async ({ page }, testInfo) => {
  await signIn(page, "?providerId=sample-provider-studio");
  await expect(page).toHaveURL(/\/host\/experiences\?providerId=sample-provider-studio/);
  for (const [label, path] of [["体験", "/host/experiences"], ["カレンダー", "/host/calendar"]]) {
    await expect(menu(page).getByRole("link", { name: label }), label).toHaveAttribute("href", `${path}?providerId=sample-provider-studio`);
  }
  await expect(menu(page).getByRole("link", { name: "予約" })).toHaveCount(0);
  await expect(menu(page).getByRole("link", { name: "売上" })).toHaveCount(0);
  await expect(menu(page).getByRole("link", { name: "メッセージ" })).toHaveCount(0);
  // An editor has no メンバー; 設定 is theirs.
  await expect(menu(page).getByRole("link", { name: "メンバー" })).toHaveCount(0);
  await openSettings(page);
  if (isDesktop(testInfo.project.name)) {
    // From lg 設定 opens on its first item that reads nothing from outside (#844), keeping the host.
    await page.waitForURL("**/host/profile?providerId=sample-provider-studio");
  } else {
    await page.waitForURL("**/host/settings?providerId=sample-provider-studio");
    await expect(page.getByRole("heading", { level: 1, name: "設定" })).toBeVisible();
    await page.locator("main").getByRole("link", { name: /^プロフィール/ }).click();
    await page.waitForURL("**/host/profile?providerId=sample-provider-studio");
  }
  const profile = page.locator("main");
  await expect(profile).toContainText("サンプル工房");
  await expect(profile).toContainText("団体・お店");
  // The editor only reads: no row to edit and no field.
  await expect(profile.getByRole("textbox")).toHaveCount(0);
  await expect(profile.getByRole("button", { name: "名前を編集" })).toHaveCount(0);
  // The payout account is the owner's to read; the studio's host is an editor.
  await expect(page.getByRole("region", { name: "売上受取口座" })).toHaveCount(0);
});

test("the menu is a header on PC and five bottom tabs on phones", async ({ page }, testInfo) => {
  await signIn(page);
  const nav = menu(page);
  await expect(nav).toHaveCount(1);
  const phoneTabs = ["予約", "カレンダー", "体験", "メッセージ", "メニュー"];
  const desktopLinks = ["予約", "カレンダー", "体験", "メッセージ"];
  await expect(nav.getByRole("link")).toHaveText(isDesktop(testInfo.project.name) ? desktopLinks : phoneTabs);
  const viewport = page.viewportSize()!;
  const navBox = (await nav.boundingBox())!;
  const banner = page.getByRole("banner");
  const bannerBox = (await banner.boundingBox())!;

  if (isDesktop(testInfo.project.name)) {
    const wordmark = banner.locator("[data-brand-wordmark]:visible").first();
    await expect(wordmark).toContainText("NIHO");
    // A 72px header the width of the window, sticky: the brand, the daily screens, the traveler site and the host's menu.
    expect(bannerBox).toEqual({ x: 0, y: 0, width: viewport.width, height: 72 });
    expect(await banner.evaluate((element) => getComputedStyle(element).position)).toBe("sticky");
    expect(navBox.y + navBox.height).toBeLessThanOrEqual(72);
    // NIHO is the heavier word of the lockup, as on the public site.
    expect(await wordmark.locator("span").first().evaluate((element) => getComputedStyle(element).fontWeight)).toBe("800");
    expect(await wordmark.locator("span").nth(1).evaluate((element) => getComputedStyle(element).fontWeight)).toBe("600");
    await expect(banner.getByRole("link", { name: /NIHO Travel/ })).toHaveAttribute("href", "/host/home");
    await expect(nav.getByRole("link", { name: "ホーム" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "メンバー" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "メッセージ" })).toHaveAttribute("href", "/host/messages");
    for (const hidden of ["設定", "売上", "レビュー", "メニュー"]) await expect(nav.getByRole("link", { name: hidden, exact: true })).toHaveCount(0);
    await expect(banner.getByRole("link", { name: "体験サイトへ" })).toHaveAttribute("href", "/experiences");
    const accountMenu = headerMenu(page);
    await expect(accountMenu).toHaveAccessibleName(/サンプルの台所\s*のメニュー/);
    expect((await accountMenu.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await accountMenu.focus();
    await page.keyboard.press("Enter");
    await expect(banner.getByRole("link", { name: "NIHO アカウントを管理" })).toHaveCount(0);
    // The host's own entries (the role's) and the person's own, in that order.
    await expect(banner.getByRole("group", { name: "このホスト" }).getByRole("link")).toHaveText(["売上", /レビュー/, "記事", "設定"]);
    await expect(banner.getByRole("link", { name: "設定", exact: true })).toHaveAttribute("href", "/host/settings");
    await expect(banner.getByRole("link", { name: /レビュー/ })).toHaveAttribute("href", "/host/reviews");
    for (const consolidated of ["販売者表示", "ホスト紹介", "NIHOサポート"]) await expect(banner.getByRole("link", { name: consolidated, exact: true })).toHaveCount(0);
    await expect(banner.getByRole("link", { name: "NIHO アプリ", exact: true })).toHaveAttribute("href", "https://niho.life");
    await expect(banner.getByRole("link", { name: "ヘルプ・問い合わせ", exact: true })).toHaveAttribute("href", /mailto:info@niho\.life\?subject=/);
    await expect(banner.getByRole("link", { name: "Travel", exact: true })).toHaveCount(0);
    await expect(banner.getByRole("link", { name: "書く", exact: true })).toHaveCount(0);
    // The row is the person's face and name over the word アカウント (#859): the link's name ends with it.
    await expect(banner.getByRole("link", { name: /アカウント$/ })).toHaveAttribute("href", "/host/account");
    await expect(banner.getByRole("button", { name: "ログアウト" })).toBeVisible();
    // Keyboard: Escape closes the menu and returns to its button.
    await page.keyboard.press("Escape");
    await expect(accountMenu).toBeFocused();
    await expect(banner.getByRole("button", { name: "ログアウト" })).toHaveCount(0);
    // The page is a centered column, at most 1120px wide, with the airy paddings.
    const title = (await page.getByRole("heading", { level: 1 }).boundingBox())!;
    expect(title.y).toBeGreaterThanOrEqual(72);
    expect((await page.locator("main > div").first().boundingBox())!.width).toBeLessThanOrEqual(1120);
  } else {
    // A 56px action row and the 57px dock plus the safe-area fallback.
    expect(bannerBox).toMatchObject({ x: 0, y: 0, width: viewport.width, height: 56 });
    expect(Math.round(navBox.y + navBox.height)).toBe(viewport.height);
    for (const label of phoneTabs) {
      const link = nav.getByRole("link", { name: label });
      await expect(link).toHaveClass(/\btext-nav\b/);
      expect(await link.evaluate((element) => getComputedStyle(element).fontSize), label).toBe("14px");
    }
    await expect(nav.getByRole("link", { name: "予約" })).toHaveAttribute("aria-current", "page");
    await expect(nav.getByRole("link", { name: "売上" })).toHaveCount(0);
    await nav.getByRole("link", { name: "メニュー" }).click();
    const personal = page.getByRole("region", { name: "あなた" });
    await expect(personal.getByRole("link")).toHaveText([/サンプル ホスト.*アカウント/, "体験サイトを見る", "NIHO アプリ", "ヘルプ・問い合わせ"]);
    await expect(personal.getByRole("link", { name: "体験サイトを見る" })).toHaveAttribute("href", "/experiences");
    await expect(personal.getByRole("link", { name: "NIHO アプリ" })).toHaveAttribute("href", "https://niho.life");
    await expect(personal.getByRole("link", { name: "ヘルプ・問い合わせ" })).toHaveAttribute("href", /mailto:info@niho\.life\?subject=/);
    await expect(page.getByRole("link", { name: "アカウントを開く" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "体験サイトへ", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "ログアウト" })).toHaveCount(1);
    await page.getByRole("link", { name: "売上", exact: true }).click();
    await page.waitForURL(/\/host\/sales$/);
    await expect(page.getByRole("heading", { level: 1, name: "売上" })).toBeVisible();
    await expect(page.getByRole("link", { name: "メニューへ戻る" })).toHaveAttribute("href", "/host/menu");
  }
});

test("体験: the list, one experience, and back", async ({ page }, testInfo) => {
  await signIn(page);
  await menu(page).getByRole("link", { name: "体験" }).click();
  await page.waitForURL(/\/host\/experiences$/);
  await expect(page.getByRole("heading", { level: 1, name: "体験" })).toBeVisible();
  await expect(menu(page).getByRole("link", { name: "体験" })).toHaveAttribute("aria-current", "page");
  // This legacy mock page has no provider-page operations; do not advertise a no-op create action.
  await expect(page.getByRole("button", { name: "体験を作成" })).toHaveCount(0);

  // Each row opens its editor (its title's link covers the row); the dinner's reviews have a link of their own (host-reviews.spec.ts).
  const rows = page.getByRole("region", { name: "体験の一覧" }).getByRole("listitem");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("Kamakura Community Dinner with Locals");
  await expect(rows.nth(0)).toContainText("火・木・土 18:00 · 2時間 · 定員8 · ¥30,000〜");
  await expect(rows.nth(0)).toContainText("掲載中");
  await expect(rows.nth(1)).toContainText("Mend a Broken Bowl with a Kamakura Restorer");
  await expect(rows.nth(1)).toContainText("表紙写真が未入力");
  await expect(rows.nth(1)).toContainText("下書き");
  await expect(rows.nth(2)).toContainText("表紙写真・料金が未入力");
  await expect(rows.nth(2)).toContainText("下書き");
  for (const [index, title, href] of [
    [0, "Kamakura Community Dinner with Locals", "/host/experiences/community-dinner"],
    [1, "Mend a Broken Bowl with a Kamakura Restorer", "/host/experiences/kintsugi"],
    [2, "Roast Your Own Coffee in a Kamakura Living Room", "/host/experiences/coffee"],
  ] as const) await expect(rows.nth(index).getByRole("link", { name: title })).toHaveAttribute("href", href);
  await expect(page.getByRole("region", { name: "体験の一覧" })).not.toContainText("審査待ち");
  // The cover fills the card's width; a draft without media keeps the same card.
  const cover = (await rows.nth(0).locator("img").boundingBox())!;
  const card = (await rows.nth(0).boundingBox())!;
  expect(cover.width).toBeCloseTo(card.width, 0);
  expect(cover.height).toBeCloseTo(cover.width * 0.93, 0);
  await expect(rows.nth(1).locator("img")).toHaveCount(0);

  await rows.nth(2).click();
  await page.waitForURL(/\/host\/experiences\/coffee$/);
  await expect(page.getByRole("heading", { level: 1, name: "Roast Your Own Coffee in a Kamakura Living Room" })).toBeVisible();
  await expect(page.locator("main").getByText("下書き", { exact: true })).toBeVisible();
  if (isDesktop(testInfo.project.name)) {
    await expect(menu(page).getByRole("link", { name: "体験" })).toHaveAttribute("aria-current", "page");
  } else {
    // Phones: a "‹ 体験" header instead of the brand header, and no bottom tabs.
    await expect(menu(page)).toHaveCount(0);
    await expect(page.getByRole("banner")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "体験へ戻る" })).toHaveText("体験");
  }
  await page.getByRole("link", { name: "体験へ戻る" }).click();
  await page.waitForURL(/\/host\/experiences$/);
  await expect(page.getByRole("heading", { level: 1, name: "体験" })).toBeVisible();

  const missing = await page.goto("/host/experiences/no-such-experience");
  expect(missing?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "ページが見つかりません" })).toBeVisible();
});

test("設定の後方互換表示は五つのパネルで、集合案内は体験ごとに設定する", async ({ page }, testInfo) => {
  await signIn(page);
  await openSettings(page);
  if (isDesktop(testInfo.project.name)) {
    // From lg the overview moves on to the first item that reads nothing from outside (#844); the way to アカウント is in the left list.
    await page.waitForURL(/\/host\/profile\?providerId=sample-provider-kitchen$/);
  } else {
    await page.waitForURL(/\/host\/settings$/);
    await expect(page.getByRole("heading", { level: 1, name: "設定" })).toBeVisible();
  }
  await expect(page.locator("main").getByRole("link", { name: "アカウント", exact: true })).toHaveAttribute("href", "/host/account?providerId=sample-provider-kitchen");
  await page.goto("/host/settings?section=all");
  await expect(page.locator("main").getByRole("heading", { level: 2 })).toHaveText(["掲載情報", "売上受取口座", "カレンダー", "通知設定", "NIHOサポート"]);

  const provider = page.getByRole("region", { name: "掲載情報" });
  await expect(provider).not.toContainText("審査");
  await expect(provider.getByRole("textbox", { name: "掲載名" })).toHaveValue("サンプルの台所");
  await expect(provider.getByRole("radio", { name: "個人" })).toBeChecked();
  await expect(provider.getByRole("textbox", { name: "紹介", exact: true })).toHaveCount(0);
  await expect(provider.getByRole("group", { name: "ホスト紹介" })).toHaveCount(0);
  await expect(provider.getByRole("textbox", { name: "特商法表示 URL" })).toHaveCount(0);
  await expect(provider.getByRole("link", { name: "販売者情報を確認・編集" })).toHaveAttribute("href", "/host/seller?providerId=sample-provider-kitchen");
  const payout = page.getByRole("region", { name: "売上受取口座" });
  await expect(payout).toContainText("準備済み");
  await expect(payout).toContainText("サンプルの台所の口座");
  await expect(payout.getByRole("link", { name: /Stripe で確認/ })).toBeVisible();
  // カレンダー and 通知 (#109): host-settings.spec.ts.
  await expect(page.getByRole("region", { name: "カレンダー" })).toContainText("接続中");
  // The address is the person's own: the provider's 通知 points to あなたのアカウント instead of showing it.
  await expect(page.getByRole("region", { name: "通知の届け先", exact: true })).toContainText("アカウントで変える");
  await expect(page.getByRole("region", { name: "通知設定" })).not.toContainText("kitchen@example.com");
  await expect(page.getByRole("region", { name: "既定の集合案内" })).toHaveCount(0);
  // The person's own settings are not on this page.
  await expect(page.getByRole("region", { name: "ログイン" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "この端末" })).toHaveCount(0);

  const sent: string[] = [];
  page.on("request", (request) => sent.push(`${request.method()} ${request.url()} ${request.postData() ?? ""}`));
  const save = page.getByRole("button", { name: "保存", exact: true });
  const saved = page.getByRole("status").filter({ hasText: "保存しました" });
  // The kind comes from the registration: shown, not changed here.
  await expect(provider.getByRole("radio", { name: "団体・お店" })).toBeDisabled();
  await save.click();
  await expect(saved).toBeVisible();
  await expect(page).toHaveURL(/\/host\/settings\?section=all$/);
  // The old provider-wide meeting setting is gone; nothing is sent by this compatibility view.
  expect(sent.filter((line) => !line.startsWith("GET "))).toEqual([]);

  // PC: a leaf pill floating at the bottom right. Phones: a full-width 48px band above the tabs.
  const viewport = page.viewportSize()!;
  const saveBox = (await save.boundingBox())!;
  if (isDesktop(testInfo.project.name)) {
    expect(saveBox.height).toBe(44);
    // Right-aligned in the centered column (at most 1120px, 40px paddings), not in the sidebar's remainder.
    expect(saveBox.x + saveBox.width).toBeGreaterThan(viewport.width / 2 + 400);
  } else {
    expect(saveBox.height).toBe(48);
    expect(saveBox.width).toBe(viewport.width - 48);
    await expect(menu(page)).toHaveCount(0);
    expect(saveBox.y + saveBox.height).toBeLessThanOrEqual(viewport.height);
  }
  await page.mouse.wheel(0, -10_000);
  await expect(save).toBeInViewport();
});

test("アカウント shows the NIHO profile, notification address and this device", async ({ page }) => {
  await signIn(page);
  await page.goto("/host/account?providerId=sample-provider-studio");
  await expect(page.getByRole("heading", { level: 1, name: "アカウント" })).toBeVisible();
  const account = page.locator("main");
  await expect(account).toContainText("サンプル ホスト");
  await expect(account.getByRole("link", { name: "NIHO アカウントを管理" })).toHaveAttribute("href", "https://niho.life/account");
  await expect(account).not.toContainText("ログインのメール");
  await expect(account).not.toContainText("結び付け");
  await expect(page.locator("main")).not.toContainText("メンバーの紹介");
  await expect(account.getByRole("region", { name: "通知の届け先", exact: true }).getByRole("group", { name: "通知メールの宛先" })).toBeVisible();
  await expect(account.getByRole("link", { name: "通知の種類" })).toHaveAttribute("href", "/host/settings?providerId=sample-provider-studio&section=notifications");
  await expect(account.getByRole("region", { name: "所属しているホスト" })).toHaveCount(0);
  // The old addresses of these sections land here.
  await page.goto("/host/settings?providerId=sample-provider-kitchen&section=account");
  await expect(page).toHaveURL(/\/host\/account\?providerId=sample-provider-kitchen$/);
  await page.goto("/host/settings?section=device");
  await expect(page).toHaveURL(/\/host\/account#account-device$/);
  await page.goto("/host/settings?providerId=sample-provider-kitchen&section=team");
  await expect(page).toHaveURL(/\/host\/members\?providerId=sample-provider-kitchen$/);
  await expect(page.getByRole("heading", { level: 1, name: "メンバー" })).toBeVisible();
  // No provider (a writer, an operator): still there.
  await signIn(page, "?mock=empty");
  await page.goto("/host/account");
  await expect(page.getByRole("heading", { level: 1, name: "アカウント" })).toBeVisible();
  await expect(page.getByRole("region", { name: "所属しているホスト" })).toHaveCount(0);
  await expect(account.getByRole("link", { name: "通知の種類" })).toHaveCount(0);
});

test("an account without a provider finds the available listing guidance in settings", async ({ page }) => {
  await signIn(page, "?mock=empty");
  await expect(page.getByRole("heading", { level: 1, name: "メニュー" })).toBeVisible();
  await expect(menu(page)).toHaveCount(0);
  await page.goto("/host/settings?section=all");
  await expect(page.getByRole("heading", { name: "まだどのホストにも属していません" })).toBeVisible();
  await expect(page.getByRole("link", { name: "体験の掲載を相談する" })).toBeVisible();
});

test("console screens have no WCAG 2.2 AA violations", async ({ page }, testInfo) => {
  const audit = async (label: string) => {
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(results.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), label).toEqual([]);
  };
  await signIn(page);
  for (const path of CONSOLE_PAGES) {
    await page.goto(path);
    await settle(page, path, testInfo.project.name);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await audit(path);
  }
  await page.goto("/host/settings?section=all");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "保存しました" })).toBeVisible();
  await audit("/host/settings (saved)");
  // Open the desktop account menu or the mobile provider sheet.
  if (isDesktop(testInfo.project.name)) {
    await headerMenu(page).click();
  } else {
    await page.goto("/host/menu");
    await page.getByRole("button", { name: /ホストを切り替える/ }).click();
    await expect(page.getByRole("dialog", { name: "ホストを切り替える" })).toBeVisible();
  }
  await audit("menu open");
  await signIn(page, "?mock=empty");
  await audit("/host/menu (no provider)");
});

test("日本語の画面は NIHO Sans の見出し W6・操作 W4 を使う（#797）", async ({ page }, testInfo) => {
  await signIn(page);
  for (const path of CONSOLE_PAGES) {
    await page.goto(path);
    await settle(page, path, testInfo.project.name);
    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toBeVisible();
    // 以前は Fraunces から明朝に落ちていた
    expect(await heading.evaluate((element) => getComputedStyle(element).fontFamily), path).toMatch(/^"Nunito Variable", "NIHO Sans"/);
    expect(await japaneseTextOutsideNihoSans(page), path).toEqual([]);
    expect(await japaneseHeadingsOutsideW6(page), path).toEqual([]);
    expect(await japaneseTextOutsideWeightScale(page), path).toEqual([]);
  }
  if (!isDesktop(testInfo.project.name)) {
    await page.goto("/host/bookings");
    const tabs = menu(page);
    const selected = tabs.locator('[aria-current="page"]');
    const unselected = tabs.getByRole("link", { name: "カレンダー" });
    await expect(selected).toHaveCSS("font-weight", "600");
    await expect(unselected).toHaveCSS("font-weight", "600");
    await expect(selected).toHaveClass(/\btext-moss\b/);
    await expect(unselected).toHaveClass(/\btext-muted\b/);
  }
});

test("console screens carry no analytics and stay private", async ({ page }) => {
  await signIn(page);
  for (const path of CONSOLE_PAGES) {
    // A page load, not page.request: the session cookie is Secure, which only the browser sends to http://127.0.0.1.
    const response = (await page.goto(path))!;
    expect(new URL(response.url()).pathname, path).toBe(path);
    expect(response.status(), path).toBe(200);
    expect(response.headers()["cache-control"], path).toContain("no-store");
    expect(response.headers()["x-robots-tag"], path).toContain("noindex");
    const html = await response.text();
    expect(html, path).toContain('<html lang="ja"');
    expect(html.toLowerCase(), path).not.toContain("umami");
    expect(html, path).not.toContain("__nihoEvents");
  }
  await page.goto("/host/settings?section=all");
  await expect(page.locator('script[src*="umami"]')).toHaveCount(0);
  expect(await page.evaluate(() => "__nihoEvents" in window)).toBe(false);
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
});

test.describe("320px narrow phone", () => {
  test.use({ viewport: { width: 320, height: 640 } });
  test.beforeEach(({}, testInfo) => test.skip(testInfo.project.name !== "host-mobile-360"));

  test("every console screen fits and keeps its main actions", async ({ page }) => {
    const inside = async (locator: Locator, label: string) => {
      await locator.scrollIntoViewIfNeeded();
      await expect(locator, label).toBeInViewport();
      const box = await locator.boundingBox();
      expect(box && box.x >= 0 && box.x + box.width <= 320, label).toBe(true);
    };
    await signIn(page);
    for (const path of CONSOLE_PAGES) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await overflowX(page), path).toBeLessThanOrEqual(0);
    }
    await page.goto("/host/bookings");
    for (const name of ["予約", "カレンダー", "体験", "メッセージ", "メニュー"]) await inside(menu(page).getByRole("link", { name }), `tab ${name}`);
    await inside(page.getByRole("region", { name: "予約の一覧" }).getByRole("link", { name: /Hannah Kim/ }), "bookings: 予約の詳細");
    await page.getByRole("button", { name: /ホストを切り替える/ }).click();
    await inside(page.getByRole("link", { name: /サンプル工房/ }), "provider sheet: provider");
    expect(await overflowX(page), "provider sheet open").toBeLessThanOrEqual(0);
    await page.keyboard.press("Escape");
    await page.goto("/host/experiences");
    // Page authoring is disabled in this legacy mock scenario, so there is no create action to activate.
    await expect(page.getByRole("button", { name: "体験を作成" })).toHaveCount(0);
    await page.goto("/host/experiences/community-dinner");
    await inside(page.getByRole("link", { name: "体験へ戻る" }), "sub page: ‹ 体験");
    await page.goto("/host/settings?section=all");
    const save = page.getByRole("button", { name: "保存", exact: true });
    await expect(save).toBeInViewport();
    await inside(save, "settings: 保存");
    await page.goto("/host/account");
    await inside(page.getByRole("link", { name: "NIHO アカウントを管理" }), "account: NIHO アカウントを管理");
    await page.goto("/host/menu");
    await inside(page.getByRole("button", { name: "ログアウト" }), "menu: ログアウト");
    await signIn(page, "?mock=empty");
    await expect(page).toHaveURL(/\/host\/menu$/);
    await expect(menu(page)).toHaveCount(0);
    await inside(page.getByRole("region", { name: "あなた" }).getByRole("link", { name: /アカウント$/ }), "menu: アカウント");
  });
});
