import { expect, test, type Page, type TestInfo } from "@playwright/test";

/** From lg (the PC project) 設定's list is the left pane; below it, one back link leads to the overview (#844). */
const isDesktop = (testInfo: TestInfo) => testInfo.project.name === "host-desktop";
const settingsList = (page: Page) => page.getByRole("navigation", { name: "設定の項目", exact: true });
/** The overview of 設定 for a host: from lg it moves on to the first item that reads nothing from outside (#844), so PC waits for that before it acts. */
async function gotoOverview(page: Page, testInfo: TestInfo, providerId: string) {
  await page.goto(`/host/settings?providerId=${providerId}`);
  if (isDesktop(testInfo)) await page.waitForURL(`**/host/profile?providerId=${providerId}`);
}
/** A link that leaves the current screen for another of 設定 (the left list on PC, the back link below it): the way the leave guard is asked. */
const leavingLink = (page: Page, testInfo: TestInfo) => isDesktop(testInfo)
  ? settingsList(page).getByRole("link", { name: "カレンダー連携", exact: true })
  : page.getByRole("link", { name: "設定へ戻る", exact: true });

test("設定の独立した画面から同じ提供者の一覧へ戻れる", async ({ page }, testInfo) => {
  await page.goto("/host/auth/mock-login");
  await page.waitForURL(/\/host\/(bookings|experiences|calendar|menu)/);
  const providerId = "sample-provider-kitchen";
  for (const [path, item] of [
    [`/host/profile?providerId=${providerId}`, "プロフィール"],
    [`/host/seller?providerId=${providerId}`, "販売者表示"],
    [`/host/support?hostKind=EXPERIENCE_PROVIDER&hostId=${providerId}`, "NIHOサポート"],
    [`/host/members?providerId=${providerId}`, "メンバー"],
  ] as const) {
    await page.goto(path);
    if (isDesktop(testInfo)) {
      // PC: the same list on every screen of 設定, the chosen one marked; there is no separate way back.
      const list = settingsList(page);
      await expect(list).toBeVisible();
      await expect(list.getByRole("link", { name: item, exact: true })).toHaveAttribute("aria-current", "page");
      await expect(list.locator("[aria-current=page]")).toHaveCount(1);
      await expect(page.getByRole("link", { name: "設定へ戻る", exact: true })).toHaveCount(0);
      continue;
    }
    await expect(settingsList(page)).toBeHidden();
    const back = page.getByRole("link", { name: "設定へ戻る", exact: true });
    await expect(back).toBeVisible();
    await expect(back).toHaveAttribute("href", `/host/settings?providerId=${providerId}`);
    await back.click();
    await expect(page.getByRole("heading", { level: 1, name: "設定", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2 })).toHaveText(["旅行者に見せる", "お金", "運営"]);
  }
});

