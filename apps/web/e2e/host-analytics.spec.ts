import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// 分析 (#946) on synthetic data (mock mode, src/host/mock/analytics.ts): today is 2026-10-21 and counting started on 2026-08-01, so
// 30日 is compared with the 30 days before and 90日 starts part way. Share links live in the server's memory: each test makes and
// deletes its own, named after the project, and never touches the seeded two.

const isDesktop = (projectName: string) => projectName === "host-desktop";
const menu = (page: Page) => page.getByRole("navigation", { name: "ホストのメニュー" });
const section = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const overflowX = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function signIn(page: Page, query = "") {
  await page.goto(`/host/auth/mock-login${query}`);
  await page.waitForURL(/\/host\/(bookings|experiences|calendar|menu)(\?|$)/);
}

async function openAnalytics(page: Page, projectName: string) {
  if (isDesktop(projectName)) {
    await menu(page).getByRole("link", { name: "分析" }).click();
  } else {
    await expect(menu(page).getByRole("link", { name: "分析" })).toHaveCount(0);
    await menu(page).getByRole("link", { name: "メニュー" }).click();
    await page.getByRole("main").getByRole("link", { name: "分析", exact: true }).click();
  }
  await expect(page).toHaveURL(/\/host\/analytics(\?|$)/);
  await expect(page.getByRole("heading", { level: 1, name: "分析" })).toBeVisible();
}

test("the OWNER reads まとめ, ファネル, 流入経路 and 体験別 for a period and one experience", async ({ page }, testInfo) => {
  await signIn(page);
  await openAnalytics(page, testInfo.project.name);
  if (!isDesktop(testInfo.project.name)) {
    // Phones go back to メニュー; メニュー stays the selected tab's place.
    await expect(page.getByRole("link", { name: "メニューへ戻る" })).toBeVisible();
  }
  await expect(page.locator("[data-analytics-period]")).toHaveText("9月21日〜10月20日（30日）・前の30日と比べています");
  await expect(page.getByRole("navigation", { name: "期間" }).getByRole("link", { name: "30日" })).toHaveAttribute("aria-current", "page");

  const kpis = page.getByRole("region", { name: "まとめ" });
  await expect(kpis.locator("[data-analytics-kpi]")).toHaveCount(4);
  await expect(kpis.locator('[data-analytics-kpi="views"]')).toContainText("閲覧");
  await expect(kpis.locator('[data-analytics-kpi="views"]')).toContainText("%");
  await expect(kpis.locator('[data-analytics-kpi="bookings"]')).toContainText("前 ");

  const funnel = section(page, "ファネル");
  await expect(funnel.getByRole("listitem")).toHaveCount(5);
  await expect(funnel.getByRole("listitem").first()).toContainText("閲覧");
  // Facts only (#947): each step's count and rate from the step before, no "biggest drop" mark.
  await expect(funnel).not.toContainText("最大の離脱");
  await expect(funnel.getByRole("listitem").nth(1)).toContainText("%");

  const sources = section(page, "流入経路");
  await expect(sources.locator('[data-analytics-source="niho_list"]').getByRole("rowheader")).toHaveText("NIHO Travel一覧・カテゴリ・ほかの体験");
  await expect(sources.getByRole("rowheader", { name: /共有リンク：Instagram のプロフィール/ })).toBeVisible();
  // Fewer than 5 people: folded together, never shown alone.
  await expect(sources.getByRole("rowheader", { name: /少ない経路/ })).toBeVisible();
  await expect(sources.getByRole("rowheader", { name: /^LINE/ })).toHaveCount(0);

  const experiences = section(page, "体験別");
  const dinner = experiences.getByRole("link", { name: /コミュニティディナー/ });
  await expect(dinner).toBeVisible();
  await expect(experiences.getByRole("link")).toHaveCount(2);
  await dinner.click();
  await expect(page).toHaveURL(/experience=community-dinner/);
  await expect(page.getByRole("combobox", { name: "体験" })).toHaveValue("community-dinner");
  await expect(section(page, "体験別")).toHaveCount(0);

  // Back to every experience from the select, and the period kept.
  await page.getByRole("navigation", { name: "期間" }).getByRole("link", { name: "7日" }).click();
  await expect(page.locator("[data-analytics-period]")).toHaveText("10月14日〜10月20日（7日）・前の7日と比べています");
  await expect(page).toHaveURL(/period=7/);
  await expect(page).toHaveURL(/experience=community-dinner/);
  await page.getByRole("combobox", { name: "体験" }).selectOption("");
  await expect(page).not.toHaveURL(/experience=/);
  await expect(page).toHaveURL(/period=7/);
  await expect(section(page, "体験別")).toBeVisible();

  // 90日 reaches back before counting started: said so, and nothing compared.
  await page.getByRole("navigation", { name: "期間" }).getByRole("link", { name: "90日" }).click();
  await expect(page.locator("[data-analytics-period]")).toHaveText("7月23日〜10月20日（90日）");
  await expect(page.getByRole("status").filter({ hasText: "8月1日から数えています" })).toBeVisible();
  await expect(kpis.locator('[data-analytics-kpi="views"]')).toContainText("前：まだ数えていません");
  expect(await overflowX(page)).toBeLessThanOrEqual(0);
});

