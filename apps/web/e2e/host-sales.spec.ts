import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";

// 売上 (#91) and the payout account on synthetic data. Runs against the second server
// (HOST_CONSOLE_ENABLED=true, mock mode; see playwright.config.ts): the server actions call the
// host contract's mock. That mock keeps a change only within the request that made it
// (docs/api-contract.md §9.1), so no test sees another's changes and they can run in parallel;
// a change shows on screen as NIHO answered it, and the next page load starts from the synthetic
// data again.

const isDesktop = (projectName: string) => projectName === "host-desktop";
const menu = (page: Page) => page.getByRole("navigation", { name: "ホストのメニュー" });
const monthNav = (page: Page) => page.getByRole("navigation", { name: "表示する月" });
const summary = (page: Page, month: string) => page.getByRole("region", { name: `${month}の集計` });
const lines = (page: Page, month: string) => page.getByRole("region", { name: `${month}の明細` });
// 明細 (#843): the switch is HostSegmented (buttons that are pressed), the payouts stay mounted behind the reservations.
const ledgerSwitch = (page: Page, name: "予約ごと" | "入金") => page.getByRole("group", { name: "明細の種類" }).getByRole("button", { name, exact: true });
const payoutLines = (page: Page) => page.locator("#sales-ledger-payouts");
const nextPayout = (page: Page) => page.getByRole("button", { name: /次の入金/ });
const payoutNotice = (page: Page) => page.getByRole("status").filter({ hasText: "受取口座がまだ使えません" });
const providerPanel = (page: Page) => page.getByRole("region", { name: "掲載情報" });
const payoutPanel = (page: Page) => page.getByRole("region", { name: "売上受取口座" });
const overflowX = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const PREVIEW_STRIPE = "プレビューでは Stripe の画面を開かず、入力を終えたものとして口座の状態を読み直しました。";

async function signIn(page: Page, query = "") {
  await page.goto(`/host/auth/mock-login${query}`);
  await page.waitForURL(/\/host\/(bookings|experiences|calendar|menu)(\?|$)/);
}

async function openSales(page: Page, projectName: string) {
  if (isDesktop(projectName)) {
    await page.locator("[data-host-header] summary").click();
    await page.getByRole("group", { name: "このホスト" }).getByRole("link", { name: "売上", exact: true }).click();
    return;
  }
  await page.goto("/host/menu");
  await page.getByRole("main").getByRole("link", { name: "売上", exact: true }).click();
}

async function audit(page: Page, label: string) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), label).toEqual([]);
}

test("the original sales preview uses the received amount and bank tab", async ({ page }, testInfo) => {
  await signIn(page);
  await openSales(page, testInfo.project.name);
  await expect(page).toHaveURL(/\/host\/sales$/);
  await expect(page.getByRole("heading", { level: 1, name: "売上" })).toBeVisible();
  await expect(summary(page, "2026年10月")).toContainText("¥310,500");
  await expect(lines(page, "2026年10月").getByRole("button", { name: /Sofia Rossi/ })).toContainText("¥85,500");
  await ledgerSwitch(page, "入金").click();
  await expect(ledgerSwitch(page, "入金")).toHaveAttribute("aria-pressed", "true");
  const payouts = payoutLines(page);
  await expect(payouts.getByText("¥171,000")).toBeVisible();
  await expect(payouts.getByRole("link", { name: /Stripe で入金の明細を見る/ })).toHaveAttribute("href", "https://connect.stripe.com/express_login");
  await monthNav(page).getByRole("link", { name: /^2026年11月 / }).click();
  await expect(page).toHaveURL(/month=2026-11$/);
  await expect(lines(page, "2026年11月")).toContainText("この月の売上はまだありません");
});

test("メニュー has a sales entry without exposing an amount", async ({ page }) => {
  await signIn(page);
  await page.goto("/host/menu");
  const sales = page.getByRole("main").getByRole("link", { name: "売上", exact: true });
  await expect(sales).toBeVisible();
  await expect(sales).not.toContainText("¥");
});

