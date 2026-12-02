import { deflateSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { build } from "vite";

// Exercise the real host component with synthetic responses; no host account or live API.
const ORIGIN = "https://publication.example.test";
let bundle: string;
let style: string;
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
  const css = outputs.flatMap((output) => output.output).find((output) => output.type === "asset" && output.fileName.endsWith(".css"));
  if (!css || css.type !== "asset" || typeof css.source !== "string") throw new Error("Synthetic publication styles were not built");
  style = css.source;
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
  options: { owner?: boolean; embedEnabled?: boolean; host?: "members"; guideResponse?: Record<string, unknown>; guidePutResponse?: Record<string, unknown>; guideSaves?: Array<Record<string, unknown>>; guideSaveStatus?: number; localDraft?: Record<string, unknown>; url?: string; pageView?: (query: URLSearchParams) => { status?: number; json: unknown } } = {},
) {
  let providerMediaReads = 0;
  await page.route(`${ORIGIN}/`, (route) => route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>' }));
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
  if (options.pageView) {
    const answer = options.pageView;
    await page.route(`${ORIGIN}/host/api/products/synthetic-product/page-view*`, (route) => {
      const { status, json } = answer(new URL(route.request().url()).searchParams);
      return route.fulfill({ status: status ?? 200, json });
    });
  }
  await page.goto(`${ORIGIN}/`);
  await page.evaluate((value) => {
    Object.defineProperty(globalThis, "process", { value: { env: { NODE_ENV: "development" } } });
    if (value.localDraft) sessionStorage.setItem("experience-product-draft:synthetic-product", JSON.stringify(value.localDraft));
    if (value.url) window.history.replaceState(null, "", value.url);
  }, { localDraft: options.localDraft, url: options.url });
  await page.addStyleTag({ content: style });
  await page.addScriptTag({ content: bundle });
  await page.evaluate((value) => window.mountHostPublication(false, value.host, value.owner ?? true, value.embedEnabled ?? true), { host: options.host, owner: options.owner, embedEnabled: options.embedEnabled });
  return { providerMediaReads: () => providerMediaReads };
}

// 予約と掲載の項目は、その区分に切り替えてから開く（編集は2つの区分：体験ページ／予約と掲載）。
const BOOKING_SIDE = ["料金", "人数", "取消条件", "申込時の質問", "販売プラン", "掲載する言語", "ページのアドレス", "日本語の一覧での分類", "自分のサイトに貼る"];
async function openTab(page: Page, tab: "体験ページ" | "予約と掲載") {
  await page.getByRole("group", { name: "編集する内容" }).getByRole("button", { name: tab, exact: true }).click();
}
async function openEditor(page: Page, label: string) {
  const card = page.locator(`[data-editor-card][aria-label="${label}"]`);
  if (!(await card.count())) await openTab(page, BOOKING_SIDE.includes(label) ? "予約と掲載" : "体験ページ");
  await card.click();
  const sheet = page.getByRole("dialog", { name: label, exact: true });
  await expect(sheet).toBeVisible();
  return sheet;
}

test("the OWNER saves the guest date change setting separately from the cancellation terms", async ({ page }) => {
  let allowed = true;
  let rejectNextSave = true;
  const writes: boolean[] = [];
  await mountHost(page, baseProduct(), [], []);
  await page.route(`${ORIGIN}/synthetic/products/synthetic-product/guest-change-settings`, async (route) => {
    if (route.request().method() === "PUT") {
      const next = route.request().postDataJSON() as { allowed: boolean };
      writes.push(next.allowed);
      if (rejectNextSave) {
        rejectNextSave = false;
        return route.fulfill({ status: 503, json: {} });
      }
      allowed = next.allowed;
    }
    return route.fulfill({ json: { allowed } });
  });
  const sheet = await openEditor(page, "取消条件");
  const setting = sheet.getByRole("switch", { name: "予約者の日時変更を許可" });
  await expect(setting).toBeChecked();
  await setting.focus();
  await setting.press("Space");
  await expect(sheet.getByRole("alert")).toContainText("現在の設定を読み直しました");
  await expect(setting).toBeChecked();
  await setting.press("Space");
  await expect(setting).not.toBeChecked();
  await expect(sheet.getByRole("status")).toHaveText("設定を保存しました。");
  expect(writes).toEqual([false, false]);
  await page.keyboard.press("Escape");
  await openEditor(page, "取消条件");
  await expect(setting).not.toBeChecked();
  const results = await new AxeBuilder({ page }).include("dialog[data-host-experience-item-editor]").withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(results.violations.map((violation) => violation.id)).toEqual([]);
});

test("a non-owner gets no guest date change setting", async ({ page }) => {
  const reads: string[] = [];
  await page.route("**/guest-change-settings", (route) => {
    reads.push(route.request().url());
    return route.abort();
  });
  await mountHost(page, baseProduct(), [], [], { owner: false });
  const sheet = await openEditor(page, "取消条件");
  await expect(sheet.getByRole("switch", { name: "予約者の日時変更を許可" })).toHaveCount(0);
  expect(reads).toEqual([]);
});

test("the list shows the saved manuscript in the selected language and opens one item", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await mountHost(page, baseProduct());
  await expect(page.getByRole("group", { name: "編集する内容" }).getByRole("button")).toHaveText(["体験ページ", "予約と掲載"]);
  await expect(page.getByRole("group", { name: "原稿の言語" }).getByRole("button").first()).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("体験の編集");
  await expect(page.getByText("Synthetic product", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "ページを見る" })).toHaveCount(0);
  await page.getByRole("button", { name: "公開状態: 下書き" }).click();
  await expect(page.getByRole("switch", { name: "ページを公開" })).not.toBeChecked();
  await expect(page.getByRole("switch", { name: "予約を受け付ける" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "日本語", exact: true }).click();
  await expect(page.getByText("合成の商品", { exact: true })).toBeVisible();
  const editor = await openEditor(page, "体験名");
  await expect(page).toHaveURL(/edit=title/);
  await expect(editor.getByRole("textbox", { name: "体験名" })).toHaveValue("合成の商品");
  await expect(editor.getByRole("textbox", { name: "ひとこと紹介" })).toHaveCount(0);
  await expect(editor.getByRole("button", { name: "英語から翻訳する" })).toBeEnabled();
  // 変更が無いときは保存を出さない（#841）。
  await expect(editor.getByRole("button", { name: "保存" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(page.locator('[data-editor-card="title"]')).toBeFocused();
  expect(errors).toEqual([]);
});

test("mobile Back keeps edits when dismissed and discards them only after confirmation", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await mountHost(page, baseProduct(), [], [], { url: "/?providerId=synthetic&edit=title" });
  const editor = page.getByRole("dialog", { name: "体験名", exact: true });
  await expect(editor).toBeVisible();
  await expect(editor).toHaveJSProperty("open", true);
  await editor.getByRole("textbox", { name: "体験名" }).fill("Unsaved title");
  page.once("dialog", (dialog) => void dialog.dismiss());
  await page.evaluate(() => window.history.back());
  await expect(page).toHaveURL(/providerId=synthetic&edit=title/);
  await expect(editor.getByRole("textbox", { name: "体験名" })).toHaveValue("Unsaved title");
  page.once("dialog", (dialog) => void dialog.accept());
  await page.evaluate(() => window.history.back());
  await expect(page).toHaveURL(/providerId=synthetic$/);
  await expect(editor).toHaveCount(0);
  const reopened = await openEditor(page, "体験名");
  await expect(reopened.getByRole("textbox", { name: "体験名" })).toHaveValue("Synthetic product");
});

test("a restored draft saves only the opened item and keeps the remaining input", async ({ page }) => {
  const product = baseProduct();
  const patches: Array<Record<string, unknown>> = [];
  await mountHost(page, product, patches, [], { localDraft: {
    slug: product.draft.slug, title: "Restored title", unitAmount: "5000",
    content: { ...product.draft.content, lead: "Restored lead" }, terms: {}, media: [],
  } });
  await page.getByRole("button", { name: "続きから" }).click();
  const title = page.getByRole("dialog", { name: "体験名", exact: true });
  await expect(title.getByRole("textbox", { name: "体験名" })).toHaveValue("Restored title");
  await title.getByRole("button", { name: "保存", exact: true }).click();
  await expect(title).toHaveCount(0);
  expect(patches[0]).toMatchObject({ publicTitle: "Restored title", content: { lead: "Synthetic lead" } });
  await page.getByRole("button", { name: "続きから" }).click();
  const lead = page.getByRole("dialog", { name: "ひとこと紹介", exact: true });
  await expect(lead.getByRole("textbox", { name: "ひとこと紹介" })).toHaveValue("Restored lead");
  await lead.getByRole("button", { name: "保存", exact: true }).click();
  await expect(lead).toHaveCount(0);
  expect(patches[1]).toMatchObject({ publicTitle: "Restored title", content: { lead: "Restored lead" } });
});

test("a draft conflict reuses the winning version and retains only the user's item", async ({ page }) => {
  const original = baseProduct();
  const latest = baseProduct({ version: "2" }, { lead: "Other person's lead" });
  let submitted: { version: string; draft: Record<string, unknown> } | null = null;
  await mountHost(page, original);
  const title = await openEditor(page, "体験名");
  await title.getByRole("textbox", { name: "体験名" }).fill("My title");
  await page.route(`${ORIGIN}/synthetic/products/synthetic-product`, async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { product: latest } });
    const input = route.request().postDataJSON() as { version: string; draft: Record<string, unknown> };
    submitted = input;
    if (input.version === "1") return route.fulfill({ status: 409, json: { error: { code: "VERSION_CONFLICT" } } });
    return route.fulfill({ json: { product: { ...latest, version: "3", draft: { ...latest.draft, ...input.draft } } } });
  });
  await title.getByRole("button", { name: "保存", exact: true }).click();
  await expect(title.getByRole("textbox", { name: "体験名" })).toHaveValue("My title");
  await expect(title.getByRole("button", { name: "入力を破棄して最新を読み込む" })).toBeVisible();
  page.once("dialog", (dialog) => void dialog.accept());
  await title.getByRole("button", { name: "自分の入力を残して続ける" }).click();
  await title.getByRole("button", { name: "保存", exact: true }).click();
  await expect(title).toHaveCount(0);
  expect(submitted).toMatchObject({ version: "2", draft: { publicTitle: "My title", content: { lead: "Other person's lead" } } });
});

test("published photo edits update media first, then publish the same saved manuscript", async ({ page }) => {
  const media = [{ id: "cover-one", previewUrl: `${ORIGIN}/cover-one.jpg`, width: 960, height: 720, byteSize: 100, altText: "Cover", altTextJa: "表紙", publicCredit: null, position: 0, sourcePosition: 0, placement: "GALLERY" }];
  const original = baseProduct({ status: "PUBLISHED", bookingOpen: true, media });
  await mountHost(page, original);
  const writes: Array<{ method: string; body: Record<string, unknown> }> = [];
  const nextMedia = [{ ...media[0], altText: "New photo description" }];
  await page.route(`${ORIGIN}/synthetic/products/synthetic-product/media`, (route) => {
    writes.push({ method: route.request().method(), body: route.request().postDataJSON() });
    return route.fulfill({ json: { product: { ...original, media: nextMedia, version: "2", publicationNeedsUpdate: true } } });
  });
  await page.route(`${ORIGIN}/synthetic/products/synthetic-product`, async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    writes.push({ method: route.request().method(), body: route.request().postDataJSON() });
    return route.fulfill({ json: { product: { ...original, media: nextMedia, version: "3", draft: { ...original.draft, ...writes.at(-1)!.body.draft as object } }, publicationUpdated: true } });
  });
  const editor = await openEditor(page, "写真");
  await editor.getByRole("button", { name: "写真 1（表紙）を編集" }).click();
  await editor.getByRole("textbox", { name: "写真の説明" }).fill("New photo description");
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await expect(editor.getByRole("button", { name: "保存", exact: true })).toHaveCount(0);
  await expect(page.getByText("保存しました。公開ページも更新しました", { exact: true })).toBeVisible();
  expect(writes.map((write) => [write.method, write.body.version])).toEqual([["PUT", "1"], ["PATCH", "2"]]);
  expect(writes[1]!.body.draft).toMatchObject({ publicTitle: original.draft.publicTitle, content: { lead: "Synthetic lead" } });
});

