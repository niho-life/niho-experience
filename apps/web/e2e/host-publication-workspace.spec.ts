import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { build } from "vite";

// Exercise the real host component with synthetic responses; no host account or live API.
const ORIGIN = "https://publication.example.test";
let bundle: string;
test.beforeAll(async () => {
  const result = await build({
    configFile: false, envDir: false, logLevel: "error",
    root: fileURLToPath(new URL("..", import.meta.url)),
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)), "next/image": fileURLToPath(new URL("./fixtures/next-image.tsx", import.meta.url)) } },
    define: { "process.env.NODE_ENV": JSON.stringify("development") },
    build: {
      lib: { entry: fileURLToPath(new URL("./fixtures/host-publication-client.tsx", import.meta.url)), name: "HostPublicationTest", formats: ["iife"] },
      write: false, minify: false,
    },
  });
  const outputs = Array.isArray(result) ? result : "output" in result ? [result] : [];
  const chunk = outputs.flatMap((output) => output.output).find((output) => output.type === "chunk");
  if (!chunk) throw new Error("Synthetic publication client was not built");
  bundle = chunk.code;
});

test("an admin can choose instant payment when preparing a managed experience", async ({ page }) => {
  await page.route(`${ORIGIN}/`, (route) => route.fulfill({ contentType: "text/html", body: '<!doctype html><meta charset="utf-8"><div id="root"></div>' }));
  await page.route(`${ORIGIN}/synthetic/products`, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ json: { products: [], managedSalesAvailable: true } });
    } else {
      await route.fulfill({ status: 201, json: { product: { id: "synthetic-product" } } });
    }
  });
  await page.goto(`${ORIGIN}/`);
  await page.evaluate(() => Object.defineProperty(globalThis, "process", { value: { env: { NODE_ENV: "development" } } }));
  await page.addScriptTag({ content: bundle });
  await page.evaluate(() => window.mountHostPublication(true));

  await page.getByLabel("公開URL用の英数字slug").fill("synthetic-managed");
  await page.getByLabel("商品名（公開用）").fill("Synthetic managed experience");
  await page.getByLabel("大人1人の基本料金（税込・円）").fill("10000");
  await page.getByRole("checkbox", { name: /この体験をNIHO完全代行/ }).check();
  await page.getByRole("checkbox", { name: "開催枠ごとに1組貸切にする" }).check();
  await expect(page.getByText(/開催月末締め・翌月末日払い/)).toBeVisible();
  const agreement = page.getByRole("checkbox", { name: /書面・メッセージで条件を明示/ });
  const submit = page.getByRole("button", { name: "下書きを作成" });
  await expect(submit).toBeDisabled();
  await page.getByLabel("予約の受付方法").selectOption("INSTANT");
  await expect(submit).toBeDisabled();
  await agreement.check();
  await expect(submit).toBeEnabled();

  const sent = page.waitForRequest((request) => request.url() === `${ORIGIN}/synthetic/products` && request.method() === "POST");
  await submit.click();
  expect((await sent).postDataJSON()).toMatchObject({
    managedSales: { enabled: true, acceptanceMode: "INSTANT", privateGroup: true, sellerConfirmationMethod: "WRITTEN" },
  });
});

type Page = import("@playwright/test").Page;

const baseProduct = (over: Record<string, unknown> = {}, content: Record<string, unknown> = {}) => ({
  id: "synthetic-product", version: "1", status: "DRAFT", publicationNeedsUpdate: false,
  publicationBlockers: [], sellerDisplayName: "Synthetic seller", saleTerms: null, offers: [], media: [],
  draft: { slug: "synthetic-product", publicTitle: "Synthetic product", currency: "JPY", unitAmount: 5000, content: {
    ja: { title: "合成の商品", lead: "合成の紹介", description: "合成の説明", language: "日本語", highlights: ["一つ目"], included: [], notIncluded: [], knowBeforeYouGo: [], notSuitableFor: [], timeline: [] },
    lead: "Synthetic lead", description: "Synthetic description", facts: { language: "English" },
    highlights: ["First"], included: [], notIncluded: [], knowBeforeYouGo: [], notSuitableFor: [], ...content,
  } },
  ...over,
});