test("an editor cannot open sales or the payout account", async ({ page }, testInfo) => {
  await signIn(page, "?providerId=sample-provider-studio");
  if (isDesktop(testInfo.project.name)) {
    await expect(menu(page).getByRole("link", { name: "売上" })).toHaveCount(0);
    await page.locator("[data-host-header] summary").click();
    await expect(page.getByRole("group", { name: "このホスト" }).getByRole("link", { name: "売上", exact: true })).toHaveCount(0);
  } else {
    await page.goto("/host/menu?providerId=sample-provider-studio");
    await expect(page.getByRole("link", { name: "売上", exact: true })).toHaveCount(0);
  }
  expect((await page.goto("/host/sales?providerId=sample-provider-studio"))?.status()).toBe(404);

  await page.goto("/host/settings?providerId=sample-provider-studio&section=all");
  const provider = providerPanel(page);
  await expect(provider).not.toContainText("審査");
  await expect(provider.getByRole("textbox", { name: "特商法表示 URL" })).toHaveCount(0);
  await expect(provider.getByRole("link", { name: "販売者情報を確認・編集" })).toHaveCount(0);
  await expect(provider).toContainText("販売者情報はオーナーが管理します。");
  await expect(provider.getByRole("button", { name: "審査を申請" })).toHaveCount(0);
  await expect(provider).toContainText("掲載に関する規約");
  await expect(payoutPanel(page)).toHaveCount(0);
});

test("a new provider opens its payout settings from sales and shares a spot's account", async ({ page }, testInfo) => {
  await signIn(page, "?mock=payments-pending");
  await expect(page.getByRole("heading", { level: 1, name: "体験" })).toBeVisible();
  await expect(menu(page)).toHaveCount(1);

  await page.goto("/host/settings?section=all");
  const provider = providerPanel(page);
  const payout = payoutPanel(page);
  await expect(provider.getByRole("group", { name: "販売者表示" })).toBeVisible();
  await expect(provider).toContainText("掲載に関する規約");
  await expect(provider).toContainText("同意済み");
  await expect(provider.getByRole("button", { name: "審査を申請" })).toHaveCount(0);
  await expect(provider).not.toContainText("審査");
  await expect(payout).toContainText("未接続");
  await expect(payout).toContainText("売上を受け取る口座を接続してください。");

  await openSales(page, testInfo.project.name);
  await page.waitForURL(/\/host\/sales$/);
  const notice = payoutNotice(page);
  await expect(notice).toBeVisible();
  await expect(lines(page, "2026年10月")).toContainText("この月の売上はまだありません");
  await notice.getByRole("link", { name: "口座を設定" }).click();
  await page.waitForURL(/\/host\/settings\?section=payout#settings-payout$/);
  await expect(payout).toBeInViewport();

  const share = payout.getByRole("button", { name: "共有する" });
  await payout.getByRole("combobox", { name: "既存の口座を使う" }).selectOption({ label: "サンプルの拠点" });
  await expect(share).toBeDisabled();
  await payout.getByRole("checkbox", { name: /拠点の販売者口座を、体験の売上の受取に使うことに同意します/ }).check();
  await share.click();
  await expect(payout.getByRole("status")).toHaveText("サンプルの拠点の口座を共有しました。");
  await expect(payout).toContainText("準備済み");
  await expect(payout).toContainText("サンプルの拠点の口座を共有中");
  await expect(payout.getByRole("link", { name: /Stripe で確認/ })).toBeVisible();
  await expect(provider).toHaveCount(0);
  await expect(page.getByRole("button", { name: "審査を申請" })).toHaveCount(0);
});

test("提供者情報: preview saves an ordinary change without review", async ({ page }) => {
  await signIn(page);
  await page.goto("/host/settings?section=all");
  const provider = providerPanel(page);
  const displayName = provider.getByRole("textbox", { name: "掲載名", exact: true });
  await expect(provider.getByRole("textbox", { name: "紹介", exact: true })).toHaveCount(0);
  const save = page.getByRole("button", { name: "保存", exact: true });
  await expect(provider).not.toContainText("審査");
  await expect(provider.getByRole("radio", { name: "個人" })).toBeChecked();
  await expect(provider.getByRole("radio", { name: "個人" })).toBeDisabled();
  // One seller-disclosure source: the dedicated screen keeps its own consent and version contract.
  await expect(provider.getByRole("radio", { name: "自分のサイトに表示する" })).toHaveCount(0);
  await expect(provider.getByRole("textbox", { name: "特商法表示 URL" })).toHaveCount(0);
  await expect(provider.getByRole("link", { name: "販売者情報を確認・編集" })).toHaveAttribute("href", "/host/seller?providerId=sample-provider-kitchen");
  await expect(provider.getByRole("group", { name: "販売者表示" })).not.toContainText("準備中");
  await expect(provider).toContainText("掲載に関する規約");
  await expect(provider).toContainText("同意済み");

  await displayName.fill("  合成の提供者  ");
  await save.click();
  await expect(page.getByRole("dialog", { name: /掲載情報/ })).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "保存しました" })).toBeVisible();
  // What the preview kept for this request: the words without the spaces around them.
  await expect(displayName).toHaveValue("合成の提供者");
  await expect(provider).not.toContainText("審査");

  // The preview does not keep it (the contract mock keeps a change for one request only): a
  // reload shows the synthetic provider again.
  await page.reload();
  await expect(providerPanel(page)).not.toContainText("審査");
  await expect(providerPanel(page).getByRole("textbox", { name: "掲載名", exact: true })).toHaveValue("サンプルの台所");
});