test("first sale terms keep the party entry until its cancellation policy is selected", async ({ page }) => {
  const product = baseProduct({ publicationBlockers: ["CANCELLATION_TERMS_REQUIRED"] });
  await mountHost(page, product);
  const writes: Array<{ version: string; saleTerms: Record<string, unknown> }> = [];
  await page.route(`${ORIGIN}/synthetic/products/synthetic-product/sale-terms`, (route) => {
    const input = route.request().postDataJSON() as typeof writes[number];
    writes.push(input);
    return route.fulfill({ json: {
      product: { ...product, version: "2", publicationBlockers: [], saleTerms: {
        ...input.saleTerms, cancellationWindowMinutesBeforeStart: null, cancellationRefundBasisPoints: 0, minimumAttendance: null,
      } },
      publicationUpdated: false,
    } });
  });
  const party = await openEditor(page, "人数");
  await party.getByRole("textbox", { name: "1組の人数（下限）" }).fill("2");
  await party.getByRole("textbox", { name: "1組の人数（上限）" }).fill("8");
  await party.getByRole("button", { name: "保存", exact: true }).click();
  await expect(party).toHaveCount(0);
  expect(writes).toEqual([]);
  await page.getByRole("button", { name: "次：取消条件" }).click();
  const cancellation = page.getByRole("dialog", { name: "取消条件", exact: true });
  await cancellation.getByRole("radio", { name: "返金なし" }).check();
  await cancellation.getByRole("button", { name: "保存", exact: true }).click();
  await expect(cancellation).toHaveCount(0);
  expect(writes).toMatchObject([{ version: "1", saleTerms: { minimumParticipants: 2, maxPartySize: 8, cancellationPolicy: "NONE" } }]);
});

test("the editor fits narrow phones, tablets, and desktop with long text", async ({ page }) => {
  const title = "合成体験の長い商品名".repeat(20);
  const product = baseProduct({
    draft: { ...baseProduct().draft, publicTitle: title, content: { ...baseProduct().draft.content, description: title, knowBeforeYouGo: Array.from({ length: 8 }, () => title) } },
  });
  await mountHost(page, product);
  for (const width of [320, 360, 390, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 780 });
    const editor = await openEditor(page, "体験名");
    await expect(editor.getByRole("textbox", { name: "体験名" })).toHaveValue(title);
    const bounds = await editor.boundingBox();
    expect(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.keyboard.press("Escape");
    await expect(editor).toHaveCount(0);
    await expect(page).not.toHaveURL(/edit=title/);
  }
});

test("on a wide screen, with no item chosen, the page beside the list is what a traveller sees; no item opens by itself, and no address or history entry is made (#840)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const product = baseProduct({ publicationBlockers: ["MANUSCRIPT_REQUIRED"] }, { lead: "" });
  await mountHost(page, product);
  await expect(page.locator("[data-host-publication-preview]")).toBeVisible();
  await expect(page.getByRole("dialog", { name: "ひとこと紹介", exact: true })).toHaveCount(0);
  await expect(page).not.toHaveURL(/edit=/);
  await expect(page.locator('div:has(> [data-editor-card="lead"])')).toContainText("未入力");
  await expect(page.locator('[data-editor-card="lead"]')).not.toHaveAttribute("aria-current", "true");
});

test("leaving an item with unsaved input asks first", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mountHost(page, baseProduct({ publicationBlockers: ["MANUSCRIPT_REQUIRED"] }, { lead: "" }));
  const lead = await openEditor(page, "ひとこと紹介");
  await lead.getByRole("textbox", { name: "ひとこと紹介" }).fill("Typed here");
  await page.locator('[data-editor-card="title"]').click();
  const ask = page.getByRole("dialog", { name: "変更を捨てますか？" });
  await ask.getByRole("button", { name: "やめる" }).click();
  await expect(lead.getByRole("textbox", { name: "ひとこと紹介" })).toHaveValue("Typed here");
  await page.locator('[data-editor-card="title"]').click();
  await page.getByRole("dialog", { name: "変更を捨てますか？" }).getByRole("button", { name: "変更を捨てる" }).click();
  await expect(page.getByRole("dialog", { name: "体験名", exact: true })).toBeVisible();
  await page.locator('[data-editor-card="lead"]').click();
  await expect(page.getByRole("dialog", { name: "ひとこと紹介", exact: true }).getByRole("textbox", { name: "ひとこと紹介" })).toHaveValue("");
});

test("the bar under an item shows with a change and says what saving does; やめる drops the change after a question", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mountHost(page, baseProduct({ status: "PUBLISHED", bookingOpen: true }));
  const title = await openEditor(page, "体験名");
  await expect(title.getByText(/保存すると/)).toHaveCount(0);
  await title.getByRole("textbox", { name: "体験名" }).fill("Changed title");
  await expect(title.getByText("保存すると、公開中のページにすぐ反映されます")).toBeVisible();
  await expect(title.getByRole("button", { name: "保存", exact: true })).toBeEnabled();
  await title.getByRole("button", { name: "やめる" }).click();
  await page.getByRole("dialog", { name: "変更を捨てますか？" }).getByRole("button", { name: "変更を捨てる" }).click();
  await expect(title.getByRole("textbox", { name: "体験名" })).toHaveCount(0);
  const again = await openEditor(page, "体験名");
  await expect(again.getByRole("textbox", { name: "体験名" })).toHaveValue("Synthetic product");
  await expect(again.getByRole("button", { name: "保存" })).toHaveCount(0);
});

test("the line under an item follows the state: a draft stays a draft, a price changes the next bookings, a guide never reaches the page", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mountHost(page, baseProduct());
  const lead = await openEditor(page, "ひとこと紹介");
  await lead.getByRole("textbox", { name: "ひとこと紹介" }).fill("A new lead");
  await expect(lead.getByText("保存すると下書きに保存されます。公開するまで旅行者には見えません")).toBeVisible();
  await lead.getByRole("button", { name: "やめる" }).click();
  await page.getByRole("dialog", { name: "変更を捨てますか？" }).getByRole("button", { name: "変更を捨てる" }).click();

  await mountHost(page, baseProduct({ status: "PUBLISHED", bookingOpen: true }));
  const price = await openEditor(page, "料金");
  await price.getByLabel("大人1人").fill("6000");
  await expect(price.getByText("保存すると、公開ページの料金が変わり、次の予約から新しい料金になります")).toBeVisible();

  await mountHost(page, baseProduct({ status: "PUBLISHED", bookingOpen: true }));
  const guide = await openEditor(page, "予約後に送る集合案内");
  await guide.getByLabel("集合場所の目印").fill("駅の改札前");
  await expect(guide.getByText("保存すると、これから確定する予約の案内が変わります。すでに案内を受け取る予約には反映されません。変更はメッセージで知らせてください。公開ページには出ません")).toBeVisible();
});

test("on a wide screen switching to 予約と掲載 opens 料金 and back opens 写真", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mountHost(page, baseProduct());
  await openTab(page, "予約と掲載");
  await expect(page.getByRole("dialog", { name: "料金", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/edit=price/);
  await expect(page.locator('[data-editor-card="title"]')).toHaveCount(0);
  await expect(page.getByRole("group", { name: "原稿の言語" })).toHaveCount(0);
  await openTab(page, "体験ページ");
  await expect(page.getByRole("dialog", { name: "写真", exact: true })).toBeVisible();
});

test("switching tabs with unsaved input in the open item asks first, and drops only that item", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const product = baseProduct({ publicationBlockers: ["MANUSCRIPT_REQUIRED"] }, { lead: "" });
  // 体験名とひとこと紹介の両方に、保存していない入力がある。開いているのは、ひとこと紹介。
  await mountHost(page, product, [], [], { localDraft: {
    slug: product.draft.slug, title: "Restored title", unitAmount: "5000",
    content: { ...product.draft.content, lead: "Restored lead" }, terms: {}, media: [],
  } });
  const lead = await openEditor(page, "ひとこと紹介");
  await expect(lead.getByRole("textbox", { name: "ひとこと紹介" })).toHaveValue("Restored lead");
  await openTab(page, "予約と掲載");
  // 確認より先に何も動かない：区分も、開いている項目も、入力も、そのまま。
  const ask = page.getByRole("dialog", { name: "変更を捨てますか？" });
  await expect(ask).toBeVisible();
  await expect(page.getByRole("group", { name: "原稿の言語" })).toBeVisible();
  await expect(lead.getByRole("textbox", { name: "ひとこと紹介" })).toHaveValue("Restored lead");
  await ask.getByRole("button", { name: "やめる" }).click();
  await expect(page.getByRole("group", { name: "原稿の言語" })).toBeVisible();
  await expect(lead.getByRole("textbox", { name: "ひとこと紹介" })).toHaveValue("Restored lead");
  // 「変更を捨てる」は移動前の項目（ひとこと紹介）の入力だけを捨てる。
  await openTab(page, "予約と掲載");
  await page.getByRole("dialog", { name: "変更を捨てますか？" }).getByRole("button", { name: "変更を捨てる" }).click();
  await expect(page.getByRole("dialog", { name: "料金", exact: true })).toBeVisible();
  await expect(page.getByRole("group", { name: "原稿の言語" })).toHaveCount(0);
  await openTab(page, "体験ページ");
  await expect(page.getByRole("dialog", { name: "ひとこと紹介", exact: true }).getByRole("textbox", { name: "ひとこと紹介" })).toHaveValue("");
  await page.locator('[data-editor-card="title"]').click();
  await expect(page.getByRole("dialog", { name: "体験名", exact: true }).getByRole("textbox", { name: "体験名" })).toHaveValue("Restored title");
});

test("a published page that cannot be reflected still opens the list of what is missing", async ({ page }) => {
  await mountHost(page, baseProduct({ status: "PUBLISHED", bookingOpen: true, publicationNeedsUpdate: true, publicationBlockers: ["READINESS_EXPIRED"] }));
  await expect(page.getByRole("button", { name: "公開ページに反映", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "公開ページに反映できません・あと1つ" }).click();
  const reasons = page.getByRole("dialog", { name: "公開中のページに反映するには、あと1つ必要です" });
  await expect(reasons).toBeVisible();
  await expect(reasons).toContainText("確認が期限切れです");
});

test("an amount is shown with 桁区切り, and as plain digits only while it is typed in", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const base = baseProduct();
  await mountHost(page, baseProduct({ draft: { ...base.draft, unitAmount: 30000 } }));
  const price = await openEditor(page, "料金");
  const adult = price.getByLabel("大人1人");
  await expect(adult).toHaveValue("30,000");
  await adult.focus();
  await expect(adult).toHaveValue("30000");
  await adult.fill("120000");
  await adult.blur();
  await expect(adult).toHaveValue("120,000");
  await expect(page.locator('div:has(> [data-editor-card="price"])')).toContainText("大人1人 ¥30,000");
});