// Mounts the host editor on synthetic responses. PATCH answers with the posted draft so the form is level with the server again.
async function mountHost(
  page: Page,
  product: ReturnType<typeof baseProduct>,
  patches: Array<Record<string, unknown>> = [],
  translations: Array<Record<string, unknown>> = [],
  options: { owner?: boolean; embedEnabled?: boolean; host?: "members"; guideResponse?: Record<string, unknown>; guidePutResponse?: Record<string, unknown>; guideSaves?: Array<Record<string, unknown>>; guideSaveStatus?: number } = {},
) {
  let providerMediaReads = 0;
  await page.route(`${ORIGIN}/`, (route) => route.fulfill({ contentType: "text/html", body: '<!doctype html><meta charset="utf-8"><div id="root"></div>' }));
  await page.route(`${ORIGIN}/synthetic/products/synthetic-product`, async (route) => {
    if (route.request().method() === "PATCH") {
      const posted = route.request().postDataJSON() as { draft: Record<string, unknown> };
      patches.push(posted.draft);
      await route.fulfill({ json: { product: { ...product, version: "2", draft: { ...product.draft, ...posted.draft } } } });
    } else await route.fulfill({ json: { product } });
  });
  await page.route(`${ORIGIN}/synthetic/products/synthetic-product/translation`, async (route) => {
    translations.push(route.request().postDataJSON() as Record<string, unknown>);
    const posted = translations.at(-1) as { english?: Record<string, unknown> };
    await route.fulfill({ json: { sourceFingerprint: "e".repeat(64), japanese: { ...(posted.english ?? {}), title: "翻訳された商品", lead: "翻訳された紹介", description: "翻訳された説明", language: "日本語" } } });
  });
  await page.route(`${ORIGIN}/host/api/provider-media*`, (route) => {
    providerMediaReads += 1;
    return route.fulfill({ json: { providerMedia: { version: 1, assets: [] } } });
  });
  await page.route(`${ORIGIN}/host/api/products/synthetic-product/booking-guide`, async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: options.guideResponse ?? { bookingGuide: { version: 3, guide: null, updatedAtUtc: null } } });
    const posted = route.request().postDataJSON() as Record<string, unknown>;
    options.guideSaves?.push(posted);
    return route.fulfill({ status: options.guideSaveStatus ?? 200, json: options.guidePutResponse ?? { bookingGuide: { version: 4, guide: posted.guide, updatedAtUtc: "2026-11-29T00:00:00.000Z" } } });
  });
  await page.route(`${ORIGIN}/host/api/products/synthetic-product/classification`, (route) => route.fulfill({ status: 404, json: {} }));
  await page.goto(`${ORIGIN}/`);
  await page.evaluate(() => Object.defineProperty(globalThis, "process", { value: { env: { NODE_ENV: "development" } } }));
  await page.addScriptTag({ content: bundle });
  await page.evaluate((value) => window.mountHostPublication(false, value.host, value.owner ?? true, value.embedEnabled ?? true), options);
  return { providerMediaReads: () => providerMediaReads };
}

test("the host editor opens on the English tab with four in-page tabs and translates only into English", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await mountHost(page, baseProduct());
  await expect(page.getByRole("tab")).toHaveText(["体験ページ", "料金・予約", "日程", "掲載設定"]);
  // 英語 first; a draft that never remembered a Japanese version also shows the small mark in its name.
  await expect(page.getByRole("group", { name: "原稿の言語" }).getByRole("button").first()).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Synthetic product");
  await expect(page.getByText("/experiences/synthetic-product", { exact: false })).toBeVisible();
  await expect(page.getByText("（公開前）", { exact: true })).toBeVisible();
  await expect(page.getByText("公開ページを見る", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "そのほかの操作" })).toHaveCount(0);
  await expect(page.getByText(/入力済み/)).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "このページの項目" })).toHaveCount(0);
  const status = page.getByRole("button", { name: "公開状態: 下書き" });
  await status.click();
  await expect(page.getByRole("switch", { name: "ページを公開" })).not.toBeChecked();
  await expect(page.getByRole("switch", { name: "予約を受け付ける" })).not.toBeChecked();
  await expect(page.getByRole("switch", { name: "予約を受け付ける" })).toBeDisabled();
  await expect(page.getByText("ページを公開すると選べます")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "日本語から翻訳", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "英語から翻訳", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "日本語", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("合成の商品");
  await expect(page.getByRole("button", { name: "日本語から翻訳", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "英語から翻訳", exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "集合の概要" })).toHaveCount(0);
  for (const name of ["料金・予約", "日程", "掲載設定", "体験ページ"]) await page.getByRole("tab", { name }).click();
  expect(errors).toEqual([]);
});

test("host-wide photos and logos are edited in the host profile, not the experience editor", async ({ page }) => {
  const { providerMediaReads } = await mountHost(page, baseProduct());
  const hostSection = page.locator("#publication-host");
  await expect(hostSection.getByText("ホストのプロフィールは設定で編集できます。", { exact: true })).toBeVisible();
  await expect(hostSection.getByRole("link", { name: "ホストのプロフィールを編集" })).toHaveAttribute("href", "/host/profile");
  await expect(page.locator("#publication-photos")).toBeVisible();
  await expect(page.getByText("提供者写真", { exact: true })).toHaveCount(0);
  await expect(page.getByText("事業者ロゴ", { exact: true })).toHaveCount(0);
  expect(providerMediaReads()).toBe(0);
});

test("editing the address keeps the public link on the saved publication", async ({ page }) => {
  await mountHost(page, baseProduct({ status: "PUBLISHED", bookingOpen: true }));

  await expect(page.getByRole("link", { name: "https://experience.example/experiences/synthetic-product", exact: true })).toHaveAttribute("href", "/experiences/synthetic-product");
  await page.getByRole("tab", { name: "掲載設定" }).click();
  await page.getByRole("button", { name: "変更", exact: true }).click();
  await page.getByRole("textbox", { name: "ページのアドレス", exact: true }).fill("new-unsaved-slug");
  await expect(page.getByRole("textbox", { name: "ページのアドレス", exact: true })).toHaveValue("new-unsaved-slug");
  await expect(page.getByRole("link", { name: "https://experience.example/experiences/synthetic-product", exact: true })).toHaveAttribute("href", "/experiences/synthetic-product");
  await expect(page.getByRole("link", { name: "https://experience.example/experiences/new-unsaved-slug", exact: true })).toHaveCount(0);
});

test("an unavailable current public address is shown without a link", async ({ page }) => {
  const draftAddress = "https://experience.example/experiences/synthetic-product";
  await mountHost(page, baseProduct({ status: "PUBLISHED", bookingOpen: true, publicationNeedsUpdate: true }));

  await expect(page.getByText(draftAddress, { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: draftAddress, exact: true })).toHaveCount(0);
});