test("the payout account: Stripe's page in the preview, and the way back from Stripe", async ({ page }) => {
  await signIn(page, "?mock=payments-pending");
  await page.goto("/host/settings?section=all");
  const payout = payoutPanel(page);
  await payout.getByRole("button", { name: "Stripe で口座を接続" }).click();
  await expect(payout.getByRole("status")).toHaveText(PREVIEW_STRIPE);
  await expect(payout).toContainText("準備済み");
  await expect(payout).toContainText("サンプルの庭の口座");

  // Back from Stripe without an account (?connect=return): NIHO says there is none yet.
  await page.goto("/host/settings?connect=return");
  await expect(page.getByRole("heading", { level: 1, name: "受取口座" })).toBeVisible();
  await expect(payoutPanel(page).getByRole("alert")).toHaveText("口座がまだ接続されていません。「Stripe で口座を接続」から進めてください。");
  // The query is gone, so a reload does not ask again.
  await expect(page).toHaveURL(/\/host\/settings$/);

  // The kitchen's account is connected: back from Stripe reads it again. /host passes the way back on to 設定.
  await signIn(page);
  await page.goto("/host?providerId=sample-provider-kitchen&connect=return");
  await page.waitForURL("**/host/settings?providerId=sample-provider-kitchen");
  await expect(payoutPanel(page).getByRole("status")).toHaveText("口座の状態を Stripe から読み直しました。");
  await expect(payoutPanel(page)).toContainText("準備済み");
  await expect(payoutPanel(page)).toBeInViewport();
});

test("sales, payout and registration screens have no WCAG 2.2 AA violations", async ({ page }) => {
  await signIn(page);
  await page.goto("/host/sales");
  await expect(page.getByRole("heading", { level: 1, name: "売上" })).toBeVisible();
  await audit(page, "/host/sales");
  await page.goto("/host/sales?month=2026-11");
  await audit(page, "/host/sales (empty month)");
  await page.goto("/host/settings?section=all");
  await providerPanel(page).getByRole("textbox", { name: "掲載名", exact: true }).fill("合成の提供者");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "保存しました" })).toBeVisible();
  await audit(page, "/host/settings (saved)");

  await signIn(page, "?mock=payments-pending");
  await page.goto("/host/sales");
  await expect(payoutNotice(page)).toBeVisible();
  await audit(page, "/host/sales (payout not ready)");
  await page.goto("/host/settings?section=all");
  await expect(payoutPanel(page).getByRole("combobox", { name: "既存の口座を使う" })).toBeVisible();
  await audit(page, "/host/settings (payout not connected)");
  await page.goto("/host/settings?connect=return");
  await expect(payoutPanel(page).getByRole("alert")).toBeVisible();
  await audit(page, "/host/settings (payout error)");

  await signIn(page, "?mock=empty");
  await page.goto("/host/menu");
  await expect(page.getByRole("heading", { level: 1, name: "メニュー" })).toBeVisible();
  await audit(page, "/host/menu (no provider)");
});