test("on a phone the list leads to a full-screen item, and 保存 is the one action", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await mountHost(page, baseProduct());
  await openTab(page, "予約と掲載");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await openTab(page, "体験ページ");
  const title = await openEditor(page, "体験名");
  const box = await title.boundingBox();
  expect(box?.x).toBe(0);
  expect(Math.round(box?.width ?? 0)).toBe(360);
  expect(Math.round(box?.height ?? 0)).toBe(780);
  await title.getByRole("textbox", { name: "体験名" }).fill("Changed on a phone");
  await expect(title.getByRole("button", { name: "保存", exact: true })).toBeVisible();
  await expect(title.getByRole("button", { name: "やめる" })).toBeHidden();
  await title.getByRole("button", { name: "編集を閉じる" }).click();
  await page.getByRole("dialog", { name: "変更を捨てますか？" }).getByRole("button", { name: "変更を捨てる" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("host-wide photos and logos stay in the host profile", async ({ page }) => {
  const { providerMediaReads } = await mountHost(page, baseProduct());
  const editor = await openEditor(page, "体験に出すメンバー");
  await expect(editor.getByRole("link", { name: "ホストのプロフィールを編集" })).toHaveAttribute("href", "/host/profile");
  await expect(page.locator('[data-editor-card="photos"]')).toBeAttached();
  await expect(page.getByText("提供者写真", { exact: true })).toHaveCount(0);
  await expect(page.getByText("事業者ロゴ", { exact: true })).toHaveCount(0);
  expect(providerMediaReads()).toBe(0);
});

test("editing the address keeps the public link on the saved publication", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mountHost(page, baseProduct({ status: "PUBLISHED", bookingOpen: true }));
  const published = page.getByRole("link", { name: "ページを見る", exact: true });
  await expect(published).toHaveAttribute("href", "/experiences/synthetic-product");
  const editor = await openEditor(page, "ページのアドレス");
  await editor.getByRole("button", { name: "変更", exact: true }).click();
  await editor.getByRole("textbox", { name: "ページのアドレス" }).fill("new-unsaved-slug");
  await expect(published).toHaveAttribute("href", "/experiences/synthetic-product");
});

test("an unavailable current public address is shown without a link", async ({ page }) => {
  await mountHost(page, baseProduct({ status: "PUBLISHED", bookingOpen: true, publicationNeedsUpdate: true }));
  await openTab(page, "予約と掲載");
  await expect(page.getByText("/experiences/synthetic-product", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "ページを見る", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "公開ページに反映" })).toBeVisible();
});

test("rows drop empty input on save, preserve the other language, and confirm the English", async ({ page }) => {
  const patches: Array<Record<string, unknown>> = [];
  await mountHost(page, baseProduct(), patches);
  await expect(page.getByText("日本語を直しました。英語も確認してください")).toBeVisible();
  await page.getByRole("button", { name: "このままでよい" }).click();
  await expect(page.getByText("日本語を直しました。英語も確認してください")).toHaveCount(0);
  const editor = await openEditor(page, "見どころ");
  const group = editor.getByRole("group", { name: "見どころ" });
  await group.getByRole("textbox", { name: "見どころ 1" }).fill("Second");
  await group.getByRole("button", { name: "＋ 行を足す" }).click();
  await expect(group.getByRole("textbox", { name: "見どころ 2" })).toBeFocused();
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await expect(editor).toHaveCount(0);
  expect(patches).toHaveLength(2);
  const content = patches[1]!.content as { highlights: string[]; ja: { highlights: string[] }; translation: Record<string, string>; languageSync: { englishSourceFingerprint: string } };
  expect(content.highlights).toEqual(["Second"]);
  expect(content.ja.highlights).toEqual(["一つ目"]);
  expect(content.translation.confirmedSourceFingerprint).toMatch(/^[0-9a-f]{64}$/);
  expect(content.languageSync.englishSourceFingerprint).toBe(content.translation.sourceFingerprint);
  const reopened = await openEditor(page, "見どころ");
  await expect(reopened.getByRole("textbox")).toHaveCount(1);
});

test("Enter in a row moves on and never saves", async ({ page }) => {
  const patches: Array<Record<string, unknown>> = [];
  await mountHost(page, baseProduct(), patches);
  const editor = await openEditor(page, "見どころ");
  const group = editor.getByRole("group", { name: "見どころ" });
  await group.getByRole("textbox", { name: "見どころ 1" }).press("Enter");
  await expect(group.getByRole("textbox", { name: "見どころ 2" })).toBeFocused();
  await group.getByRole("textbox", { name: "見どころ 2" }).fill("Second");
  await group.getByRole("textbox", { name: "見どころ 1" }).press("Enter");
  await expect(group.getByRole("textbox", { name: "見どころ 2" })).toBeFocused();
  await expect(group.getByRole("textbox")).toHaveCount(2);
  expect(patches).toHaveLength(0);
});

test("the delayed language alone shows the stale notice and 「このままでよい」 clears it", async ({ page }) => {
  await mountHost(page, baseProduct({}, { languageSync: { englishSourceFingerprint: "older-japanese" } }));
  await expect(page.getByText("日本語を直しました。英語も確認してください")).toBeVisible();
  await expect(page.getByRole("group", { name: "原稿の言語" }).getByRole("button", { name: "英語（要確認）", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "日本語", exact: true }).click();
  await expect(page.getByText("日本語を直しました。英語も確認してください")).toHaveCount(0);
  await page.getByRole("group", { name: "原稿の言語" }).getByRole("button").first().click();
  await page.getByRole("button", { name: "このままでよい" }).click();
  await expect(page.getByText("日本語を直しました。英語も確認してください")).toHaveCount(0);
});

test("a Japanese-only page opens on Japanese, keeps the English draft, and asks one photo description", async ({ page }) => {
  await mountHost(page, baseProduct({}, { japaneseOnly: true, enTitleDraft: "Draft title" }));
  const tabs = page.getByRole("group", { name: "原稿の言語" }).getByRole("button");
  await expect(tabs).toHaveCount(2);
  await expect(tabs.nth(0)).toContainText("掲載しない");
  await expect(tabs.nth(1)).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("合成の商品", { exact: true })).toBeVisible();
  await tabs.nth(0).click();
  await expect(page.getByText("Draft title", { exact: true })).toBeVisible();
  const editor = await openEditor(page, "写真");
  await editor.getByRole("button", { name: "写真を追加", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "写真を追加" });
  await expect(dialog.getByRole("textbox", { name: "写真の説明（日本語）", exact: true })).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "写真の説明（英語）", exact: true })).toHaveCount(0);
  await expect(dialog.getByLabel("写真の用途")).toHaveCount(0);
});

test("English-only keeps the Japanese draft and prevents removing the last listing language", async ({ page }) => {
  const patches: Array<Record<string, unknown>> = [];
  await mountHost(page, baseProduct({}, { languageSync: { englishSourceFingerprint: "x" } }), patches);
  const editor = await openEditor(page, "掲載する言語");
  await editor.getByRole("checkbox", { name: /^日本語/ }).uncheck();
  await editor.getByRole("checkbox", { name: /^英語/ }).click();
  await expect(editor.getByRole("status").filter({ hasText: "掲載言語は1つ以上必要です" })).toBeVisible();
  await expect(editor.getByRole("checkbox", { name: /^英語/ })).toBeChecked();
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await expect(editor).toHaveCount(0);
  expect(patches).toHaveLength(1);
  const content = patches[0]!.content as { englishOnly?: boolean; japaneseOnly?: boolean; ja: { title: string }; jaDraft: { title: string }; translation: Record<string, string>; languageSync?: unknown };
  expect(content.englishOnly).toBe(true);
  expect(content.japaneseOnly).toBeUndefined();
  expect(content.ja.title).toBe("");
  expect(content.jaDraft.title).toBe("合成の商品");
  expect(content.translation.confirmedSourceFingerprint).toMatch(/^[0-9a-f]{64}$/);
  expect(content.languageSync).toEqual({ englishSourceFingerprint: "x" });
  await openTab(page, "体験ページ");
  const tabs = page.getByRole("group", { name: "原稿の言語" }).getByRole("button");
  await expect(tabs.nth(1)).toContainText("掲載しない");
  await tabs.nth(1).click();
  await expect(page.getByText("合成の商品", { exact: true })).toBeVisible();
});

test("translation sends the full source and applies only the selected item's result", async ({ page }) => {
  const patches: Array<Record<string, unknown>> = [];
  const translations: Array<Record<string, unknown>> = [];
  await mountHost(page, baseProduct(), patches, translations);
  await page.getByRole("group", { name: "原稿の言語" }).getByRole("button").nth(1).click();
  const editor = await openEditor(page, "体験名");
  await editor.getByRole("button", { name: "英語から翻訳する", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: "今の日本語のこの項目を置き換えますか？" });
  await confirm.getByRole("button", { name: "置き換える" }).click();
  await expect(editor.getByRole("textbox", { name: "体験名" })).toHaveValue("翻訳された商品");
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await expect(editor).toHaveCount(0);
  expect(translations).toHaveLength(1);
  expect(Object.keys(translations[0]!)).toEqual(["english"]);
  expect(patches[0]).toMatchObject({ publicTitle: "Synthetic product", content: { ja: { title: "翻訳された商品", lead: "合成の紹介" } } });
});

test("saving a Japanese-only page keeps its English title draft for translation", async ({ page }) => {
  const patches: Array<Record<string, unknown>> = [];
  const translations: Array<Record<string, unknown>> = [];
  await mountHost(page, baseProduct({}, { japaneseOnly: true, enTitleDraft: "Synthetic English title" }), patches, translations);
  const editor = await openEditor(page, "ひとこと紹介");
  await editor.getByRole("textbox", { name: "ひとこと紹介" }).fill("更新した紹介文");
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await expect(editor).toHaveCount(0);
  expect(patches).toHaveLength(1);
  const title = await openEditor(page, "体験名");
  await title.getByRole("button", { name: "英語から翻訳する", exact: true }).click();
  await page.getByRole("dialog", { name: "今の日本語のこの項目を置き換えますか？" }).getByRole("button", { name: "置き換える" }).click();
  await expect(title.getByRole("textbox", { name: "体験名" })).toHaveValue("翻訳された商品");
  expect(translations).toHaveLength(1);
  expect(translations[0]).toMatchObject({ english: { title: "Synthetic English title" } });
});

test("when the English is the source, the stale notice appears on Japanese only", async ({ page }) => {
  await mountHost(page, baseProduct({}, { languageSync: { japaneseSourceFingerprint: "older-english" } }));
  await expect(page.getByText("英語を直しました。日本語も確認してください")).toHaveCount(0);
  await page.getByRole("group", { name: "原稿の言語" }).getByRole("button").nth(1).click();
  await expect(page.getByText("英語を直しました。日本語も確認してください")).toBeVisible();
  await expect(page.getByRole("button", { name: "英語から翻訳し直す" })).toBeVisible();
  await page.getByRole("button", { name: "このままでよい" }).click();
  await expect(page.getByText("英語を直しました。日本語も確認してください")).toHaveCount(0);
});

test("the photo dialog asks both descriptions on a page in both languages", async ({ page }) => {
  await mountHost(page, baseProduct());
  const editor = await openEditor(page, "写真");
  await editor.getByRole("button", { name: "写真を追加", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "写真を追加" });
  await expect(dialog.getByRole("textbox", { name: "写真の説明（英語）", exact: true })).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "写真の説明（日本語）", exact: true })).toBeVisible();
  await expect(dialog.getByLabel("写真の用途")).toHaveCount(0);
});

test("the list shows page blockers and opens the relevant item", async ({ page }) => {
  await mountHost(page, baseProduct({ publicationBlockers: ["SCHEDULE_REQUIRED", "PRICE_REQUIRED", "CONNECT_NOT_READY"] }));
  await expect(page.getByRole("button", { name: "公開する", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "予約の受付を始める", exact: true })).toHaveCount(0);
  // 足りないことは、項目の札（未入力・確認）と、「公開まで、あとN つ」の一覧（今の行き先のまま）で伝える。
  await openTab(page, "予約と掲載");
  await expect(page.locator('div:has(> [data-editor-card="price"])')).toContainText("確認");
  await expect(page.locator('div:has(> [data-editor-link="schedule"])')).toContainText("未入力");
  await page.getByRole("button", { name: "公開まで、あと1つ" }).click();
  const blockers = page.getByRole("dialog", { name: "ページを公開するには、あと1つ必要です" });
  await blockers.getByRole("button", { name: "料金" }).click();
  await expect(page.getByRole("dialog", { name: "料金", exact: true })).toBeVisible();
});

test("only the booking reasons left: the page can be published, and starting bookings stays off with its reasons", async ({ page }) => {
  await mountHost(page, baseProduct({ publicationBlockers: ["SCHEDULE_REQUIRED", "CONNECT_NOT_READY"] }));
  await expect(page.getByRole("button", { name: "公開する", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "予約の受付を始める", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "公開する", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "体験のページを公開しますか？" })).toBeVisible();
});