test("PCの設定を開くと、外部を読まない先頭の項目が右に開き、戻るで元の画面へ帰れる", async ({ page }, testInfo) => {
  test.skip(!isDesktop(testInfo), "2ペインはlg以上");
  await page.goto("/host/auth/mock-login");
  await page.waitForURL(/\/host\/(bookings|experiences|calendar|menu)/);
  await page.goto("/host/bookings?providerId=sample-provider-kitchen");
  await expect(page.getByRole("heading", { level: 1, name: "予約" })).toBeVisible();

  const reads: string[] = [];
  page.on("request", (request) => { if (/^\/host\/api\/.*(stripe|payout|google|calendar)/i.test(new URL(request.url()).pathname)) reads.push(request.url()); });
  await page.goto("/host/settings?providerId=sample-provider-kitchen");
  await page.waitForURL("**/host/profile?providerId=sample-provider-kitchen");
  await expect(page.getByRole("heading", { level: 1, name: "プロフィール", exact: true })).toBeVisible();
  const list = settingsList(page);
  await expect(list.getByRole("link")).toHaveText(["プロフィール", "販売者表示", "受取口座", "NIHOサポート", "カレンダー連携", "通知設定", "同時通訳"]);
  await expect(list.getByRole("link", { name: "プロフィール", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(list.locator("[aria-current=page]")).toHaveCount(1);
  await expect(page.locator("main").getByRole("link", { name: "アカウント", exact: true })).toHaveAttribute("href", "/host/account?providerId=sample-provider-kitchen");
  // Stripe and Google are read only when the host opens 受取口座 or カレンダー連携: no such API is called on the way (the header's page prefetches are not reads).
  expect(reads).toEqual([]);
  // replace: Back leaves 設定 for where the host came from, not for the overview that moved on.
  await page.goBack();
  await expect(page).toHaveURL(/\/host\/bookings\?providerId=sample-provider-kitchen$/);

  // An editor has no 販売者表示: the same first item. 1403×671: both panes keep their own scroll and both titles stay in view.
  await page.setViewportSize({ width: 1403, height: 671 });
  await page.goto("/host/settings?providerId=sample-provider-studio");
  await page.waitForURL("**/host/profile?providerId=sample-provider-studio");
  await expect(list.getByRole("link")).toHaveText(["プロフィール", "カレンダー連携", "通知設定"]);
  await page.goto("/host/settings?providerId=sample-provider-kitchen");
  await page.waitForURL("**/host/profile?providerId=sample-provider-kitchen");
  const heights = await page.locator("[data-host-settings-frame]").evaluate((element) => ({
    list: element.querySelector("[data-host-settings-list]")!.getBoundingClientRect().height,
    pane: element.querySelector("[data-host-settings-pane]")!.getBoundingClientRect().height,
  }));
  expect(heights.list).toBe(heights.pane);
  expect(heights.list).toBeLessThanOrEqual(671 - 72);
  await expect(page.getByRole("heading", { level: 1, name: "プロフィール", exact: true })).toBeInViewport();
  await expect(page.locator("[data-host-settings-list] p.text-title")).toBeInViewport();
});

test("旧設定のブックマークは提供者・追加query・hashを保って項目を開く", async ({ page }) => {
  await page.goto("/host/auth/mock-login");
  await page.waitForURL(/\/host\/(bookings|experiences|calendar|menu)/);
  await page.goto("/host/settings?providerId=sample-provider-kitchen&from=bookmark#settings-notification");
  await page.waitForURL((url) => url.searchParams.get("section") === "notifications");
  const url = new URL(page.url());
  expect(url.searchParams.get("providerId")).toBe("sample-provider-kitchen");
  expect(url.searchParams.get("from")).toBe("bookmark");
  expect(url.hash).toBe("#settings-notification");
  await expect(page.getByRole("heading", { level: 1, name: "通知設定", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "通知設定", exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "掲載名", exact: true })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "カレンダー", exact: true })).toHaveCount(0);
});

test("旧設定の「ログイン情報」「この端末」「チーム」「集合案内」の入口は新しい画面へ着く", async ({ page }) => {
  await page.goto("/host/auth/mock-login");
  await page.waitForURL(/\/host\/(bookings|experiences|calendar|menu)/);
  await page.goto("/host/settings?providerId=sample-provider-kitchen#settings-account");
  await expect(page).toHaveURL(/\/host\/account\?providerId=sample-provider-kitchen$/);
  await expect(page.getByRole("heading", { level: 1, name: "アカウント" })).toBeVisible();
  await page.goto("/host/settings?providerId=sample-provider-kitchen#settings-device");
  await expect(page).toHaveURL(/\/host\/account\?providerId=sample-provider-kitchen#account-device$/);
  await page.goto("/host/settings?providerId=sample-provider-kitchen#settings-team");
  await expect(page).toHaveURL(/\/host\/members\?providerId=sample-provider-kitchen$/);
  await expect(page.getByRole("heading", { level: 1, name: "メンバー" })).toBeVisible();
  await page.goto("/host/settings?providerId=sample-provider-kitchen#settings-meeting");
  await expect(page).toHaveURL(/\/host\/experiences\?providerId=sample-provider-kitchen$/);
  await expect(page.getByRole("heading", { level: 1, name: "体験", exact: true })).toBeVisible();
});

test("OWNERはメンバーの画面から設定へ戻れる（この環境の設定はメンバーを出さない）", async ({ page }, testInfo) => {
  await page.goto("/host/auth/mock-login");
  await page.waitForURL(/\/host\/(bookings|experiences|calendar|menu)/);
  await gotoOverview(page, testInfo, "sample-provider-kitchen");
  // Members cannot be managed in this preview: 設定 does not offer the entry (#868).
  await expect(page.getByRole("link", { name: /^メンバー/ })).toHaveCount(0);
  await page.goto("/host/members?providerId=sample-provider-kitchen");
  await expect(page).toHaveURL(/\/host\/members\?providerId=sample-provider-kitchen$/);
  if (testInfo.project.name === "host-desktop") {
    // PC: 設定 is in the header's menu (#837); it says where the person is.
    const banner = page.getByRole("banner");
    await banner.locator("summary:visible").click();
    await expect(banner.getByRole("link", { name: "設定", exact: true })).toHaveAttribute("aria-current", "page");
  } else {
    const back = page.getByRole("link", { name: "設定へ戻る", exact: true });
    await expect(back).toHaveAttribute("href", "/host/settings?providerId=sample-provider-kitchen");
    await back.click();
    await expect(page.getByRole("heading", { level: 1, name: "設定", exact: true })).toBeVisible();
  }
});

test("項目別の設定は必要なパネルだけを開き、未保存の入力を守る", async ({ page }, testInfo) => {
  await page.goto("/host/auth/mock-login");
  await page.waitForURL(/\/host\/(bookings|experiences|calendar|menu)/);
  await gotoOverview(page, testInfo, "sample-provider-kitchen");
  await page.getByRole("link", { name: /^通知設定/ }).click();
  const review = page.getByRole("switch", { name: "新しいレビュー", exact: true });
  await expect(review).toBeVisible();
  await expect(page.getByRole("textbox", { name: "掲載名" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "カレンダー", exact: true })).toHaveCount(0);
  await review.uncheck();
  await leavingLink(page, testInfo).click();
  const leave = page.getByRole("dialog", { name: "保存していない変更があります", exact: true });
  await expect(leave).toBeVisible();
  await leave.getByRole("button", { name: "編集を続ける", exact: true }).click();
  await expect(review).not.toBeChecked();
  await page.goBack();
  await expect(leave).toBeVisible();
  await leave.getByRole("button", { name: "編集を続ける", exact: true }).click();
  await expect(review).not.toBeChecked();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "保存しました" })).toBeVisible();
  await leavingLink(page, testInfo).click();
  await expect(leave).toHaveCount(0);
  if (isDesktop(testInfo)) await expect(page.getByRole("heading", { level: 1, name: "カレンダー連携", exact: true })).toBeVisible();
  else await expect(page.getByRole("heading", { level: 1, name: "設定", exact: true })).toBeVisible();
});