test.describe("320px narrow phone", () => {
  test.use({ viewport: { width: 320, height: 640 } });
  test.beforeEach(({}, testInfo) => test.skip(testInfo.project.name !== "host-mobile-360"));

  test("sales and the payout account fit and keep their actions", async ({ page }) => {
    const inside = async (locator: Locator, label: string) => {
      await locator.scrollIntoViewIfNeeded();
      await expect(locator, label).toBeInViewport();
      const box = await locator.boundingBox();
      expect(box && box.x >= 0 && box.x + box.width <= 320, label).toBe(true);
    };
    await signIn(page);
    await page.goto("/host/sales");
    expect(await overflowX(page), "sales").toBeLessThanOrEqual(0);
    await inside(monthNav(page).getByRole("link", { name: /^2026年9月 / }), "sales: September");
    await inside(monthNav(page).getByRole("link", { name: /^2026年11月 / }), "sales: November");
    await ledgerSwitch(page, "入金").click();
    const bank = payoutLines(page);
    await inside(bank.getByRole("link", { name: /Stripe で入金の明細を見る/ }), "sales: Stripe");
    await inside(bank.getByText("¥171,000", { exact: true }), "sales: an amount");

    await signIn(page, "?mock=payments-pending");
    await page.goto("/host/sales");
    expect(await overflowX(page), "sales with the note").toBeLessThanOrEqual(0);
    await inside(page.getByRole("link", { name: "口座を設定" }), "sales: 口座を設定");
    await page.goto("/host/settings?section=all");
    expect(await overflowX(page), "settings").toBeLessThanOrEqual(0);
    const payout = payoutPanel(page);
    await inside(payout.getByRole("button", { name: "Stripe で口座を接続" }), "settings: Stripe で口座を接続");
    await inside(payout.getByRole("combobox", { name: "既存の口座を使う" }), "settings: 既存の口座");
    await inside(payout.getByRole("button", { name: "共有する" }), "settings: 共有する");
    await expect(providerPanel(page).getByRole("button", { name: "審査を申請" })).toHaveCount(0);
    // Inputs stay 16px on phones (iOS does not zoom in).
    expect(await payout.getByRole("combobox", { name: "既存の口座を使う" }).evaluate((select) => getComputedStyle(select).fontSize)).toBe("16px");
    await inside(providerPanel(page).getByRole("link", { name: "販売者情報を確認・編集" }), "settings: 販売者情報を確認・編集");
  });
});