test("with nothing missing the band offers only the current next step", async ({ page }) => {
  await mountHost(page, baseProduct());
  await expect(page.getByRole("button", { name: "予約の受付を始める", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "公開する", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "体験のページを公開しますか？" })).toBeVisible();
});

test("the status pill keeps both off transitions behind publicationConfirmCopy dialogs", async ({ page }) => {
  await mountHost(page, baseProduct({ status: "PUBLISHED", bookingOpen: true }));
  await expect(page.getByRole("link", { name: "ページを見る" })).toHaveAttribute("href", "/experiences/synthetic-product");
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
  await page.setViewportSize({ width: 1280, height: 900 });
  const title = await openEditor(page, "体験名");
  await title.getByLabel("体験名").fill("Changed title");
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
  await page.getByRole("button", { name: "公開する", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "体験のページを公開しますか？" })).toBeVisible();
  expect(drafts).toHaveLength(1);
  const translation = drafts[0]!.content.translation ?? {};
  expect(typeof translation.sourceFingerprint).toBe("string");
  expect(translation.confirmedSourceFingerprint).toBe(translation.sourceFingerprint);
  expect(typeof translation.confirmedEnglishFingerprint).toBe("string");
});

test("item instructions appear only inside the editor", async ({ page }) => {
  await mountHost(page, baseProduct());
  const editor = await openEditor(page, "写真");
  await expect(editor.getByText(/1枚目が表紙です/)).toBeVisible();
  await expect(page.locator("[data-editor-section]").getByText(/1枚目が表紙です/)).toHaveCount(0);
});

test("体験に出すメンバー saves its public order independently", async ({ page }) => {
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
  const sheet = await openEditor(page, "体験に出すメンバー");
  const members = sheet.getByRole("group", { name: "この体験に出すメンバー" });
  await members.getByRole("checkbox", { name: /合成の二郎/ }).check();
  await members.getByRole("button", { name: "合成の二郎を前へ" }).click();
  await expect(sheet.getByRole("button", { name: "保存", exact: true })).toBeEnabled();
  await expect(sheet.getByRole("button", { name: "メンバーの選択を保存する" })).toHaveCount(0);
  await expect(members.getByRole("checkbox", { name: /合成の二郎/ })).toBeChecked();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect.poll(() => memberWrites.length).toBe(1);
  expect(memberWrites[0]!.selected.map((item) => item.memberId)).toEqual(["member-two", "member-one"]);
  expect(memberWrites[0]!.expected.map((item) => item.memberId)).toEqual(["member-one"]);
  await expect(sheet).toHaveCount(0);
});

test("an active item save blocks other edits until the response arrives", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mountHost(page, baseProduct(), [], [], { host: "members" });
  const title = await openEditor(page, "体験名");
  await title.getByLabel("体験名").fill("更新中の商品名");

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

  await title.getByRole("button", { name: "保存", exact: true }).click();
  await patchStarted;
  try {
    await expect(title.getByLabel("体験名")).toBeDisabled();
    await page.locator('[data-editor-card="members"]').click();
    await expect(page.getByRole("dialog", { name: "体験に出すメンバー", exact: true })).toHaveCount(0);
  } finally { releasePatch(); }
  await expect(title).toHaveCount(0);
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
  const sheet = await openEditor(page, "体験に出すメンバー");
  const members = sheet.getByRole("group", { name: "この体験に出すメンバー" });
  await members.getByRole("checkbox", { name: /合成の二郎/ }).check();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(members.getByRole("checkbox", { name: /合成の一郎/ })).toBeChecked();
  await expect(members.getByRole("checkbox", { name: /合成の二郎/ })).toBeChecked();
  await expect(page.getByText("ほかの画面で体験に出すメンバーが変わりました。今の選択は保持しています。内容を確かめて、もう一度保存してください。", { exact: true })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "保存", exact: true })).toBeEnabled();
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
  await expect(row).toContainText("大人1人 ¥5,000");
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
  const status = page.getByRole("dialog", { name: "公開と予約" });
  await expect(status.getByRole("switch", { name: "ページを公開" })).toBeChecked();
  await expect(status.getByRole("switch", { name: "予約を受け付ける" })).toBeChecked();
  await expect(status.getByRole("menuitem")).toHaveText(["予約リンクをコピー"]);
  await expect(status.getByRole("link", { name: "自分のサイトに貼る" })).toHaveAttribute("href", "/host/experiences/synthetic-product/embed");
  // 2つの行は、同じ形（幅・高さ・左の位置）で並ぶ（#867）。
  const copyRow = await status.getByRole("menuitem", { name: "予約リンクをコピー" }).boundingBox();
  const embedRow = await status.getByRole("link", { name: "自分のサイトに貼る" }).boundingBox();
  expect(copyRow && embedRow).toBeTruthy();
  expect(Math.abs(copyRow!.x - embedRow!.x)).toBeLessThan(1);
  expect(Math.abs(copyRow!.width - embedRow!.width)).toBeLessThan(1);
  expect(Math.abs(copyRow!.height - embedRow!.height)).toBeLessThan(1);
  await status.getByRole("menuitem", { name: "予約リンクをコピー" }).click();
  await expect(status.getByRole("status")).toHaveText("予約リンクをコピーしました。");
  expect(await page.evaluate(() => (window as Window & { copiedLink?: string }).copiedLink))
    .toBe("https://experience.example/experiences/synthetic-product?utm_source=provider&utm_medium=referral");
  await expect(page.getByRole("button", { name: "そのほかの操作" })).toHaveCount(0);
  await expect(page.getByText("置く場所")).toHaveCount(0);
});

test("the embed entry sits last in listing settings and gives the reason when unavailable", async ({ page }) => {
  await mountHost(page, baseProduct({ status: "PUBLISHED", bookingOpen: true }));
  const embed = await openEditor(page, "自分のサイトに貼る");
  await expect(embed).toContainText("自分のサイトに貼る");
  await expect(embed.getByRole("link", { name: "埋め込みコードを見る ›" })).toHaveAttribute("href", "/host/experiences/synthetic-product/embed");
  await expect(embed).toContainText("STUDIO・WordPress・Wix などで作ったサイトに、「Synthetic product」の予約を表示できます。");

  await mountHost(page, baseProduct({ status: "DRAFT" }));
  const notPublished = await openEditor(page, "自分のサイトに貼る");
  await expect(notPublished.getByRole("button", { name: "埋め込みコードを見る ›" })).toBeDisabled();
  await expect(notPublished).toContainText("この体験を公開すると使えます。");
});

test("Japanese-only embeds are disabled with the right-top menu guidance, and the section is hidden when off", async ({ page }) => {
  await mountHost(page, baseProduct({ status: "PUBLISHED", bookingOpen: true }, { japaneseOnly: true }));
  const japaneseOnly = await openEditor(page, "自分のサイトに貼る");
  await expect(japaneseOnly.getByRole("button", { name: "埋め込みコードを見る ›" })).toBeDisabled();
  await expect(japaneseOnly).toContainText("右上の ⋯ の「予約リンクをコピー」は使えます。");

  await mountHost(page, baseProduct({ status: "PUBLISHED", bookingOpen: true }), [], [], { embedEnabled: false });
  await expect(page.locator('[data-editor-card="embed"]')).toHaveCount(0);
});

test("a booking guide saves independently with expectedVersion and stays available from both manuscript tabs", async ({ page }) => {
  const media = [{ id: "cover-one", previewUrl: `${ORIGIN}/cover-one.jpg`, width: 960, height: 720, byteSize: 100, altText: "Cover", altTextJa: "表紙", publicCredit: null, position: 0, sourcePosition: 0, placement: "GALLERY" }];
  const product = baseProduct({ media });
  const saves: Array<Record<string, unknown>> = [];
  const patches: Array<Record<string, unknown>> = [];
  await mountHost(page, product, patches, [], { guideSaves: saves });

  const dialog = await openEditor(page, "予約後に送る集合案内");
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
  await expect(dialog).toHaveCount(0);
  // 2回目以降の保存：すでに案内を受け取る予約には届かない、と保存のあとに言う（#867）。
  await expect(page.getByText("集合案内を保存しました。すでに案内を受け取る予約には反映されません。変更はメッセージで知らせてください。")).toBeVisible();
  await page.getByRole("button", { name: "日本語", exact: true }).click();
  await expect(page.getByRole("heading", { name: "予約後に送る集合案内" })).toBeVisible();
});

test("the first save of a booking guide says it reaches the bookings already confirmed, before and after (#867)", async ({ page }) => {
  await mountHost(page, baseProduct(), [], [], { guideResponse: { bookingGuide: { version: null, guide: null, updatedAtUtc: null } }, guidePutResponse: { bookingGuide: { version: 1, guide: { collectionOverview: "駅の改札前", address: "", accessInstructions: "", entranceInstructions: "", mapUrl: null, photoAssetId: null, itemsToBring: [], weatherPlan: "" }, updatedAtUtc: "2026-12-01T00:00:00.000Z" } } });
  const dialog = await openEditor(page, "予約後に送る集合案内");
  await dialog.getByRole("textbox", { name: "集合場所の目印" }).fill("駅の改札前");
  await expect(dialog.getByText("保存すると、開催前で確定済みの予約と、これから確定する予約に、この案内を使います。公開ページには出ません")).toBeVisible();
  await expect(dialog).not.toContainText("スナップショット");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText("集合案内を保存しました。開催前で確定済みの予約にも、この案内を使います。")).toBeVisible();
});

test("a booking guide that was saved by someone else first keeps the typed input and lets the host choose (#867)", async ({ page }) => {
  const saves: Array<Record<string, unknown>> = [];
  await mountHost(page, baseProduct(), [], [], { guideSaves: saves, guideSaveStatus: 409 });
  const dialog = await openEditor(page, "予約後に送る集合案内");
  const mark = dialog.getByRole("textbox", { name: "集合場所の目印" });
  await mark.fill("駅の改札前");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect.poll(() => saves.length).toBe(1);
  const choice = dialog.getByRole("alert").filter({ hasText: "別の編集が先に保存されました" });
  await expect(choice).toContainText("入力は残しています");
  await expect(mark).toHaveValue("駅の改札前");
  // 「再読み込み」は出ない（入力を消す読み直しは、選んだときだけ）。
  await expect(dialog.getByRole("button", { name: "再読み込み", exact: true })).toHaveCount(0);
  await choice.getByRole("button", { name: "自分の入力を残して続ける" }).click();
  await expect(mark).toHaveValue("駅の改札前");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(dialog.getByText("最新の保存を基準に、入力を残しました。")).toBeVisible();
});

test("choosing to discard a conflicting booking guide reads the latest and replaces the input (#867)", async ({ page }) => {
  await mountHost(page, baseProduct(), [], [], { guideSaveStatus: 409 });
  const dialog = await openEditor(page, "予約後に送る集合案内");
  const mark = dialog.getByRole("textbox", { name: "集合場所の目印" });
  await mark.fill("駅の改札前");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await dialog.getByRole("button", { name: "入力を破棄して最新を読み込む" }).click();
  await expect(mark).toHaveValue("");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
});