test("ファクトとインサイト（#947）：ページはファクトだけ、NIHO の読み取りは末尾の「インサイト」にだけ", async ({ page }, testInfo) => {
  await signIn(page);
  await page.goto("/host/analytics?providerId=sample-provider-kitchen");
  await expect(page.locator("[data-analytics-period]")).toBeVisible();
  // 判定（良好・要改善）・ヒント・診断・体験別の一言は、どこにも無い
  await expect(page.getByRole("main")).not.toContainText(/良好|要改善|最大の離脱/);
  await expect(page.getByRole("region", { name: "ヒント" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "診断" })).toHaveCount(0);

  // 見つかり方のファクト（流入経路の下）：カードの表示とクリック、検索（合成の Search Console：10月18日まで）
  const discovery = section(page, "流入経路").locator("[data-analytics-discovery]");
  await expect(discovery).toContainText("カードの表示");
  await expect(discovery.locator("[data-analytics-search]")).toContainText("平均の掲載順位");

  const demand = section(page, "日程の需要");
  // mock の選ばれた日は、開催のある日と、満席になった日（10月30日に2人）だけ
  await expect(demand.locator("[data-analytics-unmet]")).toHaveText("満席の日に選ばれた日：10月30日（金）");
  // 一覧で日付を探した人（#965、ファクトの数だけ）：mock では夕食だけが一覧で探されている（1つなので合計も）。探したときの空きのまま
  const listSearch = demand.locator("[data-analytics-list-search]");
  await expect(listSearch).toContainText("一覧で日付を探した人");
  await expect(listSearch).toContainText("150人（うち開催なし 105人・満席 4人）");
  await expect(listSearch).toContainText("開催の無い日を一覧で探した人：10月24日（土）9人・10月25日（日）7人・10月26日（月）3人・10月28日（水）2人・10月31日（土）9人");
  await expect(listSearch).toContainText("満席の日を一覧で探した人：10月30日（金）4人");
  if (isDesktop(testInfo.project.name)) {
    const months = demand.getByRole("group", { name: "表示する月" });
    await expect(months.getByRole("button", { name: "11月" })).toHaveAttribute("aria-pressed", "true");
    await expect(demand.getByRole("cell", { name: /11月7日（土）：\d+人・開催なし/ })).toBeVisible();
    await months.getByRole("button", { name: "10月" }).click();
    await expect(demand.getByRole("cell", { name: /10月30日（金）：\d+人・満席/ })).toBeVisible();
  } else {
    await expect(demand.getByRole("list", { name: "よく選ばれた曜日" }).getByRole("listitem").first()).toContainText("金曜");
  }

  const engagement = section(page, "エンゲージメント");
  await expect(engagement.locator('[data-analytics-read="price"]')).toContainText("%");
  await expect(engagement).toContainText("滞在時間（中央値）");

  // 末尾の「インサイト」：NIHO の読み取りだと書き、事実 → 読み取り → 見てみる先
  const insights = section(page, "インサイト");
  await expect(insights).toContainText("数から読み取れることを、NIHO がまとめたものです。");
  const pickRate = insights.locator('[data-analytics-insight="pick_rate"]');
  await expect(pickRate).toContainText("日程を開いた人のうち、日付を選んだのは");
  await expect(pickRate).toContainText("かもしれません");
  await expect(pickRate.getByRole("link", { name: "カレンダーを見てみる" })).toHaveAttribute("href", /\/host\/calendar\?.*experience=community-dinner/);
  // インサイトはページの最後の節（ファクトのあと）
  const sections = await page.getByRole("main").locator("section[aria-labelledby] > div > h2, section[aria-labelledby] > h2").allTextContents();
  expect(sections.at(-1)).toBe("インサイト");
  expect(await overflowX(page)).toBeLessThanOrEqual(0);
});