test.describe("this site's ledger (?mock=site-sales)", () => {
  async function openPreview(page: Page) {
    await signIn(page, "?mock=site-sales");
    await page.goto("/host/sales?providerId=sample-provider-kitchen");
  }

  test("the merged reservation rows and the chart share one received amount", async ({ page }) => {
    await openPreview(page);
    const october = summary(page, "2026年10月");
    await expect(october.getByText("¥96,000", { exact: true })).toBeVisible();
    for (const value of ["売上 ¥145,000", "− 手数料 ¥14,000", "− 返金 ¥35,000"]) await expect(october.getByText(value, { exact: true })).toBeVisible();
    await expect(monthNav(page).getByRole("link", { name: "2026年10月 受取額 ¥96,000" })).toHaveAttribute("aria-current", "date");
    const rows = lines(page, "2026年10月");
    await expect(rows.getByRole("button", { name: /Mateo García/ })).toContainText("¥10,800");
    await expect(rows.getByRole("button", { name: /Hannah Kim/ })).toContainText("返金済み");
    await expect(rows.getByRole("button", { name: /Hannah Kim/ })).toContainText("¥0");
    await expect(rows.getByRole("button", { name: /Emma Wilson/ })).toContainText("確認待ち");
    await expect(rows.getByRole("button", { name: /Nina Tan/ })).toContainText("NIHOサポート");
    await expect(rows.getByRole("button", { name: /Sam Reed/ })).toContainText("完全代行");
    await expect(page.getByText("一部返金で戻る", { exact: false })).toHaveCount(0);
    await expect(page.getByText("Experience予約の決済費用精算", { exact: false })).toHaveCount(0);

    const partial = rows.getByRole("button", { name: /Lucas Martin/ });
    await partial.focus();
    await partial.press("Enter");
    const detail = page.getByRole("dialog", { name: "予約の内訳" });
    await expect(detail).toBeVisible();
    await expect(detail.getByText("¥6,300")).toBeVisible();
    await expect(detail.getByText("一部返金で戻る", { exact: false })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(detail).toBeHidden();
    await expect(partial).toBeFocused();

    const september = monthNav(page).getByRole("link", { name: "2026年9月 受取額 ¥32,400" });
    await september.focus();
    await september.press("Enter");
    await expect(page).toHaveURL(/providerId=sample-provider-kitchen&month=2026-09$/);
    await expect(summary(page, "2026年9月")).toContainText("無料予約 1件");
    await expect(summary(page, "2026年9月")).not.toContainText("返金");
    await monthNav(page).getByRole("link", { name: /^2026年8月 / }).click();
    await expect(summary(page, "2026年8月").getByText("—", { exact: true })).toBeVisible();
    await monthNav(page).getByRole("link", { name: "前の6か月" }).click();
    await expect(page).toHaveURL(/month=2026-04$/);
    await monthNav(page).getByRole("link", { name: "次の6か月" }).click();
    await expect(page).toHaveURL(/month=2026-05$/);
  });

  test("the next-payout card opens the breakdown, and the payouts tab uses the selected month's payouts", async ({ page }) => {
    await openPreview(page);
    // The card is the second-biggest thing (#818, #843): its own surface, one sentence about what reaches the account.
    const card = nextPayout(page);
    await expect(card).toContainText("¥38,000");
    await expect(card).toContainText("10月23日 着金予定");
    await expect(card).toContainText("口座に届く額。ほかのサイトの分も含みます");
    await card.focus();
    await card.press("Enter");
    const breakdown = page.getByRole("dialog", { name: "入金の内訳" });
    await expect(breakdown).toBeVisible();
    await expect(breakdown).toContainText("NIHO で販売した体験の分も、この口座に入ります。");
    await expect(breakdown.locator("dd")).toHaveText(["¥38,000", "10月23日 着金予定", "¥42,500", "¥52,300"]);
    await page.keyboard.press("Escape");
    await expect(breakdown).toBeHidden();
    await expect(card).toBeFocused();

    await ledgerSwitch(page, "予約ごと").focus();
    await page.keyboard.press("Tab");
    await expect(ledgerSwitch(page, "入金")).toBeFocused();
    await page.keyboard.press("Enter");
    const payouts = payoutLines(page);
    await expect(payouts).toBeVisible();
    await expect(payouts.getByRole("listitem").filter({ hasText: "送金中" })).toContainText("¥38,000");
    await expect(payouts.getByRole("link", { name: /Stripe で入金の明細を見る/ })).toBeVisible();

    await monthNav(page).getByRole("link", { name: /^2026年9月 / }).click();
    await expect(summary(page, "2026年9月")).toBeVisible();
    await nextPayout(page).click();
    const september = page.getByRole("dialog", { name: "入金の内訳" });
    await expect(september).toContainText("¥58,400");
    await expect(september).not.toContainText("Stripe 残高");
    // 入金の一覧を見る: closes the breakdown and shows the payouts under 明細.
    await september.getByRole("button", { name: "入金の一覧を見る" }).click();
    await expect(september).toBeHidden();
    await expect(ledgerSwitch(page, "入金")).toHaveAttribute("aria-pressed", "true");
    await expect(payoutLines(page)).toBeVisible();
  });

  test("has no WCAG 2.2 AA violations", async ({ page }) => {
    await openPreview(page);
    await expect(summary(page, "2026年10月")).toBeVisible();
    await audit(page, "/host/sales");
    await lines(page, "2026年10月").getByRole("button", { name: /Lucas Martin/ }).click();
    await expect(page.getByRole("dialog", { name: "予約の内訳" })).toBeVisible();
    await audit(page, "/host/sales reservation detail");
    await page.keyboard.press("Escape");
    await nextPayout(page).click();
    await expect(page.getByRole("dialog", { name: "入金の内訳" })).toBeVisible();
    await audit(page, "/host/sales payout breakdown");
  });

  for (const width of [320, 360, 390, 1240]) {
    test(`keeps the amounts, chart and detail in the viewport at ${width}px`, async ({ page }, testInfo) => {
      test.skip(isDesktop(testInfo.project.name) !== (width === 1240));
      await page.setViewportSize({ width, height: 800 });
      await openPreview(page);
      await expect(summary(page, "2026年10月")).toBeVisible();
      expect(await overflowX(page)).toBeLessThanOrEqual(0);
      const card = nextPayout(page);
      const summaryBox = await summary(page, "2026年10月").boundingBox();
      const cardBox = await card.boundingBox();
      expect(summaryBox && cardBox && (width === 1240 ? cardBox.x > summaryBox.x : cardBox.y > summaryBox.y)).toBe(true);
      await lines(page, "2026年10月").getByRole("button", { name: /Sam Reed/ }).click();
      const panel = page.getByRole("dialog", { name: "予約の内訳" });
      await expect(panel.getByText("11月30日支払期日")).toBeVisible();
      const box = await panel.boundingBox();
      expect(box && box.x >= 0 && box.x + box.width <= width).toBe(true);
      expect(box && (width === 1240 ? box.x > 0 && box.y === 0 : box.x === 0 && box.y + box.height === 800)).toBe(true);
    });
  }
});