test("with unsaved input, publishing waits and says why on a wide screen too, in the bar and in the menu (#867)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mountHost(page, baseProduct());
  const title = await openEditor(page, "体験名");
  await expect(title.locator("[data-editor-note]")).toHaveCount(0);
  await title.getByLabel("体験名").fill("Changed title");
  // 押せないとき、理由は保存の帯にある（スマホは一覧の下にある）。
  await expect(title.locator("[data-editor-note]")).toHaveText("入力を保存すると、公開できるか確かめます。");
  await expect(page.getByRole("button", { name: "公開する", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "公開状態: 下書き" }).click();
  await expect(page.getByRole("switch", { name: "ページを公開" })).toBeDisabled();
  await expect(page.getByText("入力を保存すると操作できます").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await title.getByRole("button", { name: "保存", exact: true }).click();
  await expect(title.locator("[data-editor-note]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "公開する", exact: true })).toBeEnabled();
});

test("choosing a sales plan asks first with the seller, rate, refund burden and what happens to bookings (#867)", async ({ page }) => {
  const posts: Array<Record<string, unknown>> = [];
  await mountHost(page, baseProduct({ nihoSupportSales: { agreementVersion: "niho-support-v1", sellerName: "NIHO Travel", choosable: true, onPlan: false }, salesPlan: null }));
  await page.route(`${ORIGIN}/synthetic/products/synthetic-product/niho-support-sales`, async (route) => {
    posts.push(route.request().postDataJSON() as Record<string, unknown>);
    await route.fulfill({ json: {} });
  });
  const sheet = await openEditor(page, "販売プラン");
  await sheet.getByRole("checkbox", { name: /同意します/ }).check();
  await sheet.getByRole("button", { name: "この売り方にする" }).click();
  const confirm = page.getByRole("dialog", { name: "販売プランを「NIHOサポート 15%」にしますか？" });
  await expect(confirm).toContainText("販売者：NIHO Travelです");
  await expect(confirm).toContainText("料率：15%");
  await expect(confirm).toContainText("返金した分は、報酬から差し引かれます");
  await expect(confirm).toContainText("予約の受付は、このあと公開の手順から自分で始めます。");
  expect(posts).toHaveLength(0);
  await confirm.getByRole("button", { name: "やめる" }).click();
  await expect(confirm).toHaveCount(0);
  expect(posts).toHaveLength(0);
  await sheet.getByRole("button", { name: "この売り方にする" }).click();
  await page.getByRole("dialog", { name: "販売プランを「NIHOサポート 15%」にしますか？" }).getByRole("button", { name: "このプランにする" }).click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toMatchObject({ agreementVersion: "niho-support-v1", accepted: true });
});

test("non-owners can read a booking guide but cannot edit or save it", async ({ page }) => {
  const media = [{ id: "cover-one", previewUrl: `${ORIGIN}/cover-one.jpg`, width: 960, height: 720, byteSize: 100, altText: "Cover", altTextJa: "表紙", publicCredit: null, position: 0, sourcePosition: 0, placement: "GALLERY" }];
  await mountHost(page, baseProduct({ media }), [], [], { owner: false, guideResponse: { bookingGuide: { version: 3, guide: { collectionOverview: "郵便ポスト前", address: "鎌倉", accessInstructions: "駅から歩く", entranceInstructions: "青いのれん", mapUrl: null, photoAssetId: "cover-one", itemsToBring: [], weatherPlan: "" }, updatedAtUtc: null } } });
  const dialog = await openEditor(page, "予約後に送る集合案内");
  await expect(dialog.getByRole("textbox", { name: "集合場所の目印" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "保存", exact: true })).toHaveCount(0);
  await expect(dialog).toContainText("閲覧のみです。保存はオーナーが行えます。");
});

test("体験を作成 opens a dialog on the list and sends the name, price and an address made from the name", async ({ page }) => {
  const sent: Array<Record<string, unknown>> = [];
  await mountHostList(page, "list", [], sent);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // 登録の直後（体験が0件）：「ホストとして登録できました」と、主ボタン1つ「体験のページを作る」。見出しの「体験を作成」は出さない（#891）。
  await expect(page.getByRole("heading", { name: "ホストとして登録できました" })).toBeVisible();
  await expect(page.getByRole("button", { name: "体験を作成", exact: true })).toHaveCount(0);
  await expect(page.getByText("あとで行うこと")).toBeVisible();
  await page.getByRole("button", { name: "体験のページを作る", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "体験を作成" });
  // 掲載言語の初めは、日本語と英語（決定 G、#891）。
  await expect(dialog.getByRole("checkbox", { name: "英語" })).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: "日本語" })).toBeChecked();
  // 英訳が使えるかは環境で違う（本番は使えない設定。出し分けは #912）。ここでは「翻訳できます」とは言わない。
  await expect(dialog.getByText("英語に翻訳できます")).toHaveCount(0);
  await dialog.getByRole("checkbox", { name: "英語" }).uncheck();
  await dialog.getByRole("textbox", { name: "体験名（日本語）", exact: true }).fill("Cook and Share a Community Dinner with Kamakura Locals");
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
  await dialog.getByRole("textbox", { name: /^体験名/ }).fill("Tea ceremony");
  await dialog.getByRole("textbox", { name: "大人1人の料金（税込・円）", exact: true }).fill("0");
  await dialog.getByRole("button", { name: "作成" }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[0]!.slug).toBe("tea-ceremony");
  expect(sent[1]!.slug).toMatch(/^tea-ceremony-\d{4}$/);
  // 日本語と英語が初めから選ばれている（#891）：日本語の題も入る。どちらか片方だけの印は付かない。
  const content = sent[1]!.content as { japaneseOnly?: boolean; englishOnly?: boolean; ja?: { title?: string } };
  expect(content.japaneseOnly).toBeUndefined();
  expect(content.englishOnly).toBeUndefined();
  expect(content.ja?.title).toBe("Tea ceremony");
});

test("full-width digits are taken as digits, and a number that is not taken says why under its field (#867)", async ({ page }) => {
  const patches: Array<Record<string, unknown>> = [];
  await mountHost(page, baseProduct(), patches);
  const price = await openEditor(page, "料金");
  const adult = price.getByLabel("大人1人");
  await adult.focus();
  await adult.fill("３，５００");
  await adult.blur();
  await expect(adult).toHaveValue("3,500");
  await price.getByRole("button", { name: "保存", exact: true }).click();
  await expect.poll(() => patches.length).toBe(1);
  expect(patches[0]).toMatchObject({ unitAmount: 3500 });

  // 数字でない値：欄の下に理由を出し、欄とつなぐ（aria-describedby）。
  const again = await openEditor(page, "料金");
  const field = again.getByLabel("大人1人");
  await field.focus();
  await field.fill("30000円");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  const problem = again.getByText("金額は数字で入力してください（例：30000）。");
  await expect(problem).toBeVisible();
  expect(await field.getAttribute("aria-describedby")).toBe(await problem.getAttribute("id"));
  await field.fill("10");
  await expect(again.getByText("50円以上で入力してください。無料にするときは 0 を入力します。")).toBeVisible();
  await field.fill("0");
  await expect(again.locator("[aria-live=polite]")).toHaveCount(0);
});

test("party counts take full-width digits, and the refund percent says why it is not taken (#867)", async ({ page }) => {
  await mountHost(page, baseProduct());
  const party = await openEditor(page, "人数");
  const max = party.getByRole("textbox", { name: "1組の人数（上限）" });
  await max.fill("８");
  await max.blur();
  await expect(max).toHaveValue("8");
  await max.fill("八人");
  await expect(party.getByText("数字で入力してください（例：8）。")).toBeVisible();
  await expect(max).toHaveAttribute("aria-invalid", "true");
});

test("the create dialog names the language of the name, and says what is missing when 作成 cannot be pressed (#867)", async ({ page }) => {
  const sent: Array<Record<string, unknown>> = [];
  await mountHostList(page, "create", [], sent);
  const dialog = page.getByRole("dialog", { name: "体験を作成" });
  // 初めは両方：「体験名」に、同じ名前が入ることを添える。
  await expect(dialog.getByRole("textbox", { name: /^体験名/ })).toBeVisible();
  await expect(dialog.getByText("英語と日本語に、同じ名前が入ります。あとで別々に書けます")).toBeVisible();
  await dialog.getByRole("checkbox", { name: "日本語" }).uncheck();
  await expect(dialog.getByRole("textbox", { name: "体験名（英語）", exact: true })).toBeVisible();
  await dialog.getByRole("checkbox", { name: "日本語" }).check();
  await dialog.getByRole("checkbox", { name: "英語" }).uncheck();
  await expect(dialog.getByRole("textbox", { name: "体験名（日本語）", exact: true })).toBeVisible();

  const create = dialog.getByRole("button", { name: "作成", exact: true });
  await expect(create).toBeDisabled();
  await expect(dialog.getByText("作成するには、体験名と料金が必要です。")).toBeVisible();
  await dialog.getByRole("textbox", { name: "体験名（日本語）", exact: true }).fill("夕ごはんの会");
  await expect(dialog.getByText("作成するには、料金が必要です。")).toBeVisible();
  const price = dialog.getByRole("textbox", { name: "大人1人の料金（税込・円）", exact: true });
  await price.fill("無料");
  await expect(dialog.getByText("金額は数字で入力してください（例：30000）。")).toBeVisible();
  expect(await price.getAttribute("aria-describedby")).toBeTruthy();
  await price.fill("３５００");
  await expect(create).toBeEnabled();
  await expect(dialog.getByText(/作成するには/)).toHaveCount(0);
  await create.click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ unitAmount: 3500, publicTitle: "夕ごはんの会" });
});

test("a stop whose answer never arrives says the result is unknown and to read again, not an English error (#867)", async ({ page }) => {
  await mountHost(page, baseProduct({ status: "PUBLISHED", bookingOpen: true }));
  // 送った答えも、読み直しの答えも届かない（読み直せれば、画面は本当の状態になる）。
  await page.route(`${ORIGIN}/synthetic/products/synthetic-product/stop`, (route) => route.abort("failed"));
  await page.getByRole("button", { name: "公開状態: 公開中・予約受付中" }).click();
  await page.getByRole("switch", { name: "ページを公開" }).click();
  // 確認の画面が出てから、読み直しも通らなくする。
  const confirmStop = page.getByRole("dialog", { name: "ページを止めますか？" });
  await expect(confirmStop).toBeVisible();
  await page.route(`${ORIGIN}/synthetic/products/synthetic-product`, (route) => route.abort("failed"));
  await confirmStop.getByRole("button", { name: "止める" }).click();
  const alert = page.getByRole("alert").filter({ hasText: "結果を確認できません。読み直してください。" });
  await expect(alert).toBeVisible();
  await expect(page.getByText(/Failed to fetch|Load failed|NetworkError/)).toHaveCount(0);
  await expect(alert).not.toContainText("できませんでした");
});

test("a booking guide save whose answer never arrives keeps the input and does not show an English error (#867)", async ({ page }) => {
  await mountHost(page, baseProduct());
  await page.route(`${ORIGIN}/host/api/products/synthetic-product/booking-guide`, (route) => route.request().method() === "PUT" ? route.abort("failed") : route.fallback());
  const dialog = await openEditor(page, "予約後に送る集合案内");
  const mark = dialog.getByRole("textbox", { name: "集合場所の目印" });
  await mark.fill("駅の改札前");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(dialog.getByRole("alert").filter({ hasText: "保存の結果を確認できません。入力は残しています。" })).toBeVisible();
  await expect(mark).toHaveValue("駅の改札前");
  await expect(page.getByText(/Failed to fetch|Load failed|NetworkError/)).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "再読み込み", exact: true })).toHaveCount(0);
});

test("the guest date change setting says it saves at once, and the language notices name what changed (#867)", async ({ page }) => {
  await mountHost(page, baseProduct());
  await page.route(`${ORIGIN}/synthetic/products/synthetic-product/guest-change-settings`, (route) => route.fulfill({ json: { allowed: true } }));
  const cancel = await openEditor(page, "取消条件");
  await expect(cancel.getByText("切り替えると、すぐに保存されます")).toBeVisible();
  // A phone opens this editor as a modal sheet, so close it before opening another item.
  await page.keyboard.press("Escape");
  await expect(cancel).toHaveCount(0);
  const title = await openEditor(page, "体験名");
  await expect(title.getByRole("button", { name: "日本語から翻訳する" })).toBeVisible();
  await expect(title.getByRole("button", { name: "ここから翻訳" })).toHaveCount(0);
});

/** 1色の PNG（グレー）。大きさだけが大きい写真のかわり：20MP でも、ファイルは小さい。 */
function flatPng(width: number, height: number): Buffer {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (bytes: Buffer) => { let c = 0xffffffff; for (const byte of bytes) c = table[(c ^ byte) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, "ascii");
    const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, tail]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 0;
  const row = Buffer.alloc(1 + width, 0x9a); row[0] = 0;
  const raw = Buffer.alloc(row.length * height); for (let y = 0; y < height; y += 1) row.copy(raw, y * row.length);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}