test("rows are typed one per line, empty rows are dropped on save, and saving confirms the English", async ({ page }) => {
  const patches: Array<Record<string, unknown>> = [];
  await mountHost(page, baseProduct(), patches);
  // Both languages are written and nothing remembers the Japanese yet: the notice is there, and saving does not hide it.
  await expect(page.getByText("日本語を変えたあと、英語は変わっていません")).toBeVisible();
  await page.getByRole("button", { name: "このままでよい" }).click();
  const group = page.getByRole("group", { name: "見どころ" });
  await group.getByRole("textbox", { name: "見どころ 1" }).fill("Second");
  await group.getByRole("button", { name: "＋ 行を足す" }).click();
  await expect(group.getByRole("textbox", { name: "見どころ 2" })).toBeFocused();
  await expect(page.getByText("未保存の変更があります")).toBeVisible();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText("未保存の変更があります")).toHaveCount(0);
  expect(patches).toHaveLength(1);
  const content = patches[0]!.content as { highlights: string[]; translation: Record<string, string>; languageSync: { englishSourceFingerprint: string } };
  expect(content.highlights).toEqual(["Second"]);
  expect(content.translation.confirmedSourceFingerprint).toMatch(/^[0-9a-f]{64}$/);
  expect(content.languageSync.englishSourceFingerprint).toBe(content.translation.sourceFingerprint);
  await expect(group.getByRole("textbox")).toHaveCount(1);
  await expect(page.getByText("日本語を変えたあと、英語は変わっていません")).toHaveCount(0);
});

test("Enter in a row moves on and never saves", async ({ page }) => {
  const patches: Array<Record<string, unknown>> = [];
  await mountHost(page, baseProduct(), patches);
  const group = page.getByRole("group", { name: "見どころ" });
  await group.getByRole("textbox", { name: "見どころ 1" }).press("Enter");
  await expect(group.getByRole("textbox", { name: "見どころ 2" })).toBeFocused();
  await group.getByRole("textbox", { name: "見どころ 2" }).fill("Second");
  await group.getByRole("textbox", { name: "見どころ 1" }).press("Enter");
  await expect(group.getByRole("textbox", { name: "見どころ 2" })).toBeFocused();
  await expect(group.getByRole("textbox")).toHaveCount(2);
  expect(patches).toHaveLength(0);
});

test("a Japanese change after the English was made level is told on the English tab only, and 「このままでよい」 clears it", async ({ page }) => {
  await mountHost(page, baseProduct({}, { languageSync: { englishSourceFingerprint: "older-japanese" } }));
  await expect(page.getByText("日本語を変えたあと、英語は変わっていません")).toBeVisible();
  // The page has no stylesheet here: the dot is in the page but has no size.
  await expect(page.getByRole("img", { name: "日本語のほうが新しい" })).toHaveCount(1);
  await page.getByRole("button", { name: "日本語", exact: true }).click();
  await expect(page.getByText("日本語を変えたあと、英語は変わっていません")).toHaveCount(0);
  await page.getByRole("group", { name: "原稿の言語" }).getByRole("button").first().click();
  await page.getByRole("button", { name: "このままでよい" }).click();
  await expect(page.getByText("日本語を変えたあと、英語は変わっていません")).toHaveCount(0);
  await expect(page.getByText("未保存の変更があります")).toBeVisible();
});

test("a Japanese-only page opens on Japanese, still has the English tab marked 掲載しない, and asks one description", async ({ page }) => {
  await mountHost(page, baseProduct({}, { japaneseOnly: true, enTitleDraft: "Draft title" }));
  const tabs = page.getByRole("group", { name: "原稿の言語" }).getByRole("button");
  await expect(tabs).toHaveCount(2);
  await expect(tabs.nth(0)).toContainText("掲載しない");
  await expect(tabs.nth(1)).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("合成の商品");
  await tabs.nth(0).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Draft title");
  await page.getByRole("button", { name: "＋ 写真を追加" }).click();
  const dialog = page.getByRole("dialog", { name: "写真を追加" });
  await expect(dialog.getByRole("textbox", { name: "写真の説明（日本語）", exact: true })).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "写真の説明（英語）", exact: true })).toHaveCount(0);
  await expect(dialog.getByLabel("写真の用途")).toHaveCount(0);
});

test("English-only: saving sends an empty ja, keeps the Japanese in jaDraft and confirms the English; the last language cannot be unchecked", async ({ page }) => {
  const patches: Array<Record<string, unknown>> = [];
  await mountHost(page, baseProduct({}, { languageSync: { englishSourceFingerprint: "x" } }), patches);
  await page.getByRole("tab", { name: "掲載設定" }).click();
  await page.getByRole("checkbox", { name: /^日本語/ }).uncheck();
  await page.getByRole("checkbox", { name: /^英語/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "掲載言語は1つ以上必要です" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /^英語/ })).toBeChecked();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText("未保存の変更があります")).toHaveCount(0);
  expect(patches).toHaveLength(1);
  const content = patches[0]!.content as { englishOnly?: boolean; japaneseOnly?: boolean; ja: { title: string }; jaDraft: { title: string }; translation: Record<string, string>; languageSync?: unknown };
  expect(content.englishOnly).toBe(true);
  expect(content.japaneseOnly).toBeUndefined();
  expect(content.ja.title).toBe("");
  expect(content.jaDraft.title).toBe("合成の商品");
  expect(content.translation.confirmedSourceFingerprint).toMatch(/^[0-9a-f]{64}$/);
  expect(content.languageSync).toEqual({ englishSourceFingerprint: "x" });
  // The Japanese tab is still there as a draft, marked 掲載しない.
  await page.getByRole("tab", { name: "体験ページ" }).click();
  const tabs = page.getByRole("group", { name: "原稿の言語" }).getByRole("button");
  await expect(tabs.nth(1)).toContainText("掲載しない");
  await tabs.nth(1).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("合成の商品");
});