test("通知だけを開いた画面でも保存でき、他項目の非表示入力に妨げられない", async ({ page }, testInfo) => {
  await page.goto("/host/auth/mock-login");
  await page.waitForURL(/\/host\/(bookings|experiences|calendar|menu)/);
  await page.goto("/host/settings?providerId=sample-provider-kitchen&section=notifications");
  await expect(page.getByRole("textbox", { name: "掲載名", exact: true })).toHaveCount(0);
  const review = page.getByRole("switch", { name: "新しいレビュー", exact: true });
  await review.uncheck();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "保存しました" })).toBeVisible();
  await expect(review).not.toBeChecked();
  await leavingLink(page, testInfo).click();
  if (isDesktop(testInfo)) await expect(page.getByRole("heading", { level: 1, name: "カレンダー連携", exact: true })).toBeVisible();
  else await expect(page.getByRole("heading", { level: 1, name: "設定", exact: true })).toBeVisible();
});

test("個人と団体のホストのプロフィールは設定から開ける", async ({ page }, testInfo) => {
  await page.goto("/host/auth/mock-login");
  await page.waitForURL(/\/host\/(bookings|experiences|calendar|menu)/);
  for (const [id, kind] of [["sample-provider-kitchen", "個人"], ["sample-provider-studio", "団体・お店"]] as const) {
    await gotoOverview(page, testInfo, id);
    await page.getByRole("link", { name: /^プロフィール/ }).click();
    await expect(page).toHaveURL(`/host/profile?providerId=${id}`);
    await expect(page.getByRole("heading", { name: "プロフィール", exact: true, level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: "見え方" })).toBeVisible();
    await expect(page.locator("main").getByText(kind, { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "紹介文", exact: true })).toBeVisible();
  }
});

test("アカウントは幅720pxの1列で、本人の行と届け先の行を出し、ホストの通知の種類へは1つの道だけ", async ({ page }) => {
  await page.goto("/host/auth/mock-login");
  await page.waitForURL(/\/host\/(bookings|experiences|calendar|menu)/);
  await page.goto("/host/account?providerId=sample-provider-kitchen");
  await expect(page.getByRole("heading", { level: 1, name: "アカウント", exact: true })).toBeVisible();
  const main = page.locator("main");
  // The person: the name beside the photo, and two words (not full-width buttons) to the right.
  const manage = main.getByRole("link", { name: "NIHO アカウントを管理" });
  await expect(manage).toHaveText("管理");
  await expect(manage).toHaveAttribute("href", "https://niho.life/account");
  expect((await manage.boundingBox())!.width).toBeLessThan(160);
  // A column of 720px at most.
  const column = await main.locator("> div").first().boundingBox();
  expect(column!.width).toBeLessThanOrEqual(720);
  // Where this person's own notices go; the host's types are one row away in 設定, never mixed in here.
  const notices = main.getByRole("region", { name: "通知の届け先", exact: true });
  await expect(notices.getByRole("group", { name: "通知メールの宛先" })).toBeVisible();
  await expect(notices.getByRole("button", { name: "通知メールを変更", exact: true })).toBeVisible();
  await expect(notices.getByRole("switch", { name: "新しいレビュー" })).toHaveCount(0);
  await expect(main.getByRole("link", { name: "通知の種類" })).toHaveAttribute("href", "/host/settings?providerId=sample-provider-kitchen&section=notifications");
  await expect(main.getByRole("region", { name: "この端末", exact: true }).getByText("ホーム画面に追加")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  // No host (a product operator, a writer): the account still opens, with no way into a host's settings.
  await page.goto("/host/auth/mock-login?mock=empty");
  await page.goto("/host/account");
  await expect(page.getByRole("heading", { level: 1, name: "アカウント", exact: true })).toBeVisible();
  await expect(main.getByRole("link", { name: "NIHO アカウントを管理" })).toBeVisible();
  await expect(main.getByRole("link", { name: "通知の種類" })).toHaveCount(0);
});