/** JPEG の幅と高さ（SOF から）。 */
function jpegSize(bytes: Buffer): { width: number; height: number } {
  let at = 2;
  while (at < bytes.length) {
    if (bytes[at] !== 0xff) { at += 1; continue; }
    const marker = bytes[at + 1]!;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  throw new Error("no SOF");
}

test("a photo over 16 million pixels is shrunk in the browser to a JPEG of at most 2,400px before it is sent (#891)", async ({ page }) => {
  const product = baseProduct();
  await mountHost(page, product);
  const sent: Array<{ type: string | undefined; bytes: Buffer }> = [];
  await page.route(`${ORIGIN}/synthetic/products/synthetic-product/media`, (route) => {
    sent.push({ type: route.request().headers()["content-type"], bytes: route.request().postDataBuffer()! });
    const media = [{ id: "new-photo", previewUrl: `${ORIGIN}/new.jpg`, width: 2400, height: 1920, byteSize: 100, altText: "A", altTextJa: "あ", publicCredit: null, position: 0, sourcePosition: 0, placement: "GALLERY" }];
    return route.fulfill({ status: 201, json: { product: { ...product, media, version: "2" } } });
  });
  const editor = await openEditor(page, "写真");
  await editor.getByRole("button", { name: "写真を追加", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "写真を追加" });
  await dialog.locator('input[type="file"]').setInputFiles({ name: "big.png", mimeType: "image/png", buffer: flatPng(5000, 4000) });
  await expect(dialog.getByText("大きい写真を、追加できる大きさに小さくしました。向きと色はそのままです。")).toBeVisible();
  await dialog.getByRole("textbox", { name: "写真の説明（英語）", exact: true }).fill("A table");
  await dialog.getByRole("textbox", { name: "写真の説明（日本語）", exact: true }).fill("食卓");
  await dialog.getByRole("checkbox", { name: /権利/ }).check();
  await dialog.getByRole("button", { name: "写真を追加・差し替え" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.type).toBe("image/jpeg");
  expect(sent[0]!.bytes.length).toBeLessThan(10 * 1024 * 1024);
  expect(jpegSize(sent[0]!.bytes)).toEqual({ width: 2400, height: 1920 });
});

test("a photo that cannot be added says why and what to choose instead: HEIC, and a file that is not a photo (#891)", async ({ page }) => {
  await mountHost(page, baseProduct());
  const editor = await openEditor(page, "写真");
  await editor.getByRole("button", { name: "写真を追加", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "写真を追加" });
  const input = dialog.locator('input[type="file"]');
  await input.setInputFiles({ name: "IMG_1.heic", mimeType: "image/heic", buffer: Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0, 0, 0]) });
  await expect(dialog.getByRole("alert")).toHaveText("HEIC の写真は追加できません。JPEG か PNG の写真を選んでください。");
  await expect(dialog.getByRole("button", { name: "写真を追加・差し替え" })).toBeDisabled();
  await input.setInputFiles({ name: "notes.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not a photo at all") });
  await expect(dialog.getByRole("alert")).toHaveText("この形式の写真は追加できません。JPEG か PNG の写真を選んでください。");
});

test("not having chosen how to sell is one reason, 「売り方を選ぶ」, and it opens 販売プラン (#891)", async ({ page }) => {
  const offer = { agreementVersion: "niho-support-v1", sellerName: "NIHO Travel", choosable: true, onPlan: false };
  await mountHost(page, baseProduct({ status: "PUBLISHED", bookingOpen: false, salesPlan: null, nihoSupportSales: offer, publicationBlockers: ["SELLER_REQUIRED"], pageBlockers: [], bookingBlockers: ["SELLER_REQUIRED"] }));
  await openTab(page, "予約と掲載");
  const planCard = page.locator('div:has(> [data-editor-card="sales"])');
  await expect(planCard).toContainText("未入力");
  await expect(planCard).toContainText("売り方を選ぶ");
  await page.getByRole("button", { name: "予約の受付まで、あと1つ" }).click();
  const reasons = page.getByRole("dialog", { name: /あと1つ必要です/ });
  await expect(reasons).toContainText("売り方を選ぶ");
  await expect(reasons).not.toContainText("受取口座");
  await reasons.getByRole("button", { name: "売り方を選ぶ" }).click();
  await expect(page.getByRole("dialog", { name: "販売プラン", exact: true })).toBeVisible();
});

/** JPEG に、向きの印（EXIF Orientation）を足す。 */
function withExifOrientation(jpeg: Buffer, orientation: number): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write("II", 0, "ascii"); tiff.writeUInt16LE(42, 2); tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8); tiff.writeUInt16LE(0x0112, 10); tiff.writeUInt16LE(3, 12); tiff.writeUInt32LE(1, 14); tiff.writeUInt16LE(orientation, 18); tiff.writeUInt32LE(0, 22);
  const body = Buffer.concat([Buffer.from("Exif\0\0", "binary"), tiff]);
  const segment = Buffer.alloc(4); segment[0] = 0xff; segment[1] = 0xe1; segment.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), segment, body, jpeg.subarray(2)]);
}

test("a phone photo with a rotated EXIF orientation is shrunk by its real, rotated size: a portrait stays a portrait (#891)", async ({ page }) => {
  const product = baseProduct();
  await mountHost(page, product);
  const sent: Buffer[] = [];
  await page.route(`${ORIGIN}/synthetic/products/synthetic-product/media`, (route) => {
    sent.push(route.request().postDataBuffer()!);
    return route.fulfill({ status: 201, json: { product: { ...product, media: [], version: "2" } } });
  });
  // 画素は 4000 幅×5000 高（縦長、20MP）。向きの印 6（右に 90° 回す）を付けると、見える形は 5000 幅×4000 高の横長になる。
  // 縮める比は、回したあとの見える大きさ（5000×4000）から決めなければならない。回す前の大きさ（4000×5000）から決めると、縦横が逆の枠に押しつぶされる。
  const base64 = await page.evaluate(async () => {
    const canvas = document.createElement("canvas"); canvas.width = 4000; canvas.height = 5000;
    const context = canvas.getContext("2d")!; context.fillStyle = "#9a9a9a"; context.fillRect(0, 0, 4000, 5000);
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((value) => resolve(value!), "image/jpeg", 0.5));
    const bytes = new Uint8Array(await blob.arrayBuffer()); let text = ""; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text);
  });
  const rotated = withExifOrientation(Buffer.from(base64, "base64"), 6);
  expect(jpegSize(rotated)).toEqual({ width: 4000, height: 5000 });
  const editor = await openEditor(page, "写真");
  await editor.getByRole("button", { name: "写真を追加", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "写真を追加" });
  await dialog.locator('input[type="file"]').setInputFiles({ name: "phone.jpg", mimeType: "image/jpeg", buffer: rotated });
  await expect(dialog.getByText("大きい写真を、追加できる大きさに小さくしました。向きと色はそのままです。")).toBeVisible();
  await dialog.getByRole("textbox", { name: "写真の説明（英語）", exact: true }).fill("A table");
  await dialog.getByRole("textbox", { name: "写真の説明（日本語）", exact: true }).fill("食卓");
  await dialog.getByRole("checkbox", { name: /権利/ }).check();
  await dialog.getByRole("button", { name: "写真を追加・差し替え" }).click();
  await expect.poll(() => sent.length).toBe(1);
  // 向き 6 で回した見え方は 5000×4000（横長）。長辺 2,400 に縮めると 2400×1920。縦横が逆（1920×2400）や、押しつぶされた形ではない。
  expect(jpegSize(sent[0]!)).toEqual({ width: 2400, height: 1920 });
});

test("without a 販売プラン item (a previous contract only), SELLER_REQUIRED keeps saying the payout account is needed (#891)", async ({ page }) => {
  await mountHost(page, baseProduct({ status: "PUBLISHED", bookingOpen: false, salesPlan: null, publicationBlockers: ["SELLER_REQUIRED"], pageBlockers: [], bookingBlockers: ["SELLER_REQUIRED"] }));
  await openTab(page, "予約と掲載");
  await expect(page.locator('[data-editor-card="sales"]')).toHaveCount(0);
  await page.getByRole("button", { name: "予約の受付まで、あと1つ" }).click();
  const reasons = page.getByRole("dialog", { name: /あと1つ必要です/ });
  await expect(reasons).toContainText("予約を受けるには、受取口座の登録が必要です。");
  await expect(reasons).not.toContainText("売り方を選ぶ");
});

test("a product that has not chosen shows the two ways to sell side by side, to compare and choose one (#891)", async ({ page }) => {
  const independent = { agreementVersion: "independent-sales-v2", sellerName: "鎌倉の家", twoPlanMode: true };
  const posts: Array<Record<string, unknown>> = [];
  await mountHost(page, baseProduct({ salesPlan: null, nihoSupportSales: { agreementVersion: "niho-support-v1", sellerName: "NIHO Travel", choosable: true, onPlan: false }, independentSales: independent, independentSalesAvailable: true }));
  await page.route(`${ORIGIN}/synthetic/products/synthetic-product/independent-sales`, async (route) => { posts.push(route.request().postDataJSON() as Record<string, unknown>); await route.fulfill({ json: {} }); });
  const sheet = await openEditor(page, "販売プラン");
  await expect(sheet.getByRole("heading", { name: "この体験を、どう売りますか" })).toBeVisible();
  const niho = sheet.locator('[data-sales-plan-card="niho-support"]');
  const own = sheet.locator('[data-sales-plan-card="independent"]');
  await expect(niho).toContainText("NIHO に任せる");
  await expect(niho).toContainText("手取り 8,500円");
  await expect(own).toContainText("自分で売る");
  await expect(own).toContainText("手取り 9,000円");
  // 2枚から選ぶまで、同意もボタンも出ない。
  await expect(sheet.getByRole("button", { name: "この売り方にする" })).toHaveCount(0);
  await own.getByRole("radio").check();
  await expect(sheet.getByRole("group", { name: "予約の受け方" })).toHaveCount(0);
  // 同意のすぐ上に、選んだ売り方の条件（売り方を選んだあとの欄と同じ文）。
  const ownTerms = sheet.locator('[data-sales-plan-terms-for="independent"]');
  for (const line of ["販売者はあなた（鎌倉の家）です。", "代金は、あなたの Stripe アカウントで直接受け取ります。", "料率は10%です（決済手数料こみ。NIHO が補います）。", "返金・異議申立ての損失は、あなたの負担です。"]) await expect(ownTerms).toContainText(line);
  await expect(sheet.locator('[data-sales-plan-terms-for="niho-support"]')).toHaveCount(0);
  const choose = sheet.getByRole("button", { name: "この売り方にする" });
  await expect(choose).toBeDisabled();
  await sheet.getByRole("checkbox", { name: /同意します/ }).check();
  await expect(choose).toBeEnabled();
  await niho.getByRole("radio").check();
  await expect(sheet.getByRole("group", { name: "予約の受け方" })).toBeVisible();
  const nihoTerms = sheet.locator('[data-sales-plan-terms-for="niho-support"]');
  for (const line of ["販売者はNIHO Travelです。旅行者との契約は NIHO と結ばれます。", "旅行者の決済は NIHO の Stripe で行います。", "体験の作成、日程・在庫、当日の実施はあなたが行います。開催の変更や中止は事務局にも連絡します。", "料率は15%です（決済手数料こみ）。報酬は、体験を開催した月の翌月15日に、ホストごとにまとめて支払います。"]) await expect(nihoTerms).toContainText(line);
  await own.getByRole("radio").check();
  await sheet.getByRole("checkbox", { name: /同意します/ }).check();
  await choose.click();
  await page.getByRole("dialog", { name: "販売プランを「独立 10%（自分の Stripe で販売）」にしますか？" }).getByRole("button", { name: "このプランにする" }).click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toMatchObject({ agreementVersion: "independent-sales-v2", accepted: true });
});