test("検索（Search Console、#950）：つながっていれば数と取り込んだ最後の日・主な検索語、つながっていなければそう書く", async ({ page }) => {
  await signIn(page);
  await page.goto("/host/analytics?providerId=sample-provider-kitchen");
  const box = section(page, "流入経路").locator("[data-analytics-discovery]");
  await expect(box.locator("[data-analytics-search]")).toContainText(/\d[\d,]*回・クリック \d[\d,]*（\d+(\.\d)?%）・平均の掲載順位 \d+\.\d位/);
  await expect(box.locator("[data-analytics-search-through]")).toHaveText("〜10月18日まで");
  const queries = box.locator("[data-analytics-search-queries]");
  await queries.locator("summary").click();
  await expect(queries.getByRole("rowheader", { name: "kamakura cooking class" })).toBeVisible();
  // 1つの体験：その体験の検索語だけ
  await page.goto("/host/analytics?providerId=sample-provider-kitchen&experience=kintsugi");
  await section(page, "流入経路").locator("[data-analytics-search-queries] summary").click();
  await expect(section(page, "流入経路").getByRole("rowheader", { name: "kintsugi workshop kamakura" })).toBeVisible();
  await expect(section(page, "流入経路").getByRole("rowheader", { name: "kamakura cooking class" })).toHaveCount(0);

  await signIn(page, "?mock=search-off");
  await page.goto("/host/analytics?providerId=sample-provider-kitchen");
  await expect(section(page, "流入経路").locator("[data-analytics-search]")).toHaveText("検索のデータはまだつながっていません");
});

test("数え始める前でも、検索の数だけは出す（ほかの節は「まだ数えていません」、#950）", async ({ page }) => {
  await signIn(page);
  // サンプル工房（合成）：まだ数え始めていない
  await page.goto("/host/analytics?providerId=sample-provider-studio");
  await expect(page.getByRole("status").filter({ hasText: "まだ数えていません" })).toBeVisible();
  const sources = section(page, "流入経路");
  await expect(sources).toContainText("まだ数えていません");
  await expect(sources.locator("[data-analytics-discovery]")).toContainText("カードの表示");
  await expect(sources.locator("[data-analytics-search]")).toContainText("回・クリック");
  await expect(sources.locator("[data-analytics-search-through]")).toHaveText("〜10月18日まで");
  await expect(section(page, "日程の需要")).toContainText("まだ数えていません");
  await expect(section(page, "インサイト")).toContainText("まだ数えていません");
});