test("「英語から翻訳」 is on the Japanese tab, asks before replacing, and sends only the English", async ({ page }) => {
  const translations: Array<Record<string, unknown>> = [];
  await mountHost(page, baseProduct({}, { languageSync: { englishSourceFingerprint: "x" } }), [], translations);
  await expect(page.getByRole("button", { name: "英語から翻訳", exact: true })).toHaveCount(0);
  await page.getByRole("group", { name: "原稿の言語" }).getByRole("button").nth(1).click();
  await expect(page.getByRole("button", { name: "日本語から翻訳", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "英語から翻訳", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "今の日本語を置き換えますか？" });
  await dialog.getByRole("button", { name: "置き換える" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("翻訳された商品");
  await expect(page.getByText("英語から翻訳しました。内容を確かめてから保存してください。")).toBeVisible();
  expect(translations).toHaveLength(1);
  expect(Object.keys(translations[0]!)).toEqual(["english"]);
});

test("saving a Japanese-only page keeps its English title draft for translation", async ({ page }) => {
  const patches: Array<Record<string, unknown>> = [];
  const translations: Array<Record<string, unknown>> = [];
  await mountHost(page, baseProduct({}, { japaneseOnly: true, enTitleDraft: "Synthetic English title" }), patches, translations);
  await page.getByRole("button", { name: "日本語", exact: true }).click();
  await page.getByRole("textbox", { name: "ひとこと紹介", exact: true }).fill("更新した紹介文");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText("未保存の変更があります")).toHaveCount(0);
  expect(patches).toHaveLength(1);

  await page.getByRole("button", { name: "英語から翻訳", exact: true }).click();
  await page.getByRole("dialog", { name: "今の日本語を置き換えますか？" }).getByRole("button", { name: "置き換える" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("翻訳された商品");
  await expect(page.getByText("英語から翻訳しました。内容を確かめてから保存してください。")).toBeVisible();
  expect(translations).toHaveLength(1);
});

test("when the English is the source, a change to it is told on the Japanese tab only", async ({ page }) => {
  await mountHost(page, baseProduct({}, { languageSync: { japaneseSourceFingerprint: "older-english" } }));
  await expect(page.getByText("日本語を変えたあと、英語は変わっていません")).toHaveCount(0);
  await page.getByRole("group", { name: "原稿の言語" }).getByRole("button").nth(1).click();
  await expect(page.getByText("英語を変えたあと、日本語は変わっていません")).toBeVisible();
  await expect(page.getByRole("button", { name: "英語から翻訳し直す" })).toBeVisible();
  await page.getByRole("button", { name: "このままでよい" }).click();
  await expect(page.getByText("英語を変えたあと、日本語は変わっていません")).toHaveCount(0);
});

test("the photo dialog asks both descriptions on a page in both languages", async ({ page }) => {
  await mountHost(page, baseProduct());
  await page.getByRole("button", { name: "＋ 写真を追加" }).click();
  const dialog = page.getByRole("dialog", { name: "写真を追加" });
  await expect(dialog.getByRole("textbox", { name: "写真の説明（英語）", exact: true })).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "写真の説明（日本語）", exact: true })).toBeVisible();
  await expect(dialog.getByLabel("写真の用途")).toHaveCount(0);
});

test("the one band names the page blockers and marks only fields with missing publication requirements (#749)", async ({ page }) => {
  await mountHost(page, baseProduct({ publicationBlockers: ["SCHEDULE_REQUIRED", "PRICE_REQUIRED", "CONNECT_NOT_READY"] }));
  await expect(page.getByRole("button", { name: "ページを公開する", exact: true })).toBeDisabled();
  await expect(page.getByText("ページの公開には、料金が必要です。")).toBeVisible();
  await expect(page.getByRole("button", { name: "予約の受付を始める", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "足りない条件を確認" }).click();
  const dialog = page.getByRole("dialog", { name: "ページを公開するには、あと1つ必要です" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "入力する" })).toHaveCount(1);
  await dialog.getByRole("button", { name: "閉じる" }).click();
  await expect(page.getByRole("tab", { name: /料金・予約/ }).getByRole("img", { name: "確認が必要" })).toHaveCount(1);
  await expect(page.getByRole("tab", { name: /日程/ }).getByRole("img", { name: "確認が必要" })).toHaveCount(1);
});

test("only the booking reasons left: the page can be published, and starting bookings stays off with its reasons", async ({ page }) => {
  await mountHost(page, baseProduct({ publicationBlockers: ["SCHEDULE_REQUIRED", "CONNECT_NOT_READY"] }));
  await expect(page.getByRole("button", { name: "ページを公開する", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "予約の受付を始める", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "ページを公開する", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "体験のページを公開しますか？" })).toBeVisible();
});

test("with nothing missing the band offers only the current next step", async ({ page }) => {
  await mountHost(page, baseProduct());
  await expect(page.getByRole("button", { name: "予約の受付を始める", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "ページを公開する", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "体験のページを公開しますか？" })).toBeVisible();
});

test("the status pill keeps both off transitions behind publicationConfirmCopy dialogs", async ({ page }) => {
  await mountHost(page, baseProduct({ status: "PUBLISHED", bookingOpen: true }));
  await expect(page.getByText("公開ページを見る", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "/experiences/synthetic-product" })).toHaveAttribute("href", "/experiences/synthetic-product");
  await page.getByRole("button", { name: "公開状態: 公開中・予約受付中" }).click();
  await page.getByRole("switch", { name: "予約を受け付ける" }).click();
  await expect(page.getByRole("dialog", { name: "予約の受付を止めますか？" })).toContainText("ページは公開のまま");
  await page.getByRole("button", { name: "やめる" }).click();
  await page.getByRole("button", { name: "公開状態: 公開中・予約受付中" }).click();
  await page.getByRole("switch", { name: "ページを公開" }).click();
  await expect(page.getByRole("dialog", { name: "ページを止めますか？" })).toContainText("新しい予約も止まります");
});