test("before the host has its own Stripe, 独立販売 is shown but cannot be chosen: it says what comes first and links to the payout screen (#891)", async ({ page }) => {
  await mountHost(page, baseProduct({ salesPlan: null, nihoSupportSales: { agreementVersion: "niho-support-v1", sellerName: "NIHO Travel", choosable: true, onPlan: false }, independentSales: null, independentSalesAvailable: true }));
  const sheet = await openEditor(page, "販売プラン");
  const own = sheet.locator('[data-sales-plan-card="independent"]');
  await expect(own).toContainText("先に自分の Stripe と販売者表示が要ります");
  await expect(own.getByRole("radio")).toHaveCount(0);
  await expect(own.getByRole("link", { name: "受取口座の画面へ" })).toHaveAttribute("href", /\/host\/settings.*#settings-payout/);
  await expect(sheet.locator('[data-sales-plan-card="niho-support"]').getByRole("radio")).toBeChecked();
});

test("when choosing a sales plan needs a new sign-in, it says why before leaving, goes only after the button, and says nothing was recorded when it comes back (#891)", async ({ page }) => {
  const offer = { agreementVersion: "niho-support-v1", sellerName: "NIHO Travel", choosable: true, onPlan: false };
  await mountHost(page, baseProduct({ salesPlan: null, nihoSupportSales: offer }));
  await page.route(`${ORIGIN}/synthetic/products/synthetic-product/niho-support-sales`, (route) => route.fulfill({ status: 401, json: { error: { code: "REAUTH_REQUIRED", href: "/host/auth/niho-reauth?next=back" } } }));
  let left = "";
  await page.route(`${ORIGIN}/host/auth/niho-reauth*`, (route) => { left = route.request().url(); return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>login</title>" }); });
  const sheet = await openEditor(page, "販売プラン");
  await sheet.getByRole("checkbox", { name: /同意します/ }).check();
  await sheet.getByRole("button", { name: "この売り方にする" }).click();
  await page.getByRole("dialog", { name: /販売プランを「NIHOサポート 15%」にしますか？/ }).getByRole("button", { name: "このプランにする" }).click();
  const ask = page.getByRole("dialog", { name: "もう一度ログインします" });
  await expect(ask).toContainText("まだ同意は記録されていません");
  expect(left).toBe("");
  await ask.getByRole("button", { name: "やめる" }).click();
  await expect(ask).toHaveCount(0);
  expect(left).toBe("");
  await sheet.getByRole("button", { name: "この売り方にする" }).click();
  await page.getByRole("dialog", { name: /販売プランを「NIHOサポート 15%」にしますか？/ }).getByRole("button", { name: "このプランにする" }).click();
  await page.getByRole("dialog", { name: "もう一度ログインします" }).getByRole("button", { name: "ログインへ進む" }).click();
  await expect.poll(() => left).toContain("/host/auth/niho-reauth?next=back");
});

test("a sign-in address that points outside this site is never followed (#891)", async ({ page }) => {
  const offer = { agreementVersion: "niho-support-v1", sellerName: "NIHO Travel", choosable: true, onPlan: false };
  await mountHost(page, baseProduct({ salesPlan: null, nihoSupportSales: offer }));
  await page.route(`${ORIGIN}/synthetic/products/synthetic-product/niho-support-sales`, (route) => route.fulfill({ status: 401, json: { error: { code: "REAUTH_REQUIRED", href: "//evil.example/login" } } }));
  let left = false;
  await page.route(/evil\.example/, (route) => { left = true; return route.abort(); });
  const sheet = await openEditor(page, "販売プラン");
  await sheet.getByRole("checkbox", { name: /同意します/ }).check();
  await sheet.getByRole("button", { name: "この売り方にする" }).click();
  await page.getByRole("dialog", { name: /販売プランを「NIHOサポート 15%」にしますか？/ }).getByRole("button", { name: "このプランにする" }).click();
  await expect(page.getByRole("dialog", { name: "もう一度ログインします" })).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(left).toBe(false);
  expect(new URL(page.url()).origin).toBe(ORIGIN);
});

test("coming back from that sign-in says once that nothing was recorded and to press again (#891)", async ({ page }) => {
  await page.addInitScript(() => { sessionStorage.setItem("host-sales-reauth:synthetic-product", "1"); });
  await mountHost(page, baseProduct({ salesPlan: null, nihoSupportSales: { agreementVersion: "niho-support-v1", sellerName: "NIHO Travel", choosable: true, onPlan: false } }), [], [], { url: "/?edit=sales" });
  await expect(page.getByText("ログインし直しました。まだ同意は記録されていません。もう一度押してください。")).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("host-sales-reauth:synthetic-product"))).toBeNull();
});

const SALE_TERMS = { offerPrices: null, childPricing: null, minimumParticipants: 1, minimumChargeableParticipants: 1, maxPartySize: 8, minimumAttendance: null, cancellationPolicy: "FREE_UNTIL_24H", cancellationWindowMinutesBeforeStart: null, cancellationRefundBasisPoints: 10000, bookingQuestions: [], conditionsVersion: "v1", version: 1, updatedAtUtc: "2026-12-01T00:00:00Z" };
const NIHO_PLAN = { current: { revision: 1, plan: "NIHO_SUPPORT_15", feeBasisPoints: 1500, agreementVersion: "niho-support-v1", chargeMode: "PLATFORM", sellerParty: "NIHO", acceptanceMode: "INSTANT" }, phase: "ACTIVE", pending: null, transitionCommandId: null, version: 1 };

test("「同意して始める」 shows what is agreed to before the button: the plan, the rate, the cancellation rule, and the terms link (#891)", async ({ page }) => {
  await mountHost(page, baseProduct({ status: "PUBLISHED", bookingOpen: false, saleTerms: SALE_TERMS, salesPlan: NIHO_PLAN, offers: [{ id: "o1", localStartTime: "18:00", durationMinutes: 120, capacity: 8, recurrence: { kind: "WEEKENDS" } }], publicationBlockers: [], pageBlockers: [], bookingBlockers: [] }));
  await page.getByRole("button", { name: "予約の受付を始める", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "予約の受付を始めますか？" });
  const summary = dialog.locator("[data-consent-summary]");
  await expect(summary).toContainText("売り方：NIHOサポート 15%");
  await expect(summary).toContainText("料率：15%（決済手数料こみ）");
  await expect(summary).toContainText("取消条件：開始24時間前までキャンセル無料");
  await expect(summary.getByRole("link", { name: "販売条件を読む" })).toHaveAttribute("href", "/host/terms/sales/niho-support");
  await expect(dialog.getByRole("button", { name: "同意して始める" })).toBeVisible();
});

test("a custom cancellation rule shows, beside the fields, the words the traveler will read, in Japanese and English (#891)", async ({ page }) => {
  await mountHost(page, baseProduct());
  const cancel = await openEditor(page, "取消条件");
  await cancel.getByRole("radio", { name: "期限と返金割合を決める" }).check();
  const example = cancel.locator("[data-cancellation-example]");
  await expect(example).toContainText("期限と返金割合を入れると");
  await cancel.getByRole("textbox", { name: "無料で取り消せる期限の数" }).fill("２");
  await cancel.getByRole("combobox", { name: "無料で取り消せる期限の単位" }).selectOption("DAYS");
  await cancel.getByLabel("期限内の返金割合").fill("50");
  await expect(example).toContainText("日本語のページ：2880分前までの取消で50％返金");
  await expect(example).toContainText("英語のページ：50% refund for cancellations up to 2880 minutes before start");
});

test("the wording about input that waits for the first sale terms says it stays only until the tab is closed (#891)", async ({ page }) => {
  await mountHost(page, baseProduct({ publicationBlockers: ["CANCELLATION_TERMS_REQUIRED"] }));
  const party = await openEditor(page, "人数");
  await party.getByRole("textbox", { name: "1組の人数（下限）" }).fill("2");
  await expect(party.getByText("このタブを閉じるまで残ります（閉じると消えます）")).toBeVisible();
  await expect(party).not.toContainText("このブラウザーに残ります");
});

test("the booking guide has an English set beside the Japanese one: switch the language, write each, and the English one is saved as `en` (#887)", async ({ page }) => {
  const saves: Array<Record<string, unknown>> = [];
  const media = [{ id: "cover-one", previewUrl: `${ORIGIN}/cover-one.jpg`, width: 960, height: 720, byteSize: 100, altText: "Cover", altTextJa: "表紙", publicCredit: null, position: 0, sourcePosition: 0, placement: "GALLERY" }];
  await mountHost(page, baseProduct({ media }), [], [], { guideSaves: saves });
  const dialog = await openEditor(page, "予約後に送る集合案内");
  const language = dialog.getByRole("group", { name: "案内の言語" });
  await expect(language.getByRole("button", { name: "日本語" })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.locator("[data-guide-language-note]")).toContainText("英語の旅行者には、この日本語のまま出ます");
  await dialog.getByRole("textbox", { name: "集合場所の目印", exact: true }).fill("青い旗の前");
  await dialog.getByRole("textbox", { name: "住所", exact: true }).fill("鎌倉市1-2-3");
  await language.getByRole("button", { name: /^英語/ }).click();
  await expect(dialog.locator("[data-guide-language-note]")).toContainText("英語の旅行者には、日本語のまま出ます");
  await dialog.getByRole("textbox", { name: "集合場所の目印（英語）" }).fill("Blue flag at the station");
  await dialog.getByRole("textbox", { name: "住所（英語）" }).fill("1-2-3 Kamakura (east exit)");
  await dialog.getByRole("textbox", { name: "持ち物（英語・1行に1つ）" }).fill("Water bottle\n");
  await expect(dialog.locator("[data-guide-language-note]")).toContainText("日本語の住所も並べて出します");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect.poll(() => saves.length).toBe(1);
  expect(saves[0]).toMatchObject({ guide: { collectionOverview: "青い旗の前", address: "鎌倉市1-2-3", en: { collectionOverview: "Blue flag at the station", address: "1-2-3 Kamakura (east exit)", itemsToBring: ["Water bottle"], accessInstructions: "", entranceInstructions: "", weatherPlan: "" } } });
});

test("a guide with no English written is saved with `en: null`, and writing then clearing English is not a change (#887)", async ({ page }) => {
  const saves: Array<Record<string, unknown>> = [];
  await mountHost(page, baseProduct(), [], [], { guideSaves: saves });
  const dialog = await openEditor(page, "予約後に送る集合案内");
  const language = dialog.getByRole("group", { name: "案内の言語" });
  await language.getByRole("button", { name: /^英語/ }).click();
  await dialog.getByRole("textbox", { name: "住所（英語）" }).fill("temporary");
  await expect(dialog.getByRole("button", { name: "保存", exact: true })).toBeEnabled();
  await dialog.getByRole("textbox", { name: "住所（英語）" }).fill("");
  await expect(dialog.getByRole("button", { name: "保存", exact: true })).toHaveCount(0);
  await language.getByRole("button", { name: "日本語" }).click();
  await dialog.getByRole("textbox", { name: "集合場所の目印", exact: true }).fill("青い旗の前");
  await dialog.getByRole("textbox", { name: "住所", exact: true }).fill("鎌倉市1-2-3");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect.poll(() => saves.length).toBe(1);
  // The screen knows the English set, so it says there is none (`null`); an older screen would send no `en` at all, and the server would keep what it has.
  expect((saves[0]!.guide as Record<string, unknown>).en).toBeNull();
});

test("with an English set already saved, a Japanese-only edit sends it along, and emptying it sends `en: null` so it is removed (#887)", async ({ page }) => {
  const saves: Array<Record<string, unknown>> = [];
  const english = { collectionOverview: "Blue flag", address: "1-2-3 Kamakura", accessInstructions: "", entranceInstructions: "", itemsToBring: [], weatherPlan: "" };
  const stored = { collectionOverview: "青い旗の前", address: "鎌倉市1-2-3", accessInstructions: "", entranceInstructions: "", mapUrl: null, photoAssetId: null, itemsToBring: [], weatherPlan: "", en: english };
  await mountHost(page, baseProduct(), [], [], { guideSaves: saves, guideResponse: { bookingGuide: { version: 3, guide: stored, updatedAtUtc: "2026-11-29T00:00:00.000Z" } } });
  const dialog = await openEditor(page, "予約後に送る集合案内");
  const language = dialog.getByRole("group", { name: "案内の言語" });
  await expect(language.getByRole("button", { name: /^英語$/ })).toBeVisible();
  await dialog.getByRole("textbox", { name: "集合場所の目印", exact: true }).fill("改札の前");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect.poll(() => saves.length).toBe(1);
  expect(saves[0]).toMatchObject({ expectedVersion: 3, guide: { collectionOverview: "改札の前", en: { collectionOverview: "Blue flag", address: "1-2-3 Kamakura" } } });
  // The editor closes after a save; open it again to empty the English set.
  const again = await openEditor(page, "予約後に送る集合案内");
  await again.getByRole("group", { name: "案内の言語" }).getByRole("button", { name: /^英語/ }).click();
  await again.getByRole("textbox", { name: "集合場所の目印（英語）" }).fill("");
  await again.getByRole("textbox", { name: "住所（英語）" }).fill("");
  await again.getByRole("button", { name: "保存", exact: true }).click();
  await expect.poll(() => saves.length).toBe(2);
  expect(saves[1]).toMatchObject({ expectedVersion: 4, guide: { collectionOverview: "改札の前", en: null } });
});

test("English words with no English meeting-place name are refused where they are written, nothing is sent, and nothing typed is lost (#887)", async ({ page }) => {
  const saves: Array<Record<string, unknown>> = [];
  await mountHost(page, baseProduct(), [], [], { guideSaves: saves });
  const dialog = await openEditor(page, "予約後に送る集合案内");
  await dialog.getByRole("textbox", { name: "集合場所の目印", exact: true }).fill("青い旗の前");
  await dialog.getByRole("group", { name: "案内の言語" }).getByRole("button", { name: /^英語/ }).click();
  const address = dialog.getByRole("textbox", { name: "住所（英語）" });
  await address.fill("1-2-3 Kamakura");
  await expect(dialog.getByText("英語の「集合場所の目印」を入れてください。").first()).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "集合場所の目印（英語）" })).toHaveAttribute("aria-invalid", "true");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await page.waitForTimeout(400);
  expect(saves).toHaveLength(0);
  await expect(address).toHaveValue("1-2-3 Kamakura");
});