test("the OWNER makes a share link, copies it, sees its QR code and deletes it", async ({ page, context }, testInfo) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => undefined);
  await signIn(page);
  await page.goto("/host/analytics?providerId=sample-provider-kitchen");
  const links = section(page, "共有リンク");
  const placement = `e2e ${testInfo.project.name} ${Date.now()}`;

  await links.getByRole("button", { name: "リンクを作る" }).click();
  const dialog = page.getByRole("dialog", { name: "共有リンクを作る" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "リンクを作る" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("置き場所を書いてください。");
  await dialog.getByLabel("置き場所").fill(placement);
  await expect(dialog.getByRole("combobox", { name: "体験" })).toHaveValue("community-dinner");
  // Drafts have no public page to link to.
  await expect(dialog.getByRole("option")).toHaveCount(1);
  await dialog.getByRole("button", { name: "日本語のページ" }).click();
  await dialog.getByRole("button", { name: "リンクを作る" }).click();

  const created = page.getByRole("dialog", { name: "リンクを作りました" });
  await expect(created.locator("[data-share-link-url]")).toHaveText(/\/ja\/experiences\/kamakura-community-dinner\?l=[a-z0-9]{10}$/);
  const url = (await created.locator("[data-share-link-url]").textContent())!;
  await expect(created.getByRole("img", { name: `「${placement}」のリンクの QR コード` })).toBeVisible();
  await created.getByRole("button", { name: "コピー" }).click();
  await expect(created.getByText(/コピーしました|自動でコピーできませんでした/)).toBeVisible();
  const download = page.waitForEvent("download");
  await created.getByRole("button", { name: "画像を保存" }).click();
  expect((await download).suggestedFilename()).toMatch(/^niho-travel-qr-[a-z0-9]{10}\.png$/);
  await created.getByRole("button", { name: "閉じる" }).last().click();
  await expect(created).toHaveCount(0);

  const row = links.locator("[data-share-link]").filter({ hasText: placement });
  await expect(row).toContainText("鎌倉の地元の人と囲むコミュニティディナー・日本語");
  await expect(row).toContainText("閲覧 0");
  await row.getByRole("button", { name: "QR コード" }).click();
  await expect(row.getByRole("img", { name: `「${placement}」のリンクの QR コード` })).toBeVisible();
  expect(url).toContain("/ja/experiences/");

  await row.getByRole("button", { name: "消す" }).click();
  const confirm = page.getByRole("dialog", { name: "このリンクを消しますか" });
  await expect(confirm).toContainText(placement);
  await confirm.getByRole("button", { name: "消す" }).click();
  await expect(links.getByRole("status").filter({ hasText: `「${placement}」のリンクを消しました。` })).toBeVisible();
  await expect(row).toHaveCount(0);
  // もう無いリンクの 404 は、ホストを開けない 404 と分けて答える
  const gone = await page.evaluate(async (id) => {
    const response = await fetch(`/host/api/analytics/share-links/${id}?providerId=sample-provider-kitchen`, { method: "DELETE" });
    return { status: response.status, body: await response.json() };
  }, new URL(url).searchParams.get("l")!);
  expect(gone).toEqual({ status: 404, body: { error: "link_not_found" } });
  const unknownHost = await page.evaluate(async () => (await fetch("/host/api/analytics/share-links/abcdef1234?providerId=sample-provider-nowhere", { method: "DELETE" })).json());
  expect(unknownHost).toEqual({ error: "not_found" });
});

test("a COHOST reads 分析 and copies links, but cannot make or delete them", async ({ page }, testInfo) => {
  await signIn(page, "?mock=cohost");
  await openAnalytics(page, testInfo.project.name);
  const links = section(page, "共有リンク");
  await expect(links).toContainText("作る・消すのは、オーナーだけです。");
  await expect(links.getByRole("button", { name: "リンクを作る" })).toHaveCount(0);
  await expect(links.getByRole("button", { name: "消す" })).toHaveCount(0);
  await expect(links.locator("[data-share-link]").filter({ hasText: "Instagram のプロフィール" }).getByRole("button", { name: "コピー" })).toBeVisible();
  // The API says no as well (same origin, signed in).
  const status = await page.evaluate(async () => (await fetch("/host/api/analytics/share-links?providerId=sample-provider-kitchen", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ placement: "x", productId: "community-dinner", locale: "en" }),
  })).status);
  expect(status).toBe(403);
  const removed = await page.evaluate(async () => (await fetch("/host/api/analytics/share-links/igprofile7k?providerId=sample-provider-kitchen", { method: "DELETE" })).status);
  expect(removed).toBe(403);
});

test("an editor sees 分析 too; the screen and the share link dialog have no WCAG 2.2 AA violations", async ({ page }, testInfo) => {
  await signIn(page);
  await page.goto("/host/analytics?providerId=sample-provider-studio");
  await expect(page.getByRole("heading", { level: 1, name: "分析" })).toBeVisible();
  if (isDesktop(testInfo.project.name)) await expect(menu(page).getByRole("link", { name: "分析" })).toHaveAttribute("aria-current", "page");
  await expect(section(page, "共有リンク").getByRole("button", { name: "リンクを作る" })).toHaveCount(0);
  const audit = async (label: string) => {
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(results.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), label).toEqual([]);
  };
  await page.goto("/host/analytics?providerId=sample-provider-kitchen");
  await audit("analytics");
  await section(page, "共有リンク").getByRole("button", { name: "リンクを作る" }).click();
  await expect(page.getByRole("dialog", { name: "共有リンクを作る" })).toBeVisible();
  await audit("share link dialog");
});