test("a stopped experience resumes the page before the booking switch can be enabled", async ({ page }) => {
  await mountHost(page, baseProduct({ status: "STOPPED", bookingOpen: false }));
  await expect(page.getByRole("button", { name: "公開を再開する", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "公開状態: 停止中" }).click();
  await expect(page.getByRole("switch", { name: "予約を受け付ける" })).toBeDisabled();
  await page.getByRole("switch", { name: "ページを公開" }).click();
  const confirmation = page.getByRole("dialog", { name: "体験のページを公開しますか？" });
  await expect(confirmation).toContainText("予約の受付は、別に始めます。");
});

test("active switches wait for unsaved edits before stopping", async ({ page }) => {
  await mountHost(page, baseProduct({ status: "PUBLISHED", bookingOpen: true }));
  await page.getByLabel("体験名").fill("Changed title");
  await page.getByRole("button", { name: "公開状態: 公開中・予約受付中" }).click();
  await expect(page.getByRole("switch", { name: "ページを公開" })).toBeDisabled();
  await expect(page.getByRole("switch", { name: "予約を受け付ける" })).toBeDisabled();
  await expect(page.getByText("入力を保存すると操作できます").first()).toBeVisible();
});

test("「ページを公開する」 confirms manuscripts that were saved without a confirmation, with no edit needed", async ({ page }) => {
  // Written in both languages under the old screen but never confirmed: nothing is unsaved, and the server holds MANUSCRIPT_REQUIRED.
  const product = baseProduct({ publicationBlockers: ["MANUSCRIPT_REQUIRED"] });
  await mountHost(page, product);
  const drafts: Array<{ content: { translation?: Record<string, unknown> } }> = [];
  await page.route(`${ORIGIN}/synthetic/products/synthetic-product`, async (route) => {
    if (route.request().method() !== "PATCH") { await route.fallback(); return; }
    const posted = route.request().postDataJSON() as { draft: { content: { translation?: Record<string, unknown> } } };
    drafts.push(posted.draft);
    await route.fulfill({ json: { product: { ...product, version: "2", publicationBlockers: [], draft: { ...product.draft, ...posted.draft } } } });
  });
  await page.getByRole("button", { name: "ページを公開する", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "体験のページを公開しますか？" })).toBeVisible();
  expect(drafts).toHaveLength(1);
  const translation = drafts[0]!.content.translation ?? {};
  expect(typeof translation.sourceFingerprint).toBe("string");
  expect(translation.confirmedSourceFingerprint).toBe(translation.sourceFingerprint);
  expect(typeof translation.confirmedEnglishFingerprint).toBe("string");
});

test("the info tip opens a bubble and closes with Escape", async ({ page }) => {
  await mountHost(page, baseProduct());
  const tip = page.getByRole("button", { name: "写真の説明" });
  await tip.click();
  await expect(tip).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByText("1枚目が体験ページの表紙です。")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tip).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByText("1枚目が体験ページの表紙です。")).toBeHidden();
});

test("体験に出すメンバー keeps its public order across tabs and saves from the editor's one save bar", async ({ page }) => {
  const memberWrites: Array<{ selected: Array<{ providerId: string; memberId: string }>; expected: Array<{ providerId: string; memberId: string }> }> = [];
  const first = { providerId: "synthetic-provider", memberId: "member-one", name: "合成の一郎" };
  const second = { providerId: "synthetic-provider", memberId: "member-two", name: "合成の二郎" };
  await page.route(`${ORIGIN}/host/api/products/synthetic-product/members?providerId=synthetic-provider`, async (route) => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON() as typeof memberWrites[number];
      memberWrites.push(body);
      await route.fulfill({ json: { options: [first, second], selected: body.selected.map((item) => item.memberId === first.memberId ? first : second) } });
      return;
    }
    await route.fulfill({ json: { options: [first, second], selected: [first] } });
  });
  await mountHost(page, baseProduct(), [], [], { host: "members" });
  const members = page.getByRole("group", { name: "この体験に出すメンバー" });
  await members.getByRole("checkbox", { name: /合成の二郎/ }).check();
  await members.getByRole("button", { name: "合成の二郎を前へ" }).click();
  await expect(page.getByText("未保存の変更があります")).toBeVisible();
  await expect(page.getByRole("button", { name: "メンバーの選択を保存する" })).toHaveCount(0);
  await page.getByRole("tab", { name: "料金・予約" }).click();
  await page.getByRole("tab", { name: "体験ページ" }).click();
  await expect(members.getByRole("checkbox", { name: /合成の二郎/ })).toBeChecked();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect.poll(() => memberWrites.length).toBe(1);
  expect(memberWrites[0]!.selected.map((item) => item.memberId)).toEqual(["member-two", "member-one"]);
  expect(memberWrites[0]!.expected.map((item) => item.memberId)).toEqual(["member-one"]);
  await expect(page.getByText("未保存の変更があります")).toHaveCount(0);
});