test("a product taking bookings with no guide says it is not there yet, that it shows at once for the confirmed, and that it is not a condition to start (#887)", async ({ page }) => {
  await mountHost(page, baseProduct({ status: "PUBLISHED", bookingOpen: true }));
  const dialog = await openEditor(page, "予約後に送る集合案内");
  await expect(dialog).toContainText("まだ入れていません。入れると、確定した人にすぐ見えます。");
  await expect(dialog).toContainText("受付を始める条件ではありません");
  await mountHost(page, baseProduct());
  const closed = await openEditor(page, "予約後に送る集合案内");
  await expect(closed).not.toContainText("まだ入れていません");
});

/** A synthetic page for the preview beside the editor (#840): what `/host/api/products/{id}/page-view` answers. */
function previewView(title = "Preview walk") {
  const offer = {
    id: "o1", name: title, shortDescription: null, pricing: { currency: "JPY", taxIncluded: true, adultPriceYen: 8000, child: null }, capacity: 6, maxPartySize: 6,
    minimumParticipants: 1, minimumChargeableParticipants: 1, cancellationTerms: { cancellationWindowMinutesBeforeStart: 1440, refundBasisPoints: 10000 }, durationMinutes: 90,
    startTime: "10:00", weekdays: [0, 6], cancellationPolicy: { code: "FREE_UNTIL_24H", freeCancellationHoursBefore: 24 }, acceptanceMode: "INSTANT", bookingQuestions: [], bookingQuestionsFingerprint: "b".repeat(64),
  };
  const publication = {
    slug: "preview-walk", publicTitle: title, sellerDisplayName: "Synthetic Seller", bookingAvailable: true, providerPublicName: "Synthetic Host", providerKind: "PERSON",
    content: { lead: "A walk to preview.", description: "What a traveller reads.", facts: { language: "English" }, highlights: ["One"], included: ["Tea"], notIncluded: [],
      knowBeforeYouGo: ["Arrive on time."], notSuitableFor: [], timeline: [], faq: [{ question: "Is it far?", answer: "No." }] },
    japanese: { title: "見え方の散歩", lead: "見え方を確かめる散歩。", description: "旅行者が読むこと。", language: "英語", highlights: [], included: ["お茶"], notIncluded: [], knowBeforeYouGo: [], notSuitableFor: [], timeline: [], faq: [] },
    photos: [], providerPhoto: null, businessLogo: null, meetingOverview: "Near the station", meetingPointDisclosure: "AFTER_BOOKING", meetingPoint: null, publicMapPoint: null, publicMapArea: null,
    japaneseOnly: false, publishedAtUtc: "2026-11-01T00:00:00.000Z", currency: "JPY", unitAmount: 8000,
  };
  return { view: {
    item: { publication, saleTerms: { title, currency: "JPY", sellerDisplayName: "Synthetic Seller", offers: [offer], conditionsVersion: null }, sellerDisclosure: null, hostBio: null, memberProfiles: [] },
    reads: { reviews: null, nextDates: [], leadHours: null, relatedGuides: { guides: [], draftSlugs: [] }, relatedCards: [], classification: { category: "food", area: "kamakura", companions: [], occasions: [] } },
    settings: { siteUrl: "https://experience.example", bookingsEnabled: true, guestBookingEnabled: true, guestQuestionsEnabled: false, groupInquiryEnabled: true, peoplePagesEnabled: false, nihoWebOrigin: "https://niho.example", translationNotice: false },
  } };
}

test("with no item chosen, the page beside the list says which page it is, and 「◯◯を編集」 opens that item, by mouse and by keyboard (#840)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const asked: string[] = [];
  await mountHost(page, baseProduct({ status: "PUBLISHED", bookingOpen: true, publicationNeedsUpdate: true }), [], [], {
    pageView: (query) => { asked.push(`${query.get("source")}:${query.get("locale")}`); return { json: previewView(query.get("source") === "draft" ? "Preview walk, draft" : "Preview walk") }; },
  });
  const preview = page.locator("[data-host-publication-preview]");
  const shown = preview.getByRole("group", { name: "見え方" });
  await expect(shown.getByRole("button", { name: "公開中のページ" })).toHaveAttribute("aria-pressed", "true");
  await expect(preview).toContainText("保存した変更は、まだページに出ていません");
  await expect(preview.locator("[data-preview-page] h1")).toHaveText("Preview walk");
  // The saved draft, read once when first shown.
  await shown.getByRole("button", { name: "下書きの見え方" }).click();
  await expect(preview.locator("[data-preview-page] h1")).toHaveText("Preview walk, draft");
  await expect(preview).not.toContainText("保存した変更は、まだページに出ていません");
  await shown.getByRole("button", { name: "公開中のページ" }).click();
  await expect(preview.locator("[data-preview-page] h1")).toHaveText("Preview walk");
  expect(asked).toEqual(["published:en", "draft:en"]);
  // Pressing a part opens its item; closing it brings the page back.
  await preview.locator('[data-edit-part="title"]').click();
  await expect(page.getByRole("dialog", { name: "体験名", exact: true })).toBeVisible();
  await expect(preview).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-host-publication-preview]")).toBeVisible();
  // The keyboard reaches the same entries, by name: 「ひとこと紹介を編集」, Enter opens it.
  const lead = page.locator("[data-host-publication-preview]").getByRole("button", { name: "ひとこと紹介を編集" });
  await lead.focus();
  await expect(lead).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "ひとこと紹介", exact: true })).toBeVisible();
});

test("the page keeps 下書きの見え方 while an item is open, and reads again only after a save (#840)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const asked: string[] = [];
  await mountHost(page, baseProduct({ status: "PUBLISHED", bookingOpen: true }), [], [], {
    pageView: (query) => { asked.push(String(query.get("source"))); return { json: previewView(query.get("source") === "draft" ? `Draft read ${asked.length}` : "Preview walk") }; },
  });
  const preview = page.locator("[data-host-publication-preview]");
  const draft = preview.getByRole("group", { name: "見え方" }).getByRole("button", { name: "下書きの見え方" });
  await draft.click();
  await expect(preview.locator("[data-preview-page] h1")).toHaveText("Draft read 2");
  // An item opened and closed with no change: still the draft, nothing read again.
  await preview.locator('[data-edit-part="title"]').click();
  const title = page.getByRole("dialog", { name: "体験名", exact: true });
  await expect(title).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(title).toHaveCount(0);
  await expect(draft).toHaveAttribute("aria-pressed", "true");
  await expect(preview.locator("[data-preview-page] h1")).toHaveText("Draft read 2");
  expect(asked).toEqual(["published", "draft"]);
  // A saved change: closing shows the draft still, read again with what was saved.
  await preview.locator('[data-edit-part="title"]').click();
  await title.getByLabel("体験名").fill("Renamed walk");
  await title.getByRole("button", { name: "保存", exact: true }).click();
  await expect(title).toHaveCount(0);
  await expect(draft).toHaveAttribute("aria-pressed", "true");
  await expect(preview.locator("[data-preview-page] h1")).toHaveText("Draft read 3");
  expect(asked).toEqual(["published", "draft", "draft"]);
});

test("the page beside the list moves nothing: its links, booking and questions cannot be pressed or reached; only the edit entries can (#840)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mountHost(page, baseProduct({ status: "PUBLISHED", bookingOpen: true }), [], [], { pageView: () => ({ json: previewView() }) });
  const shown = page.locator("[data-preview-page]");
  await expect(shown.locator("h1")).toHaveText("Preview walk");
  const url = page.url();
  // Every link and every control of the page is inert; the editor's entries are not.
  const live = await shown.evaluate((root) => [...root.querySelectorAll("a, button, input, select, textarea, summary")]
    .filter((element) => !element.closest("[inert]")).map((element) => element.getAttribute("data-edit-target") ?? element.outerHTML.slice(0, 60)));
  expect(live.length).toBeGreaterThan(0);
  for (const entry of live) expect(entry).toMatch(/^(photos|title|language|price|party|cancellation|lead|highlights|description|timeline|included|members|meeting|notes|faq)$/);
  await shown.getByText("A walk to preview.").click({ force: true });
  await page.keyboard.press("Escape");
  await shown.getByRole("heading", { name: "Is it far?" }).click({ force: true }).catch(() => undefined);
  expect(page.url()).toBe(url);
});

test("the page beside the list follows the language on the left, says when that language has no page, and can be read again after a failure, while editing goes on (#840)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  let fail = true;
  await mountHost(page, baseProduct(), [], [], {
    pageView: (query) => {
      if (fail) return { status: 503, json: {} };
      return query.get("locale") === "ja" ? { json: { view: null, reason: "LANGUAGE" } } : { json: previewView() };
    },
  });
  const preview = page.locator("[data-host-publication-preview]");
  // Not public: only the saved draft, named in words.
  await expect(preview.getByRole("heading", { name: "下書きの見え方" })).toBeVisible();
  await expect(preview.getByRole("group", { name: "見え方" })).toHaveCount(0);
  await expect(preview).toContainText("ページを読み込めませんでした。編集は続けられます。");
  // The list still opens an item.
  await openEditor(page, "体験名");
  await page.keyboard.press("Escape");
  fail = false;
  await page.locator("[data-host-publication-preview]").getByRole("button", { name: "読み込み直す" }).click();
  await expect(page.locator("[data-preview-page] h1")).toHaveText("Preview walk");
  await page.getByRole("group", { name: "原稿の言語" }).getByRole("button", { name: /日本語/ }).click();
  await expect(page.locator("[data-host-publication-preview]")).toContainText("この言語のページはまだありません");
});

test("below lg there is no page beside the list (#840)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mountHost(page, baseProduct(), [], [], { pageView: () => ({ json: previewView() }) });
  await expect(page.locator('[data-editor-card="title"]')).toBeVisible();
  await expect(page.locator("[data-host-publication-preview]")).toHaveCount(0);
});