test("体験に出すメンバー controls stay disabled during the editor's other save requests", async ({ page }) => {
  const first = { providerId: "synthetic-provider", memberId: "member-one", name: "合成の一郎" };
  const second = { providerId: "synthetic-provider", memberId: "member-two", name: "合成の二郎" };
  const memberWrites: Array<{ selected: Array<{ providerId: string; memberId: string }> }> = [];
  await page.route(`${ORIGIN}/host/api/products/synthetic-product/members?providerId=synthetic-provider`, async (route) => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON() as typeof memberWrites[number];
      memberWrites.push(body);
      await route.fulfill({ json: { options: [first, second], selected: body.selected.map((item) => item.memberId === first.memberId ? first : second) } });
      return;
    }
    await route.fulfill({ json: { options: [first, second], selected: [first] } });
  });
  await mountHost(page, baseProduct(), [], [], { host: "members" });
  const members = page.getByRole("group", { name: "この体験に出すメンバー" });
  await expect(members.getByRole("checkbox", { name: /合成の二郎/ })).toBeVisible();
  await members.getByRole("checkbox", { name: /合成の二郎/ }).check();
  await page.getByLabel("体験名").fill("更新中の商品名");

  let releasePatch!: () => void;
  let markPatchStarted!: () => void;
  const patchStarted = new Promise<void>((resolve) => { markPatchStarted = resolve; });
  const patchGate = new Promise<void>((resolve) => { releasePatch = resolve; });
  await page.route(`${ORIGIN}/synthetic/products/synthetic-product`, async (route) => {
    if (route.request().method() !== "PATCH") { await route.fallback(); return; }
    markPatchStarted();
    await patchGate;
    await route.fallback();
  });

  await page.getByRole("button", { name: "保存", exact: true }).click();
  await patchStarted;
  await expect(members.getByRole("checkbox", { name: /合成の一郎/ })).toBeDisabled();
  releasePatch();
  await expect.poll(() => memberWrites.length).toBe(1);
  expect(memberWrites[0]!.selected.map((item) => item.memberId)).toEqual(["member-one", "member-two"]);
  await expect(page.getByText("未保存の変更があります")).toHaveCount(0);
});

test("体験に出すメンバー keeps the live selection after a 409 and allows retry without reloading", async ({ page }) => {
  const first = { providerId: "synthetic-provider", memberId: "member-one", name: "合成の一郎" };
  const second = { providerId: "synthetic-provider", memberId: "member-two", name: "合成の二郎" };
  let reads = 0;
  await page.route(`${ORIGIN}/host/api/products/synthetic-product/members?providerId=synthetic-provider`, async (route) => {
    if (route.request().method() === "PUT") {
      await route.fulfill({ status: 409, json: { error: "CONFLICT" } });
      return;
    }
    reads += 1;
    await route.fulfill({ json: { options: [first, second], selected: [first] } });
  });
  await mountHost(page, baseProduct(), [], [], { host: "members" });
  const members = page.getByRole("group", { name: "この体験に出すメンバー" });
  await members.getByRole("checkbox", { name: /合成の二郎/ }).check();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(members.getByRole("checkbox", { name: /合成の一郎/ })).toBeChecked();
  await expect(members.getByRole("checkbox", { name: /合成の二郎/ })).toBeChecked();
  await expect(page.getByText("ほかの画面で体験に出すメンバーが変わりました。今の選択は保持しています。内容を確かめて、もう一度保存してください。", { exact: true })).toBeVisible();
  await expect(page.getByText("未保存の変更があります")).toBeVisible();
  expect(reads).toBe(2);
});

async function mountHostList(page: Page, host: "list" | "create", posts: Array<{ status: number; body: Record<string, unknown> }>, sent: Array<Record<string, unknown>>, products: Array<Record<string, unknown>> = []) {
  await page.route(`${ORIGIN}/`, (route) => route.fulfill({ contentType: "text/html", body: '<!doctype html><meta charset="utf-8"><div id="root"></div>' }));
  await page.route(`${ORIGIN}/synthetic/products`, async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { products } });
    sent.push(route.request().postDataJSON() as Record<string, unknown>);
    const next = posts.shift() ?? { status: 201, body: { product: { id: "created" } } };
    return route.fulfill({ status: next.status, json: next.body });
  });
  await page.goto(`${ORIGIN}/`);
  await page.evaluate(() => Object.defineProperty(globalThis, "process", { value: { env: { NODE_ENV: "development" } } }));
  await page.addScriptTag({ content: bundle });
  await page.evaluate((mode) => window.mountHostPublication(false, mode, true), host);
}

test("the list is a photo, name, price, language and publication status with a row link", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const product = baseProduct({
    status: "PUBLISHED", bookingOpen: true, publicationNeedsUpdate: true,
    media: [{ id: "cover-one", previewUrl: `${ORIGIN}/cover-one.jpg`, width: 960, height: 720, byteSize: 100, altText: "Cover", altTextJa: "表紙", publicCredit: null, position: 0, sourcePosition: 0, placement: "GALLERY" }],
  });
  const sent: Array<Record<string, unknown>> = [];
  await mountHostList(page, "list", [], sent, [product]);

  const list = page.getByRole("region", { name: "体験の一覧" });
  const row = list.getByRole("listitem");
  await expect(page.getByRole("button", { name: /体験を作成/ })).toBeVisible();
  await expect(page.getByText("あなたが販売する体験")).toHaveCount(0);
  await expect(row.getByRole("link")).toHaveAttribute("href", "/host/experiences/synthetic-product");
  await expect(row).toContainText("Synthetic product");
  await expect(row).toContainText("大人1人 ¥5,000 ・ 英語・日本語");
  await expect(row).toContainText("公開中・予約受付中");
  await expect(row).toContainText("未反映の変更あり");
  await expect(row.locator("img")).toHaveCount(1);
  await expect(row).not.toContainText("synthetic-product");
  await expect(row).not.toContainText("予約リンクをコピー");
  await expect(row).not.toContainText("自分のサイトに貼る");
  await expect(row).not.toContainText("置く場所");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  expect(sent).toEqual([]);
});

test("the status pill groups publication switches, referral link and embed entry", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { (window as Window & { copiedLink?: string }).copiedLink = text; } } });
  });
  await mountHost(page, baseProduct({ status: "PUBLISHED", bookingOpen: true }));
  await page.getByRole("button", { name: "公開状態: 公開中・予約受付中" }).click();
  const status = page.getByRole("dialog", { name: "公開状態を変更" });
  await expect(status.getByRole("switch", { name: "ページを公開" })).toBeChecked();
  await expect(status.getByRole("switch", { name: "予約を受け付ける" })).toBeChecked();
  await expect(status.getByRole("menuitem")).toHaveText(["予約リンクをコピー"]);
  await expect(status.getByRole("link", { name: "自分のサイトに貼る" })).toHaveAttribute("href", "/host/experiences/synthetic-product/embed");
  await status.getByRole("menuitem", { name: "予約リンクをコピー" }).click();
  await expect(status.getByRole("status")).toHaveText("予約リンクをコピーしました。");
  expect(await page.evaluate(() => (window as Window & { copiedLink?: string }).copiedLink))
    .toBe("https://experience.example/experiences/synthetic-product?utm_source=provider&utm_medium=referral");
  await expect(page.getByRole("button", { name: "そのほかの操作" })).toHaveCount(0);
  await expect(page.getByText("置く場所")).toHaveCount(0);
});

test("the embed entry sits last in listing settings and gives the reason when unavailable", async ({ page }) => {
  await mountHost(page, baseProduct({ status: "PUBLISHED", bookingOpen: true }));
  await page.getByRole("tab", { name: "掲載設定" }).click();
  const embed = page.locator("#publication-embed");
  await expect(embed).toContainText("自分のサイトに貼る");
  await expect(embed.getByRole("link", { name: "埋め込みコードを見る ›" })).toHaveAttribute("href", "/host/experiences/synthetic-product/embed");
  await expect(embed).toContainText("STUDIO・WordPress・Wix などで作ったサイトに、「Synthetic product」の予約を表示できます。");

  await mountHost(page, baseProduct({ status: "DRAFT" }));
  await page.getByRole("tab", { name: "掲載設定" }).click();
  const notPublished = page.locator("#publication-embed");
  await expect(notPublished.getByRole("button", { name: "埋め込みコードを見る ›" })).toBeDisabled();
  await expect(notPublished).toContainText("この体験を公開すると使えます。");
});

test("Japanese-only embeds are disabled with the right-top menu guidance, and the section is hidden when off", async ({ page }) => {
  await mountHost(page, baseProduct({ status: "PUBLISHED", bookingOpen: true }, { japaneseOnly: true }));
  await page.getByRole("tab", { name: "掲載設定" }).click();
  const japaneseOnly = page.locator("#publication-embed");
  await expect(japaneseOnly.getByRole("button", { name: "埋め込みコードを見る ›" })).toBeDisabled();
  await expect(japaneseOnly).toContainText("右上の ⋯ の「予約リンクをコピー」は使えます。");

  await mountHost(page, baseProduct({ status: "PUBLISHED", bookingOpen: true }), [], [], { embedEnabled: false });
  await page.getByRole("tab", { name: "掲載設定" }).click();
  await expect(page.locator("#publication-embed")).toHaveCount(0);
});

test("a booking guide saves independently with expectedVersion and stays available from both manuscript tabs", async ({ page }) => {
  const media = [{ id: "cover-one", previewUrl: `${ORIGIN}/cover-one.jpg`, width: 960, height: 720, byteSize: 100, altText: "Cover", altTextJa: "表紙", publicCredit: null, position: 0, sourcePosition: 0, placement: "GALLERY" }];
  const product = baseProduct({ media });
  const saves: Array<Record<string, unknown>> = [];
  const patches: Array<Record<string, unknown>> = [];
  await mountHost(page, product, patches, [], { guideSaves: saves });

  await page.getByRole("textbox", { name: "体験名", exact: true }).fill("Unsaved page title");
  await expect(page.getByText("未保存の変更があります")).toBeVisible();
  await expect(page.getByText("まだありません。予約者には集合の概要だけが届きます。")).toBeVisible();
  await page.getByRole("button", { name: "集合案内を書く" }).click();
  const dialog = page.getByRole("dialog", { name: "予約後に送る集合案内" });
  await dialog.getByRole("textbox", { name: "集合場所の目印" }).fill("赤い郵便ポストの前");
  await dialog.getByRole("textbox", { name: "住所" }).fill("神奈川県鎌倉市1-2-3");
  await dialog.getByRole("textbox", { name: "道順" }).fill("駅から海側へ歩きます。");
  await dialog.getByRole("textbox", { name: "入口・外観の説明" }).fill("青いのれんが目印です。");
  await dialog.getByRole("textbox", { name: "地図URL" }).fill("https://maps.example/meet");
  await dialog.getByRole("textbox", { name: "持ち物（1行に1つ）" }).fill("帽子\n飲み物");
  await dialog.getByRole("textbox", { name: "雨天時の案内" }).fill("雨天時は屋内で開催します。");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect.poll(() => saves.length).toBe(1);
  expect(saves[0]).toMatchObject({
    expectedVersion: 3,
    guide: {
      collectionOverview: "赤い郵便ポストの前", address: "神奈川県鎌倉市1-2-3", accessInstructions: "駅から海側へ歩きます。",
      entranceInstructions: "青いのれんが目印です。", mapUrl: "https://maps.example/meet", photoAssetId: "cover-one",
      itemsToBring: ["帽子", "飲み物"], weatherPlan: "雨天時は屋内で開催します。",
    },
  });
  expect(patches).toEqual([]);
  await expect(page.getByText("未保存の変更があります")).toBeVisible();
  await dialog.getByRole("button", { name: "閉じる" }).click();
  await page.getByRole("button", { name: "日本語", exact: true }).click();
  await expect(page.getByRole("heading", { name: "予約後に送る集合案内" })).toBeVisible();
});

test("non-owners can read a booking guide but cannot edit or save it", async ({ page }) => {
  const media = [{ id: "cover-one", previewUrl: `${ORIGIN}/cover-one.jpg`, width: 960, height: 720, byteSize: 100, altText: "Cover", altTextJa: "表紙", publicCredit: null, position: 0, sourcePosition: 0, placement: "GALLERY" }];
  await mountHost(page, baseProduct({ media }), [], [], { owner: false, guideResponse: { bookingGuide: { version: 3, guide: { collectionOverview: "郵便ポスト前", address: "鎌倉", accessInstructions: "駅から歩く", entranceInstructions: "青いのれん", mapUrl: null, photoAssetId: "cover-one", itemsToBring: [], weatherPlan: "" }, updatedAtUtc: null } } });
  await page.getByRole("button", { name: "集合案内を編集" }).click();
  const dialog = page.getByRole("dialog", { name: "予約後に送る集合案内" });
  await expect(dialog.getByRole("textbox", { name: "集合場所の目印" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "保存", exact: true })).toHaveCount(0);
  await expect(dialog).toContainText("閲覧のみです。保存はオーナーが行えます。");
});

test("体験を作成 opens a dialog on the list and sends the name, price and an address made from the name", async ({ page }) => {
  const sent: Array<Record<string, unknown>> = [];
  await mountHostList(page, "list", [], sent);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "体験を作成" }).click();
  const dialog = page.getByRole("dialog", { name: "体験を作成" });
  await expect(dialog.getByRole("checkbox", { name: "英語" })).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: "日本語" })).not.toBeChecked();
  await dialog.getByRole("checkbox", { name: "日本語" }).check();
  await dialog.getByRole("checkbox", { name: "英語" }).uncheck();
  await dialog.getByRole("textbox", { name: "体験名", exact: true }).fill("Cook and Share a Community Dinner with Kamakura Locals");
  await dialog.getByRole("textbox", { name: "大人1人の料金（税込・円）", exact: true }).fill("3500");
  await dialog.getByRole("button", { name: "作成" }).click();
  await expect.poll(() => sent.length).toBe(1);
  const body = sent[0] as { slug: string; publicTitle: string; unitAmount: number; content: { japaneseOnly?: boolean; ja: { title: string } }; managedSales?: unknown };
  expect(body.slug).toBe("cook-and-share-a-community-dinner");
  expect(body.publicTitle).toBe("Cook and Share a Community Dinner with Kamakura Locals");
  expect(body.unitAmount).toBe(3500);
  expect(body.content.japaneseOnly).toBe(true);
  expect(body.content.ja.title).toBe(body.publicTitle);
  expect(body.managedSales).toBeUndefined();
});

test("the create dialog tries a conflicting address once more with four digits", async ({ page }) => {
  const sent: Array<Record<string, unknown>> = [];
  await mountHostList(page, "create", [{ status: 409, body: { error: { code: "VERSION_CONFLICT" } } }], sent);
  const dialog = page.getByRole("dialog", { name: "体験を作成" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("textbox", { name: "体験名", exact: true }).fill("Tea ceremony");
  await dialog.getByRole("textbox", { name: "大人1人の料金（税込・円）", exact: true }).fill("0");
  await dialog.getByRole("button", { name: "作成" }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[0]!.slug).toBe("tea-ceremony");
  expect(sent[1]!.slug).toMatch(/^tea-ceremony-\d{4}$/);
  // Only English is checked by default: an English-only draft with no ja.
  const content = sent[1]!.content as { japaneseOnly?: boolean; englishOnly?: boolean; ja?: unknown };
  expect(content.japaneseOnly).toBeUndefined();
  expect(content.englishOnly).toBe(true);
  expect(content.ja).toBeUndefined();
});
