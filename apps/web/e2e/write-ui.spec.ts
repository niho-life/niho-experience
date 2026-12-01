import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { BODY_ONE_TABLE, BODY_ONE_TABLE_ONE_NOTE, BODY_ONE_TABLE_TWO_NOTES } from "../src/lib/write/fixtures/write-bodies";
import { japaneseHeadingsOutsideW6, japaneseTextOutsideNihoSans, japaneseTextOutsideWeightScale } from "./support/japanese-type";

const ID = "00000000-0000-4000-8000-000000000478";
const COVER_ID = "00000000-0000-4000-8000-000000000479";
const UPDATED = "2026-11-08T01:00:00.000Z";
const auditSerious = async (page: Page) => {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.filter((item) => item.impact === "serious" || item.impact === "critical").map((item) => item.id)).toEqual([]);
};

type SyntheticGuide = {
  id: string;
  slug: string;
  subject: { kind: "PROVIDER"; providerId: string };
  title: string;
  description: string;
  categorySlug?: string;
  content: { markdown: string; language: "en"; author?: { name: string; role: string; bio: string } };
  cover?: { assetId: string; alt: string; credit: string; webConfirmed: boolean };
  draftProductLinks: readonly { providerId: string; productId: string }[];
  status: "DRAFT" | "PUBLISHED" | "STOPPED" | "OPS_STOPPED";
  revision: number;
  currentPublication?: { id: number; number: number; sourceRevision: number; visibility: "PUBLIC" | "UNLISTED"; publishedAtUtc: string };
  createdAtUtc: string;
  updatedAtUtc: string;
};

function initialGuide(): SyntheticGuide {
  return {
    id: ID, slug: "slow-kamakura-morning", subject: { kind: "PROVIDER", providerId: "provider-e2e" },
    title: "A slow Kamakura morning", description: "A quiet guide to the neighborhood.", categorySlug: "local-life",
    content: { markdown: "## Start with the market\n\nWalk slowly and greet the neighbors.", language: "en", author: { name: "Sample Writer", role: "Local host", bio: "Writes about everyday Kamakura." } },
    draftProductLinks: [], status: "DRAFT", revision: 1,
    createdAtUtc: "2026-11-08T00:00:00.000Z", updatedAtUtc: UPDATED,
  };
}

async function mockWriterApi(page: Page, withCover = false, withUnavailableLink = false, options: { holdUploads?: boolean } = {}) {
  let guide: SyntheticGuide = withCover ? {
    ...initialGuide(),
    content: { ...initialGuide().content, markdown: `${initialGuide().content.markdown}\n\n![A table at NIHO](niho-guide-asset:${COVER_ID})` },
    cover: { assetId: COVER_ID, alt: "A table at NIHO", credit: "NIHO", webConfirmed: true },
  } : initialGuide();
  if (withUnavailableLink) guide = { ...guide, draftProductLinks: [{ providerId: "provider-revoked", productId: "product-revoked" }] };
  let createAttempts = 0;
  const createIds: string[] = [];
  const events: string[] = [];
  const uploads: Array<{ id: string; width: number; height: number; webConfirmed: boolean }> = [];
  let uploadsReleased = false;
  let release: () => void = () => undefined;
  let nextSave: "ok" | "401" | "409" | "409-published" = "ok";

  await page.context().route("**/host/auth/write-bridge?**", async (route) => {
    events.push("relogin");
    await route.fulfill({ status: 200, contentType: "text/html", body: "<title>Signed in</title><p>Signed in</p>" });
  });
  await page.context().route(`**/write/${ID}/preview`, async (route) => {
    events.push("preview");
    await route.fulfill({ status: 200, contentType: "text/html", body: `<title>Private preview</title><h1>${guide.title}</h1><p>${guide.content.markdown}</p>` });
  });
  await page.context().route("**/guides/*", async (route) => {
    events.push("public");
    await route.fulfill({ status: 200, contentType: "text/html", body: `<title>Public guide</title><h1>${guide.title}</h1>` });
  });
  await page.route("**/write/api/guides**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (url.pathname === "/write/api/guides" && method === "POST") {
      const body = request.postDataJSON() as { id: string };
      createIds.push(body.id); createAttempts++;
      if (createAttempts === 1) { await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "unavailable" }) }); return; }
      events.push("create");
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ guide: { id: ID }, created: true, experienceLinked: true }) }); return;
    }
    if (url.pathname === `/write/api/guides/${ID}` && method === "PATCH") {
      if (nextSave === "401") { nextSave = "ok"; await route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "unauthenticated" }) }); return; }
      if (nextSave === "409-published") {
        nextSave = "ok";
        // 別のタブが、記事のURLを変えて初回公開した（公開後は、URLを変える保存を store が 409 で断る）
        guide = { ...guide, slug: "renamed-by-other-tab", title: "Server latest", status: "PUBLISHED", revision: guide.revision + 4, updatedAtUtc: UPDATED, currentPublication: { id: 1, number: 1, sourceRevision: guide.revision + 3, visibility: "PUBLIC", publishedAtUtc: UPDATED } };
        await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "conflict" }) }); return;
      }
      if (nextSave === "409") {
        nextSave = "ok";
        // 別の画面が先に保存した、という状態。サーバーの版が進み、題名が変わっている
        guide = { ...guide, revision: guide.revision + 4, title: "Server latest", updatedAtUtc: UPDATED };
        await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "conflict" }) }); return;
      }
      const body = request.postDataJSON() as Record<string, unknown> & { expectedRevision: number; content: SyntheticGuide["content"] };
      const { expectedRevision, ...draft } = body;
      expect(expectedRevision).toBe(guide.revision);
      if (guide.status !== "DRAFT" && draft.slug !== guide.slug) {
        events.push("slug-rejected");
        await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "conflict" }) }); return;
      }
      if (withUnavailableLink && Array.isArray(draft.draftProductLinks) && draft.draftProductLinks.length > 0) {
        await route.fulfill({ status: 422, json: { error: "guide_product_link_unavailable" } });
        return;
      }
      guide = { ...guide, ...draft, cover: draft.cover === null ? undefined : draft.cover as SyntheticGuide["cover"], revision: guide.revision + 1, updatedAtUtc: UPDATED };
      events.push(`save:${guide.revision}`);
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ guide }) }); return;
    }
    if (url.pathname === `/write/api/guides/${ID}` && method === "GET") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ guide }) }); return;
    }
    if (url.pathname === `/write/api/guides/${ID}/media/${COVER_ID}` && method === "DELETE") {
      const body = request.postDataJSON() as { expectedRevision: number };
      expect(body.expectedRevision).toBe(guide.revision);
      guide = { ...guide, cover: undefined, revision: guide.revision + 1 };
      events.push("revoke-cover");
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ guide }) }); return;
    }
    if (url.pathname === `/write/api/guides/${ID}/publication` && method === "POST") {
      const body = request.postDataJSON() as { expectedRevision: number; visibility: "PUBLIC" | "UNLISTED" };
      expect(body.expectedRevision).toBe(guide.revision);
      guide = { ...guide, status: "PUBLISHED", revision: guide.revision + 1, currentPublication: { id: 1, number: 1, sourceRevision: body.expectedRevision, visibility: body.visibility, publishedAtUtc: UPDATED } };
      events.push(`publish:${body.expectedRevision}`);
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ guide, publication: { status: "PUBLISHED", visibility: body.visibility, url: `/guides/${guide.slug}` } }) }); return;
    }
    if (url.pathname === `/write/api/guides/${ID}/publication` && method === "DELETE") {
      const body = request.postDataJSON() as { expectedRevision: number };
      expect(body.expectedRevision).toBe(guide.revision);
      guide = { ...guide, status: "STOPPED", revision: guide.revision + 1 };
      events.push("stop");
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ guide, publication: { status: "STOPPED", url: `/guides/${guide.slug}` } }) }); return;
    }
    if (url.pathname === `/write/api/guides/${ID}/media` && method === "POST") {
      const asset = { id: `00000000-0000-4000-8000-00000000092${uploads.length}`, width: 640, height: 480, webConfirmed: false };
      uploads.push(asset); events.push(`upload:${request.headers()["content-type"]}`);
      if (options.holdUploads && !uploadsReleased) await new Promise<void>((resolve) => { release = resolve; });
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ asset }) }); return;
    }
    if (url.pathname === `/write/api/guides/${ID}/media` && method === "GET") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ assets: uploads }) }); return;
    }
    await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not_found" }) });
  });
  return { get guide() { return guide; }, uploads, releaseUploads() { uploadsReleased = true; release(); }, createIds, events, setNextSave(value: "401" | "409" | "409-published") { nextSave = value; } };
}

test("opening an existing article does not create an unpublished revision", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor lifecycle");
  const api = await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit/${ID}`);
  await expect(page.getByRole("heading", { name: "記事の設定" })).toBeVisible();
  // 上部ヘッダー（/host と同じ）の下に、題の左の「‹ 記事」で一覧へ戻る。二重の一覧（サイドバーの記事の並び）は無い（#845）
  await expect(page.locator("[data-host-header]")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "ホストのメニュー" }).getByRole("link", { name: "記事", exact: true })).toHaveCount(0);
  await expect(page.locator(".write-editor-title").getByRole("link", { name: "記事", exact: true })).toHaveAttribute("href", "/write");
  await expect(page.locator(".write-editor-header .write-publication-status")).toHaveText("下書き");
  await page.waitForTimeout(1200); // Exceeds the editor's 900ms autosave debounce.
  expect(api.events.filter((event) => event.startsWith("save:"))).toEqual([]);
  expect(api.guide.revision).toBe(1);
});

test("lets a writer remove a saved experience link that is no longer available", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor interaction");
  const api = await mockWriterApi(page, false, true);
  await page.goto(`/write/write-e2e-fixture/edit-revoked-link/${ID}`);
  await expect(page.getByRole("heading", { name: "記事の設定" })).toBeVisible();
  // The heading can render on the server before the title field has its React change handler.
  await expect(page.locator(".write-prosemirror[contenteditable='true']")).toBeVisible();
  await page.getByLabel("タイトル", { exact: true }).fill("Text saved after removing the expired link");
  await expect(page.getByRole("alert").filter({ hasText: "現在は関連付けられない体験があります" })).toBeVisible({ timeout: 15_000 });
  await page.getByText("関連する体験", { exact: true }).click();
  await expect(page.getByText("利用できない関連体験")).toBeVisible();
  await page.getByRole("button", { name: "関連を解除" }).click();
  await expect.poll(() => api.guide.title).toBe("Text saved after removing the expired link");
  expect(api.guide.draftProductLinks).toEqual([]);
  expect(api.events.some((event) => event.startsWith("save:"))).toBe(true);
});

test("画面の日本語は NIHO Sans、英語の記事の題と本文は英語のサイトと同じ書体（#670）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "the type is the same at every width");
  await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit/${ID}`);
  await expect(page.getByRole("heading", { name: "記事の設定" })).toBeVisible();
  expect(await japaneseTextOutsideNihoSans(page)).toEqual([]);
  expect(await japaneseHeadingsOutsideW6(page)).toEqual([]);
  expect(await japaneseTextOutsideWeightScale(page)).toEqual([]);
  const family = (selector: string) => page.locator(selector).first().evaluate((element) => getComputedStyle(element).fontFamily);
  expect(await family("#write-settings-title")).toMatch(/^"Nunito Variable", "NIHO Sans"/);
  // 英語の記事（fixture は language: "en"）は、公開される英語のページと同じ見た目で書く
  await expect(page.locator("#write-title")).toHaveAttribute("lang", "en");
  await expect(page.locator("#write-title")).toHaveCSS("font-weight", "400");
  await expect(page.locator(".write-prosemirror h2")).toHaveCSS("font-weight", "400");
  expect(await family("#write-title")).toMatch(/^"Fraunces Variable"/);
  expect(await family(".write-prosemirror")).toMatch(/^"Nunito Variable", "Hiragino Sans"/);
});

test("1280px and 1024px keep the paper and publish checks aligned in two columns", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor layout");
  await mockWriterApi(page);
  for (const width of [1280, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/write/write-e2e-fixture/edit/${ID}`);
    const paper = page.locator(".write-rail");
    const checks = page.locator(".write-check-panel");
    await expect(paper).toBeVisible();
    await expect(checks).toBeVisible();
    const [paperBox, checksBox] = await Promise.all([paper.boundingBox(), checks.boundingBox()]);
    expect(paperBox).not.toBeNull();
    expect(checksBox).not.toBeNull();
    expect(Math.abs(paperBox!.y - checksBox!.y)).toBeLessThanOrEqual(2);
    expect(checksBox!.x).toBeGreaterThan(paperBox!.x + paperBox!.width);
    expect(paperBox!.y).toBeLessThan(900);
    expect(checksBox!.y).toBeLessThan(900);
    const titleFontSize = await page.getByLabel("タイトル", { exact: true }).evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
    expect(titleFontSize).toBeLessThanOrEqual(44);
  }
});

test("article list filters and searches, distinguishes empty results, and creates only after dialog submit", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop list and dialog");
  const api = await mockWriterApi(page);
  await page.goto("/write/write-e2e-fixture/list");
  await expect(page.getByRole("heading", { level: 1, name: "記事" })).toBeVisible();
  const guideList = page.locator(".write-card-grid");
  // /host と同じ上部ヘッダー。二重の一覧（サイドバーの記事の並び）は無い
  await expect(page.locator("[data-host-header]")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "ホストのメニュー" }).getByRole("link", { name: "記事", exact: true })).toHaveCount(0);
  await expect(page.getByText("3件", { exact: true })).toBeAttached();
  await expect(guideList.getByRole("link", { name: /A slow Kamakura morning/ }).locator("img")).toHaveAttribute("src", `/write/api/guides/${ID}/media/${COVER_ID}`);
  const segments = page.getByRole("group", { name: "状態で絞り込む" });
  await expect(segments.getByRole("button", { name: /すべて/ })).toHaveAttribute("aria-pressed", "true");

  await segments.getByRole("button", { name: /停止中/ }).click();
  await expect(guideList.getByRole("link", { name: /Stopped neighborhood story/ })).toBeVisible();
  await segments.getByRole("button", { name: /公開中/ }).click();
  await expect(guideList.getByRole("link", { name: /Published neighborhood story/ })).toBeVisible();
  await expect(guideList.getByRole("link", { name: /A slow Kamakura morning/ })).toHaveCount(0);
  await page.getByPlaceholder("題名・URLで検索").fill("published-neighborhood-story");
  await expect(guideList.getByRole("link", { name: /Published neighborhood story/ })).toBeVisible();
  await page.getByPlaceholder("題名・URLで検索").fill("does-not-exist");
  // 何が効いて0件かを言い、解除の道を添える（#870）
  await expect(page.getByRole("heading", { name: "「does-not-exist」に合う公開中の記事はありません" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "最初の記事を書きましょう" })).toHaveCount(0);
  await page.getByRole("button", { name: "すべての記事を見る" }).click();
  await expect(page.getByPlaceholder("題名・URLで検索")).toHaveValue("");
  await expect(segments.getByRole("button", { name: /すべて/ })).toHaveAttribute("aria-pressed", "true");
  await expect(guideList.getByRole("link", { name: /A slow Kamakura morning/ })).toBeVisible();

  const dialog = page.getByRole("dialog", { name: "新しい記事" });
  const trigger = page.locator(".write-page-head").getByRole("button", { name: /新しい記事/ });
  await trigger.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Shift+Tab");
  expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();

  await trigger.click();
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((element: HTMLDialogElement) => element.matches(":modal"))).toBe(true);
  expect(api.createIds).toHaveLength(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  expect(api.createIds).toHaveLength(0);

  await trigger.click();
  await dialog.getByLabel("記事タイトル").fill("A new local story");
  await dialog.getByRole("button", { name: "下書きを作成" }).click();
  await expect(dialog.locator(".write-error")).toContainText("押し直しても、同じ記事が2つできることはありません");
  await dialog.getByRole("button", { name: "下書きを作成" }).click();
  await expect(page).toHaveURL(new RegExp(`/write/write-e2e-fixture/edit/${ID}$`));
  expect(api.createIds).toHaveLength(2);
  expect(api.createIds[0]).toBe(api.createIds[1]);
});

test("empty list, multi-provider choice and direct /new dialog keep their distinct safe states", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop list states");
  const api = await mockWriterApi(page);
  await page.goto("/write/write-e2e-fixture/list-empty");
  await expect(page.getByRole("heading", { name: "最初の記事を書きましょう" })).toBeVisible();
  await expect(page.locator(".write-empty")).toContainText("下書きを作る");
  await page.goto("/write/write-e2e-fixture/list-multi");
  await page.locator(".write-page-head").getByRole("button", { name: /新しい記事/ }).click();
  await expect(page.getByLabel("記事を書くホスト")).toBeVisible();
  await page.getByRole("button", { name: "新しい記事を閉じる" }).click();
  await page.goto("/write/write-e2e-fixture/new-direct");
  await expect(page.getByRole("dialog", { name: "新しい記事" })).toBeVisible();
  expect(api.createIds).toHaveLength(0);
  await auditSerious(page);
});

test("each article card says its state in words, with the date, category and (only when there are several) the host (#845)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop list states");
  await mockWriterApi(page);
  await page.goto("/write/write-e2e-fixture/list-states");
  const card = (name: string | RegExp) => page.locator(".write-card-grid li").filter({ hasText: name });
  await expect(card(/A slow Kamakura morning/)).toContainText("下書き");
  await expect(card(/A slow Kamakura morning/)).toContainText("暮らし");
  await expect(card(/Published neighborhood story/)).toContainText("公開中");
  await expect(card(/Published neighborhood story/)).not.toContainText("まだ公開していない変更があります");
  await expect(card(/Published story with unpublished edits/)).toContainText("公開中・まだ公開していない変更があります ・ 11月27日に更新");
  await expect(card(/Stopped neighborhood story/)).toContainText("停止中");
  await expect(card(/Stopped by operations/)).toContainText("運営により停止");
  await expect(card("無題の記事")).toContainText("下書き");
  await expect(card("無題の記事")).toContainText("カテゴリ未設定");
  await expect(card(/Second host story/)).toContainText("Second Owner");
  await expect(card(/Second host story/)).toContainText("関連体験 1");
  // 表紙が無い記事は、題名をもう一度出さず、静かな印（アイコンとカテゴリー）にする（#870）
  await expect(card(/Published neighborhood story/).locator("img")).toHaveCount(0);
  await expect(card(/Published neighborhood story/).getByText("Published neighborhood story", { exact: true })).toHaveCount(1);
  await expect(card(/A slow Kamakura morning/).locator("img")).toHaveCount(1);
  const segments = page.getByRole("group", { name: "状態で絞り込む" });
  await expect(segments.getByRole("button", { name: "すべて 7" })).toBeVisible();
  await expect(segments.getByRole("button", { name: "公開中 3" })).toBeVisible();
  await expect(segments.getByRole("button", { name: "下書き 2" })).toBeVisible();
  await expect(segments.getByRole("button", { name: "停止中 2" })).toBeVisible();
  await segments.getByRole("button", { name: /停止中/ }).click();
  await expect(page.locator(".write-card-grid li")).toHaveCount(2);
  await expect(page.locator(".write-card-grid li").first()).toContainText("停止中");
  await expect(page.locator(".write-card-grid li").nth(1)).toContainText("運営により停止");
  // 1つの画面に葉色の主操作は1つ
  const leaf = await page.locator("main button, main a").evaluateAll((items) => items.filter((item) => item.getClientRects().length > 0 && getComputedStyle(item).backgroundColor === "rgb(178, 214, 124)").length);
  expect(leaf).toBe(1);
  await auditSerious(page);
});

test("1403×671: the title, the filters and the first row of three cards are all visible (#845)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop list layout");
  await mockWriterApi(page);
  await page.setViewportSize({ width: 1403, height: 671 });
  await page.goto("/write/write-e2e-fixture/list-states");
  await expect(page.getByRole("heading", { level: 1, name: "記事" })).toBeVisible();
  const cards = page.locator(".write-card-grid li");
  const boxes = await Promise.all([0, 1, 2].map((index) => cards.nth(index).boundingBox()));
  for (const box of boxes) {
    expect(box).not.toBeNull();
    expect(box!.y + box!.height).toBeLessThanOrEqual(671);
  }
  expect(Math.abs(boxes[0]!.y - boxes[1]!.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(boxes[1]!.y - boxes[2]!.y)).toBeLessThanOrEqual(1);
  await expect(page.getByRole("group", { name: "状態で絞り込む" })).toBeInViewport();
  await expect(page.locator(".write-page-head").getByRole("button", { name: /新しい記事/ })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("a writer with no host keeps 記事 and the account menu, and answers an article-link invitation in the list (#845)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop writer-only");
  await mockWriterApi(page);
  let pending = true;
  const decisions: string[] = [];
  await page.route("**/write/api/article-links", (route) => route.fulfill({ json: { items: pending ? [{ id: "00000000-0000-4000-8000-000000000490", state: "PENDING", providerName: "Synthetic Host", inviterName: "Synthetic Owner", expiresAt: "2026-12-31T00:00:00.000Z" }] : [] } }));
  await page.route("**/write/api/article-links/*/*", (route) => {
    decisions.push(new URL(route.request().url()).pathname.split("/").at(-1)!);
    pending = false;
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto("/write/write-e2e-fixture/list-writer");
  const header = page.locator("[data-host-header]");
  await expect(header).toBeVisible();
  await expect(page.getByRole("navigation", { name: "ホストのメニュー" })).toHaveCount(0);
  await expect(header.getByRole("link", { name: /NIHO/ }).first()).toHaveAttribute("href", /^\/write/);
  await header.locator("summary").click();
  await expect(header.getByRole("link", { name: "記事", exact: true })).toHaveAttribute("href", /^\/write/);
  await expect(header.getByRole("link", { name: "アカウント" })).toBeVisible();
  await expect(header.getByRole("link", { name: "ホストを始める・サポート設定" })).toBeVisible();
  await expect(header.getByRole("button", { name: "ログアウト" })).toBeVisible();
  await header.locator("summary").click();

  const notice = page.getByRole("status").filter({ hasText: "記事連携の招待が1件届いています" });
  await expect(notice).toBeVisible();
  await expect(page.getByText("Synthetic Host ・ Synthetic Ownerさんからの招待")).toHaveCount(0);
  await notice.getByRole("button", { name: "内容を見る" }).click();
  await expect(page.getByText("Synthetic Host ・ Synthetic Ownerさんからの招待")).toBeVisible();
  await auditSerious(page);
  await page.getByRole("button", { name: "承諾する" }).click();
  await expect.poll(() => decisions).toEqual(["accept"]);
  await expect(notice).toHaveCount(0);
});

test("a writer with no host can open an article, and 記事 stays in the header menu (#845)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop writer-only");
  await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit-writer/${ID}`);
  await expect(page.getByRole("heading", { name: "記事の設定" })).toBeVisible();
  const header = page.locator("[data-host-header]");
  await header.locator("summary").click();
  await expect(header.getByRole("link", { name: "記事", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".write-editor-title").getByRole("link", { name: "記事", exact: true })).toBeVisible();
});

test("a failed invitation read and a revoked writer are told in a band, and the list stays usable (#845)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop writer-only");
  await mockWriterApi(page);
  await page.route("**/write/api/article-links", (route) => route.fulfill({ status: 403, json: { error: "forbidden" } }));
  await page.goto("/write/write-e2e-fixture/list-writer");
  await expect(page.getByRole("status").filter({ hasText: "記事ライター権限または招待が取り消されています。入力済みの下書きは残っています。" })).toBeVisible();
  await expect(page.locator(".write-card-grid li")).toHaveCount(1);
  await page.unroute("**/write/api/article-links");
  await page.route("**/write/api/article-links", (route) => route.fulfill({ status: 503, json: { error: "unavailable" } }));
  await page.reload();
  await expect(page.getByRole("status").filter({ hasText: "招待の状態を確認できません" })).toBeVisible();
});

test("login entry → idempotent create retry → latest save → private preview → publish → public guide → stop", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop flow");
  const api = await mockWriterApi(page);
  await page.goto("/write/write-e2e-fixture");
  await page.getByRole("link", { name: "NIHOでログインして記事を書く" }).click();
  await page.getByLabel("記事タイトル").fill("A new local story");
  await page.getByRole("button", { name: "下書きを作成" }).click();
  await expect(page.locator(".write-error")).toContainText("押し直しても、同じ記事が2つできることはありません");
  await page.getByRole("button", { name: "下書きを作成" }).click();
  await expect(page).toHaveURL(new RegExp(`/write/write-e2e-fixture/edit/${ID}$`));
  expect(api.createIds).toHaveLength(2);
  expect(api.createIds[0]).toBe(api.createIds[1]);

  const body = page.locator(".write-prosemirror");
  await body.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Last sentence.");
  const popupPromise = page.context().waitForEvent("page");
  await page.getByRole("button", { name: "プレビュー" }).click();
  const preview = await popupPromise;
  await expect(preview).toHaveTitle("Private preview");
  expect(api.guide.content.markdown).toContain("Last sentence");
  expect(api.events.indexOf("preview")).toBeGreaterThan(api.events.findIndex((event) => event.startsWith("save:")));

  await page.getByRole("button", { name: "公開する" }).click();
  await page.getByRole("dialog", { name: "記事を公開" }).getByRole("button", { name: "公開する" }).click();
  await expect(page.locator(".write-editor-header .write-publication-status")).toHaveText("公開中");
  await expect(page.getByRole("heading", { name: "記事の設定" })).toBeVisible();
  await expect(page.getByLabel("記事URL")).toHaveAttribute("readonly", "");
  await expect(page.getByRole("status").filter({ hasText: "記事を公開しました。" })).toBeVisible();
  await expect(page.getByRole("link", { name: "公開ページを見る" })).toHaveAttribute("href", `/guides/${api.guide.slug}`);
  const publicPagePromise = page.context().waitForEvent("page");
  await page.getByRole("link", { name: /\/guides\/slow-kamakura-morning/ }).click();
  const publicPage = await publicPagePromise;
  await expect(publicPage).toHaveTitle("Public guide");

  await body.click(); await page.keyboard.press("End"); await page.keyboard.type(" Unpublished edit.");
  await expect(page.locator(".write-editor-header .write-publication-status")).toHaveText("公開中・まだ公開していない変更があります");
  await page.getByLabel("記事のその他の操作", { exact: true }).click();
  await page.getByRole("button", { name: "公開を停止", exact: true }).click();
  // ブラウザの確認ではなく、ページの確認。既定のフォーカスは「やめる」。ボタンは結果の言葉（#870）
  const stopDialog = page.getByRole("dialog", { name: "公開を停止しますか？" });
  await expect(stopDialog.getByRole("button", { name: "やめる" })).toBeFocused();
  await stopDialog.getByRole("button", { name: "公開を停止する" }).click();
  await expect(page.getByRole("button", { name: "再公開" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "公開を停止しました。" })).toBeVisible();
  expect(api.events).toContain("stop");
});

test("401 keeps the editor mounted for a separate-tab relogin, then 409 asks which input to keep (#870)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop states");
  const api = await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit/${ID}`);
  await expect(page.locator(".write-prosemirror")).toBeVisible();
  api.setNextSave("401");
  await page.getByLabel("タイトル", { exact: true }).fill("A title kept through relogin");
  await expect(page.getByText("ログインの有効期限が切れました。編集内容はこのタブに残っています。")).toBeVisible();
  await expect(page.getByLabel("タイトル", { exact: true })).toHaveValue("A title kept through relogin");
  const loginPagePromise = page.context().waitForEvent("page");
  await page.getByRole("link", { name: "別タブで再ログイン" }).click();
  const loginPage = await loginPagePromise;
  await expect(loginPage).toHaveTitle("Signed in");
  await page.getByRole("button", { name: "再ログイン後に保存を再試行" }).click();
  await expect(page.getByText(/保存済み/)).toBeVisible();
  await expect(page.locator(".write-editor-title b")).toHaveText("A title kept through relogin");

  api.setNextSave("409");
  await page.getByLabel("タイトル", { exact: true }).fill("Conflicting local title");
  const conflict = page.getByRole("alert").filter({ hasText: "別の画面で、この記事が先に更新されました。" });
  await expect(conflict).toBeVisible();
  // 内部の言葉（revision）は出さず、選べる道を2つ＋コピーで示す（#870）
  await expect(conflict).not.toContainText(/revision/i);
  await expect(conflict.getByRole("button", { name: "自分の入力を残す" })).toBeVisible();
  await expect(conflict.getByRole("button", { name: "最新にする" })).toBeVisible();
  await expect(page.getByLabel("タイトル", { exact: true })).toHaveValue("Conflicting local title");

  // コピーの成功は、エラーの枠ではなく、状態として知らせる
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await conflict.getByRole("button", { name: "題名と本文をコピー" }).click();
  await expect(conflict.getByRole("status")).toHaveText("このタブの題名と本文をコピーしました。");
  await expect(page.locator(".write-action-error")).toHaveCount(0);

  // 最新にする：このタブの入力は消えると先に言い、やめるときは入力が残る
  await conflict.getByRole("button", { name: "最新にする" }).click();
  const latestDialog = page.getByRole("dialog", { name: "最新の記事に切り替えますか？" });
  await expect(latestDialog).toContainText("「Server latest」");
  await expect(latestDialog).toContainText("このタブの入力は消えます");
  await expect(latestDialog.getByRole("button", { name: "やめる" })).toBeFocused();
  await latestDialog.getByRole("button", { name: "やめる" }).click();
  await expect(page.getByLabel("タイトル", { exact: true })).toHaveValue("Conflicting local title");
  await conflict.getByRole("button", { name: "最新にする" }).click();
  await page.getByRole("dialog", { name: "最新の記事に切り替えますか？" }).getByRole("button", { name: "最新に切り替える" }).click();
  await expect(page.getByLabel("タイトル", { exact: true })).toHaveValue("Server latest");
  await expect(conflict).toHaveCount(0);
});

test("409 then 自分の入力を残す saves the tab's input on top of the latest revision (#870)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop states");
  const api = await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit/${ID}`);
  await expect(page.locator(".write-prosemirror")).toBeVisible();
  api.setNextSave("409");
  await page.getByLabel("タイトル", { exact: true }).fill("My input over the latest");
  const conflict = page.getByRole("alert").filter({ hasText: "別の画面で、この記事が先に更新されました。" });
  await expect(conflict).toBeVisible();
  await conflict.getByRole("button", { name: "自分の入力を残す" }).click();
  const dialog = page.getByRole("dialog", { name: "このタブの入力で置き換えますか？" });
  await expect(dialog).toContainText("「Server latest」");
  await dialog.getByRole("button", { name: "この入力で置き換える" }).click();
  await expect(conflict).toHaveCount(0);
  await expect(page.getByText(/保存済み/)).toBeVisible();
  expect(api.guide.title).toBe("My input over the latest");
  await expect(page.getByLabel("タイトル", { exact: true })).toHaveValue("My input over the latest");
});

test("409 after another tab published under a new URL: 自分の入力を残す keeps the tab's input but uses the published URL, and saves (#870)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop states");
  const api = await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit/${ID}`);
  await expect(page.locator(".write-prosemirror")).toBeVisible();
  await page.getByLabel("記事URL").fill("my-local-slug");
  await expect(page.getByText(/保存済み/)).toBeVisible();
  api.setNextSave("409-published");
  await page.getByLabel("タイトル", { exact: true }).fill("My input over the published one");
  const conflict = page.getByRole("alert").filter({ hasText: "別の画面で、この記事が先に更新されました。" });
  await expect(conflict).toBeVisible();
  await conflict.getByRole("button", { name: "自分の入力を残す" }).click();
  const dialog = page.getByRole("dialog", { name: "このタブの入力で置き換えますか？" });
  // 何を最新に合わせるかを、先に言う
  await expect(dialog).toContainText("記事のURLは、公開済みのものを使います。");
  await dialog.getByRole("button", { name: "この入力で置き換える" }).click();
  await expect(conflict).toHaveCount(0);
  await expect(page.getByText(/保存済み/)).toBeVisible();
  // 保存は通り（古い URL を送り続けて断られない）、入力は残り、URL は公開済みのもの
  expect(api.events).not.toContain("slug-rejected");
  expect(api.guide.title).toBe("My input over the published one");
  expect(api.guide.slug).toBe("renamed-by-other-tab");
  await expect(page.getByLabel("記事URL")).toHaveValue("renamed-by-other-tab");
  await expect(page.getByLabel("タイトル", { exact: true })).toHaveValue("My input over the published one");
});

test("an empty body asks for the article's own language: English articles say 英語, Japanese articles say 日本語 (#870)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor");
  await mockWriterApi(page);
  const placeholder = (url: string) => page.goto(url).then(() => page.locator(".write-prosemirror p").first().evaluate((element) => getComputedStyle(element, "::before").content));
  // `<html lang="ja">` の下でも、英語の記事は日本語の案内にならない
  expect(await placeholder(`/write/write-e2e-fixture/edit-blank/${ID}`)).toBe('"英語で本文を書く"');
  expect(await placeholder(`/write/write-e2e-fixture/edit-blank-ja/${ID}`)).toBe('"日本語で本文を書く"');
});

test("cover rights revocation waits for the saved revision and completes", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop rights flow");
  const api = await mockWriterApi(page, true);
  await page.goto(`/write/write-e2e-fixture/edit-photo/${ID}`);
  await expect(page.getByRole("heading", { name: "記事の設定" })).toBeVisible();
  await page.getByText("カバー写真を編集", { exact: true }).click();
  await page.getByRole("button", { name: "掲載権利を取り消す" }).click();
  // どの写真か・どこで使われているかを出し、既定のフォーカスは「やめる」。ボタンは結果の言葉（#870）
  const revokeDialog = page.getByRole("dialog", { name: "この写真の掲載権利を取り消しますか？" });
  await expect(revokeDialog).toContainText("NIHO");
  await expect(revokeDialog).toContainText("使われている場所：カバー写真");
  await expect(revokeDialog.getByRole("button", { name: "やめる" })).toBeFocused();
  await revokeDialog.getByRole("button", { name: "権利を取り消して外す" }).click();
  await expect.poll(() => api.events.includes("revoke-cover")).toBe(true);
  await expect(page.getByRole("button", { name: "掲載権利を取り消す" })).toHaveCount(0);
  await expect.poll(() => api.guide.content.markdown.includes(`niho-guide-asset:${COVER_ID}`)).toBe(false);
  await expect(page.locator(`.write-figure[data-asset-id="${COVER_ID}"]`)).toHaveCount(0);
});

test("「…」のメニューは、ほかの所を押す・Esc・項目を押す、のどれでも閉じる（#922）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor");
  await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit-published/${ID}`);
  const more = page.getByLabel("記事のその他の操作", { exact: true });
  const stop = page.getByRole("button", { name: "公開を停止", exact: true });
  await expect(stop).toBeHidden();

  await more.click();
  await expect(stop).toBeVisible();
  // ほかの所を押す
  await page.locator(".write-public-bar").click({ position: { x: 4, y: 4 } });
  await expect(stop).toBeHidden();

  // Esc：閉じて、フォーカスは「…」へ戻る
  await more.click();
  await expect(stop).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(stop).toBeHidden();
  await expect(more).toBeFocused();

  // 項目を押す：メニューは閉じて、確認が出る
  await more.click();
  await stop.click();
  await expect(page.getByRole("dialog", { name: "公開を停止しますか？" })).toBeVisible();
  await expect(stop).toBeHidden();
});

test("公開中で変更が無ければ公開設定は静かで、公開前チェックは済んだら1行に畳まれ、足りなくなれば開く（#870）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor");
  await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit-published/${ID}`);
  const settings = page.getByRole("button", { name: "公開設定" });
  await expect(settings).toBeVisible();
  // 葉色の主ボタンではない（急ぐ操作ではない）
  expect(await settings.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe("rgb(178, 214, 124)");
  const checks = page.getByRole("region", { name: "公開前チェック" });
  await expect(checks).toContainText("7 / 7");
  await expect(checks).toContainText("すべて済み");
  await expect(checks.getByText("完了")).toHaveCount(0);
  await checks.getByRole("button", { name: "開く" }).click();
  await expect(checks.getByText("完了")).toHaveCount(7);
  await checks.getByRole("button", { name: "たたむ" }).click();
  await expect(checks.getByText("完了")).toHaveCount(0);
  // 足りなくなったら、自動で開く。公開する操作も、変更があれば主ボタンに戻る
  await page.getByLabel("タイトル", { exact: true }).fill("");
  await expect(checks.getByText("不足")).toHaveCount(1);
  await expect.poll(() => page.locator(".write-header-actions").getByRole("button", { name: "変更を公開" }).evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(178, 214, 124)");
});

test("the formatting toolbar names every tool in words and each is at least 44px tall (#870)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor");
  await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit/${ID}`);
  const toolbar = page.getByRole("toolbar", { name: "本文の書式" });
  for (const name of ["本文", "見出し", "小見出し", "太字", "斜体", "リンク", "箇条書き", "番号リスト", "写真", "表", "囲み", "確認の印", "戻す", "やり直す"]) {
    const button = toolbar.getByRole("button", { name, exact: true });
    await expect(button).toBeVisible();
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
  }
  await expect(toolbar).not.toContainText(/H2|H3|alt/);
  await expect(page.getByText(/英語alt|H2見出し|revision/)).toHaveCount(0);
});

test("operations stop remains explicit and cannot publish", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop operations stop");
  await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit-ops/${ID}`);
  await expect(page.getByRole("alert").filter({ hasText: "運営により公開が停止されています" })).toContainText("Synthetic policy review");
  await expect(page.getByRole("button", { name: "公開する" })).toBeDisabled();
});

test("secondary setting failures keep the authorized article body mounted, and the header shows the article's host", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop auxiliary failure");
  const api = await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit-aux/${ID}`);
  await expect(page.getByText("一部の設定を読み込めませんでした。本文の編集は続けられます。")).toBeVisible();
  await expect(page.locator(".write-prosemirror")).toBeVisible();
  await page.waitForTimeout(1200);
  expect(api.events.filter((event) => event.startsWith("save:"))).toEqual([]);

  // URL に ?providerId= が無くても、ヘッダーは記事のホストを示し、リンクもそのホストを引き継ぐ
  await page.goto(`/write/write-e2e-fixture/edit-multi-provider/${ID}`);
  const header = page.locator("[data-host-header]");
  await expect(header.locator("summary")).toContainText("Second Owner");
  await expect(header.getByRole("link", { name: /NIHO/ }).first()).toHaveAttribute("href", /providerId=provider-two/);
});

test("publish checks open a closed settings section and focus the field to fix", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop checklist focus");
  await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit/${ID}`);
  await page.getByText("著者", { exact: true }).click();
  await page.getByLabel("名前").fill("");
  await page.getByLabel("タイトル", { exact: true }).fill("A title that must remain here");
  await page.getByText("著者", { exact: true }).click();
  await expect(page.getByLabel("タイトル", { exact: true })).toHaveValue("A title that must remain here");
  const requirement = page.locator(".write-check-panel li").filter({ hasText: "公開する著者名" });
  await requirement.getByRole("button", { name: "直す" }).click();
  await expect(page.getByLabel("名前")).toBeVisible();
  await expect(page.getByLabel("名前")).toBeFocused();
});

test("未保存のままヘッダー・メニュー・ログアウト・‹ 記事へ移ろうとすると確認が出て、やめると入力が残る（#845）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop header");
  const api = await mockWriterApi(page);
  const editUrl = `/write/write-e2e-fixture/edit/${ID}`;
  await page.goto(editUrl);
  await expect(page.locator(".write-prosemirror[contenteditable='true']")).toBeVisible();
  // 保存が 401 で止まっている間は、入力が保存されていない
  api.setNextSave("401");
  await page.getByLabel("タイトル", { exact: true }).fill("An unsaved title");
  await expect(page.getByText("ログインの有効期限が切れました。編集内容はこのタブに残っています。")).toBeVisible();

  const asked: string[] = [];
  page.on("dialog", (dialog) => { asked.push(dialog.message()); void dialog.dismiss(); });
  const header = page.locator("[data-host-header]");
  const openMenu = async () => { if (await header.locator("details[open]").count() === 0) await header.locator("summary").click(); };
  await header.getByRole("link", { name: /NIHO/ }).first().click();
  await page.getByRole("navigation", { name: "ホストのメニュー" }).getByRole("link", { name: "予約" }).click();
  await openMenu();
  await header.getByRole("link", { name: "記事", exact: true }).click();
  await openMenu();
  await header.getByRole("link", { name: "アカウント" }).click();
  await openMenu();
  await header.getByRole("button", { name: "ログアウト" }).click();
  await page.locator(".write-editor-title").getByRole("link", { name: "記事", exact: true }).click();
  expect(asked).toEqual(Array(6).fill("未保存の入力があります。この画面から移動しますか？"));
  await expect(page).toHaveURL(new RegExp(`${editUrl}$`));
  await expect(page.getByLabel("タイトル", { exact: true })).toHaveValue("An unsaved title");

  // 別タブで開く・外部へ行くリンクは、この画面に残るので確認しない
  await page.context().route(/\/experiences$/, (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<title>Traveler site</title>" }));
  await header.getByRole("link", { name: "体験サイトへ" }).evaluate((anchor) => anchor.setAttribute("target", "_blank"));
  const popupPromise = page.context().waitForEvent("page");
  await header.getByRole("link", { name: "体験サイトへ" }).click();
  await (await popupPromise).close();
  expect(asked).toHaveLength(6);

  // 確認で「移動する」を選ぶと、本当に移動する
  page.removeAllListeners("dialog");
  page.once("dialog", (dialog) => { asked.push(dialog.message()); void dialog.accept(); });
  await page.route(/\/write(\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<title>List</title><h1>List</h1>" }));
  await page.locator(".write-editor-title").getByRole("link", { name: "記事", exact: true }).click();
  await expect(page).toHaveURL(/\/write$/);
  expect(asked).toHaveLength(7);
});

test("保存済みなら、ヘッダーから離れるときに確認は出ない（#845）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop header");
  await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit/${ID}`);
  await expect(page.getByRole("heading", { name: "記事の設定" })).toBeVisible();
  const asked: string[] = [];
  page.on("dialog", (dialog) => { asked.push(dialog.message()); void dialog.dismiss(); });
  await page.route(/\/write(\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<title>List</title><h1>List</h1>" }));
  await page.locator(".write-editor-title").getByRole("link", { name: "記事", exact: true }).click();
  await expect(page).toHaveURL(/\/write$/);
  expect(asked).toEqual([]);
});

test("360px and 320px: the list never scrolls sideways, the filters scroll inside themselves, and メニュー leads back to the host screens", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "write-desktop", "mobile layout");
  await mockWriterApi(page);
  await page.goto("/write/write-e2e-fixture/list-states");
  await expect(page.locator("[data-host-header]")).toBeHidden();
  await expect(page.getByRole("link", { name: "メニュー", exact: true })).toHaveAttribute("href", "/host/menu");
  await expect(page.getByRole("heading", { level: 1, name: "記事" })).toBeVisible();
  const cards = page.locator(".write-card-grid li");
  const first = await cards.first().boundingBox();
  expect(first).not.toBeNull();
  expect(first!.x).toBeGreaterThanOrEqual(0);
  expect(first!.x + first!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  const metrics = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth }));
  expect(metrics.scroll).toBeLessThanOrEqual(metrics.width);
  for (const control of [page.getByRole("button", { name: /新しい記事/ }), page.getByPlaceholder("題名・URLで検索"), page.getByRole("group", { name: "状態で絞り込む" })]) {
    const box = await control.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(metrics.width);
  }
  await auditSerious(page);
});

test("360px and 320px keep primary actions and rails inside the viewport", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "write-desktop", "mobile layout");
  await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit/${ID}`);
  await expect(page.getByRole("link", { name: "メニュー", exact: true })).toHaveAttribute("href", "/host/menu?providerId=provider-e2e");
  await expect(page.locator(".write-editor-title").getByRole("link", { name: "記事", exact: true })).toBeVisible();
  // 公開中の記事は、見出し行に「公開設定」と「…」も並ぶ。それでも画面の幅に収まる
  await page.goto(`/write/write-e2e-fixture/edit-published/${ID}`);
  await expect(page.getByRole("button", { name: "公開設定" })).toBeVisible();
  const width = page.viewportSize()!.width;
  for (const control of [page.locator(".write-editor-title").getByRole("link", { name: "記事", exact: true }), page.getByRole("button", { name: "プレビュー" }), page.getByRole("button", { name: "公開設定" }), page.getByLabel("記事のその他の操作", { exact: true })]) {
    const box = await control.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  await page.goto(`/write/write-e2e-fixture/edit/${ID}`);
  const title = page.getByLabel("タイトル", { exact: true });
  await title.fill("A long title about experiencing the slower side of Kamakura and finding beautiful places around the neighborhood");
  const titleMetrics = await title.evaluate((element) => ({ height: element.clientHeight, content: element.scrollHeight, width: element.clientWidth, contentWidth: element.scrollWidth }));
  expect(titleMetrics.height).toBeGreaterThan(100);
  expect(titleMetrics.content).toBeLessThanOrEqual(titleMetrics.height + 1);
  expect(titleMetrics.contentWidth).toBeLessThanOrEqual(titleMetrics.width + 1);
  await expect(page.getByRole("button", { name: "プレビュー" })).toBeVisible();
  await expect(page.getByRole("button", { name: "公開する" })).toBeVisible();
  await page.getByRole("button", { name: "設定", exact: true }).click();
  await expect(page.getByRole("heading", { name: "記事の設定" })).toBeVisible();
  await page.getByLabel("カテゴリ").selectOption("");
  await page.getByRole("button", { name: "チェック", exact: true }).click();
  const categoryRequirement = page.locator(".write-check-panel li").filter({ hasText: "カテゴリ" });
  await categoryRequirement.getByRole("button", { name: "直す" }).click();
  await expect(page.getByLabel("カテゴリ")).toBeFocused();
  const metrics = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth }));
  expect(metrics.scroll).toBeLessThanOrEqual(metrics.width);
  for (const button of [page.getByRole("button", { name: "プレビュー" }), page.getByRole("button", { name: "公開する" })]) {
    const box = await button.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(metrics.width);
  }
  await auditSerious(page);
  await page.getByRole("button", { name: "本文", exact: true }).click();
  // Long articles keep the formatting toolbar below the sticky mobile tabs.
  await page.locator(".write-prosemirror").evaluate((element) => { element.style.minHeight = "1500px"; });
  await page.evaluate(() => window.scrollTo(0, 700));
  await expect.poll(async () => {
    const tabs = await page.locator(".write-mobile-tabs").boundingBox();
    const toolbar = await page.locator(".write-toolbar").boundingBox();
    return toolbar && tabs ? toolbar.y - tabs.y - tabs.height : -1;
  }).toBeGreaterThanOrEqual(0);
});

test("desktop host header menu shows 記事 only for the currently selected OWNER", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop host role gating");
  await page.goto("/host/auth/mock-login");
  await page.waitForURL(/\/host\/bookings/);
  // The console's PC header (#837) holds 記事 in its menu; /write uses the same header (#845).
  const banner = page.getByRole("banner");
  await banner.locator("summary:visible").click();
  await expect(banner.getByRole("link", { name: "記事", exact: true })).toBeVisible();
  await page.goto("/host/home?providerId=sample-provider-studio");
  await banner.locator("summary:visible").click();
  await expect(banner.getByRole("link", { name: "設定", exact: true })).toBeVisible();
  await expect(banner.getByRole("link", { name: "記事", exact: true })).toHaveCount(0);
});

// ---- 本文をいつでも編集できる（#923）。合成の原稿だけを使う ----

const BODY = ".write-prosemirror";
const saves = (api: { events: string[] }) => api.events.filter((event) => event.startsWith("save:"));
const openBody = async (page: Page, step: string) => {
  await page.goto(`/write/write-e2e-fixture/${step}/${ID}`);
  await expect(page.locator(BODY)).toBeVisible();
};
const caretAtEnd = async (page: Page, locator: ReturnType<Page["locator"]>) => {
  await locator.click();
  await page.keyboard.press("End");
};
/** 本文の終わりへ。クリックの位置にたよらず、キーで動く。 */
const caretAtDocumentEnd = async (page: Page) => {
  await page.locator(BODY).evaluate((element) => {
    element.focus();
    const range = document.createRange();
    range.selectNodeContents(element.lastElementChild!);
    range.collapse(false);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  // 編集器が選びなおしを受け取るのを待つ。
  await expect.poll(() => page.evaluate(() => window.getSelection()?.focusNode?.parentElement?.closest(".write-prosemirror") !== null)).toBe(true);
};
/** 貼り付け・ドラッグを、ファイルつきのイベントで起こす。 */
const dropFiles = (page: Page, kind: "paste" | "drop", files: Array<{ name: string; mimeType: string; size?: number }>, text?: string) => page.evaluate(({ kind: eventKind, files: list, text: plain }) => {
  const transfer = new DataTransfer();
  for (const file of list) transfer.items.add(new File([new Uint8Array(file.size ?? 8)], file.name, { type: file.mimeType }));
  if (plain !== undefined) transfer.setData("text/plain", plain);
  const target = document.querySelector(".write-prosemirror")!;
  const box = target.getBoundingClientRect();
  const event = eventKind === "paste"
    ? new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true })
    : new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true, clientX: box.left + 60, clientY: box.top + 60 });
  target.dispatchEvent(event);
}, { kind, files, text });

for (const [name, source, step] of [["表1つ", BODY_ONE_TABLE, "edit-table"], ["表1つ＋囲み2つ", BODY_ONE_TABLE_TWO_NOTES, "edit-table-notes"], ["表1つ＋囲み1つ", BODY_ONE_TABLE_ONE_NOTE, "edit-table-note"]] as const) {
  test(`${name}の本文は、読み取り専用にならず、開いて何も変えなければ保存も変更ありも起きない（#923）`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "write-desktop", "desktop editor lifecycle");
    const api = await mockWriterApi(page);
    await openBody(page, step);
    await expect(page.getByText("読み取り専用")).toHaveCount(0);
    await expect(page.locator(`${BODY} table`)).toHaveCount(1);
    await expect(page.locator(`${BODY} [role="note"]`)).toHaveCount(source.split(":::note").length - 1);
    // 触れて、押して、戻しても、書き方の違いだけでは保存しない。
    await page.locator(BODY).locator("p").first().click();
    await page.locator(`${BODY} table td`).first().click();
    await page.waitForTimeout(1300);
    expect(saves(api)).toEqual([]);
    await expect(page.locator(".write-editor-header .write-publication-status")).toHaveText("下書き");
    expect(api.guide.revision).toBe(1);
  });
}

test("表のそばの段落を直すと、表・囲み・列揃え・確認の印はそのままで、本文がひとつの版で保存される（#923）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor lifecycle");
  const api = await mockWriterApi(page);
  await openBody(page, "edit-table");
  await caretAtEnd(page, page.locator(`${BODY} p`).first());
  await page.keyboard.type("追記");
  await expect.poll(() => saves(api).length).toBe(1);
  const saved = api.guide.content.markdown;
  expect(saved).toContain("追記");
  expect(saved).toContain("| :--- | :---: | ---: |");
  expect(saved).toContain("風の日は \\| に注意");
  expect(saved).toContain("[**鎌倉の案内** ページ](/guides/synthetic-guide)");
  expect(saved).toContain("***歩きやすい***靴");
  // 書き直した形は、開き直しても同じ。
  expect(saved.split("\n| ").length).toBe(BODY_ONE_TABLE.split("\n| ").length);
});

test("表を編集する: 行・列を足す・消す、表を消す。保存で断られる形は、先に理由を言う（#923）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor lifecycle");
  const api = await mockWriterApi(page);
  await openBody(page, "edit-table");
  const cells = page.locator(`${BODY} table tr:last-child td`);
  await cells.first().click();
  const tools = page.getByRole("toolbar", { name: "表の操作" });
  await expect(tools).toBeVisible();
  // 行の先頭が空のまま保存することはできない。何が足りないかが出て、入力はこのタブに残る。
  await tools.getByRole("button", { name: "下に行を足す" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "行の見出し" })).toBeVisible();
  await page.waitForTimeout(1300);
  expect(saves(api)).toEqual([]);
  await page.locator(`${BODY} table tr:last-child td`).first().click();
  await page.keyboard.type("新しい場所");
  await expect(page.getByRole("alert").filter({ hasText: "行の見出し" })).toHaveCount(0);
  await expect.poll(() => saves(api).length).toBe(1);
  expect(api.guide.content.markdown).toContain("| 新しい場所 |  |  |");
  // 列を足すと、見出しの行の新しい列が空で、文字が要る。
  await tools.getByRole("button", { name: "右に列を足す" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "見出しの行に、空の列" })).toBeVisible();
  // 列は、選んでいるセルの右（先頭の列の右）に入る。ほかの列の揃えは、そのまま。
  await page.locator(`${BODY} table tr:first-child th`).nth(1).click();
  await page.keyboard.type("備考");
  await expect.poll(() => saves(api).length).toBe(2);
  expect(api.guide.content.markdown).toContain("| 場所 | 備考 | 着く時間 | 一言 |");
  expect(api.guide.content.markdown).toContain("| :--- | --- | :---: | ---: |");
  // 見出しの行は消せない。表そのものは消せる。
  await page.locator(`${BODY} table tr:first-child th`).first().click();
  await expect(tools.getByRole("button", { name: "行を消す" })).toBeDisabled();
  await expect(tools.getByRole("button", { name: "上に行を足す" })).toBeDisabled();
  await tools.getByRole("button", { name: "表を消す" }).click();
  await expect(page.locator(`${BODY} table`)).toHaveCount(0);
  await expect.poll(() => saves(api).length).toBe(3);
  expect(api.guide.content.markdown).not.toContain("| 場所 |");
});

test("囲みを入れる・はずす、確認の印を入れる・直す・はずす。確認の印が残っているあいだは、公開前の確認に出る（#923）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor lifecycle");
  const api = await mockWriterApi(page);
  await openBody(page, "edit-table-note");
  await caretAtDocumentEnd(page);
  await page.keyboard.press("Enter");
  await page.keyboard.type("囲みにする文");
  await page.getByRole("button", { name: "囲み", exact: true }).click();
  await expect.poll(() => saves(api).length).toBe(1);
  expect(api.guide.content.markdown).toContain(":::note\n囲みにする文\n:::");
  await page.getByRole("button", { name: "囲み", exact: true }).click();
  await expect.poll(() => saves(api).length).toBe(2);
  expect(api.guide.content.markdown).not.toContain("囲みにする文\n:::");
  // 確認の印
  await page.getByRole("button", { name: "確認の印" }).click();
  await page.getByLabel("あとで確かめること").fill("冬の営業時間");
  await page.getByRole("button", { name: "設定", exact: true }).click();
  await expect(page.locator(`${BODY} .write-confirm`)).toHaveText("要確認：冬の営業時間");
  await expect.poll(() => saves(api).length).toBe(3);
  expect(api.guide.content.markdown).toContain("[CONFIRM: 冬の営業時間]");
  await expect(page.getByText("確認の印を、本文からはずす").first()).toBeVisible();
  await page.locator(`${BODY} .write-confirm`).click();
  await page.getByRole("button", { name: "確認の印" }).click();
  await page.getByRole("button", { name: "印をはずす" }).click();
  await expect(page.locator(`${BODY} .write-confirm`)).toHaveCount(0);
  await expect.poll(() => saves(api).length).toBe(4);
  expect(api.guide.content.markdown).not.toContain("CONFIRM");
});

test("太字と斜体は、同じ文字に重ねられる（#923）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor lifecycle");
  const api = await mockWriterApi(page);
  await openBody(page, "edit-table-note");
  const paragraph = page.locator(`${BODY} > p`).last();
  await paragraph.click({ clickCount: 3 });
  await page.keyboard.press("ControlOrMeta+b");
  await page.keyboard.press("ControlOrMeta+i");
  await expect(page.getByRole("button", { name: "太字" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "斜体" })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => saves(api).length).toBe(1);
  expect(api.guide.content.markdown).toContain("***最後に、ゆっくり 歩きましょう。***");
});

test("Shift+Enter は段落を分け、戻す・やり直すのボタンで、書いた文字が戻る（#923）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor lifecycle");
  const api = await mockWriterApi(page);
  await openBody(page, "edit-table-note");
  await caretAtDocumentEnd(page);
  await page.keyboard.type("一行め");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("二行め");
  await expect.poll(() => saves(api).length).toBe(1);
  expect(api.guide.content.markdown).toContain("一行め\n\n二行め");
  await page.getByRole("button", { name: "戻す", exact: true }).click();
  await expect(page.locator(BODY)).not.toContainText("二行め");
  await page.getByRole("button", { name: "やり直す", exact: true }).click();
  await expect(page.locator(BODY)).toContainText("二行め");
});

test("書いてすぐ消して元に戻しても、保存し直さない（#923）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor lifecycle");
  const api = await mockWriterApi(page);
  await openBody(page, "edit-table");
  await caretAtEnd(page, page.locator(`${BODY} p`).first());
  await page.keyboard.type("あ");
  await page.keyboard.press("Backspace");
  await page.waitForTimeout(1300);
  expect(saves(api)).toEqual([]);
});

test("日本語の変換中は、保存も表示の入れ替えも起きず、確定したあとに保存される。表のセルでも同じ（#923）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor lifecycle");
  const api = await mockWriterApi(page);
  await openBody(page, "edit-table");
  await page.locator(`${BODY} table tr:last-child td`).nth(2).click();
  const session = await page.context().newCDPSession(page);
  await session.send("Input.imeSetComposition", { text: "かまくら", selectionStart: 4, selectionEnd: 4 });
  await page.waitForTimeout(1300);
  expect(saves(api)).toEqual([]);
  await expect(page.locator(`${BODY} table`)).toHaveCount(1);
  await session.send("Input.insertText", { text: "鎌倉" });
  await expect.poll(() => saves(api).length).toBe(1);
  expect(api.guide.content.markdown).toContain("鎌倉");
});

test("開けない本文は、「読み取り専用」とは言わず、何行目の何が読めないかと問い合わせの入口を出し、本文はそのまま残る（#923）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor lifecycle");
  const api = await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit-unreadable/${ID}`);
  await expect(page.getByRole("heading", { name: "この本文は、この画面では開けません" })).toBeVisible();
  await expect(page.getByText("読み取り専用")).toHaveCount(0);
  await expect(page.getByText("5 行目「<div class=\"embed\">地図の埋め込み</div>」の書き方を、この画面では扱えません。")).toBeVisible();
  await expect(page.getByRole("link", { name: /NIHOに問い合わせ/ })).toHaveAttribute("href", /^mailto:/);
  await expect(page.getByLabel("記事本文（そのまま）")).toHaveValue(/地図の埋め込み/);
  await page.waitForTimeout(1300);
  expect(saves(api)).toEqual([]);
});

test("旧形式（URL）の写真は、開けて、残せて、はずせる。残っているあいだは、保存できない理由を言う（#923）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor lifecycle");
  const api = await mockWriterApi(page);
  await openBody(page, "edit-legacy-photo");
  await expect(page.getByText("旧形式の写真です")).toBeVisible();
  await caretAtDocumentEnd(page);
  await page.keyboard.type("追記");
  await expect(page.getByRole("alert").filter({ hasText: "旧形式（URL）の写真が残っています" })).toBeVisible();
  await page.waitForTimeout(1300);
  expect(saves(api)).toEqual([]);
  await page.locator(`${BODY} figure`).click();
  await page.getByRole("button", { name: "写真", exact: true }).click();
  await page.getByRole("button", { name: /記事から外す/ }).click();
  await expect(page.locator(`${BODY} figure`)).toHaveCount(0);
  await expect.poll(() => saves(api).length).toBe(1);
  expect(api.guide.content.markdown).toContain("追記");
  expect(api.guide.content.markdown).not.toContain("synthetic-old-bridge");
});

test("画像を貼り付ける・ドラッグする（複数枚も）と、説明なしで本文に入り、入れられない画像は理由を言う。説明が空の写真は、記事の題を使う（#923）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor lifecycle");
  const api = await mockWriterApi(page);
  await openBody(page, "edit-table-note");
  await page.locator(BODY).locator("> p").last().click();
  await dropFiles(page, "paste", [{ name: "kamakura_market.png", mimeType: "image/png" }]);
  await expect(page.locator(`${BODY} figure`)).toHaveCount(1);
  await expect.poll(() => saves(api).length).toBe(1);
  // 説明は付けない。保存する形は空の説明を持てないので、記事の題が入る。
  expect(api.guide.content.markdown).toContain(`![鎌倉の朝を歩く](niho-guide-asset:${api.uploads[0]!.id})`);
  await expect(page.locator(`${BODY} figure`).first().locator("figcaption")).toHaveCount(0);
  expect(api.events).toContain("upload:image/png");
  await dropFiles(page, "drop", [{ name: "a.png", mimeType: "image/png" }, { name: "b.jpg", mimeType: "image/jpeg" }, { name: "c.gif", mimeType: "image/gif" }, { name: "huge.png", mimeType: "image/png", size: 11 * 1024 * 1024 }]);
  await expect(page.locator(`${BODY} figure`)).toHaveCount(3);
  await expect(page.getByRole("alert").filter({ hasText: "「c.gif」は入れられません。JPEG か PNG にしてください。" })).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "「huge.png」は大きすぎます。10MB以下にしてください。" })).toBeVisible();
  expect(api.uploads).toHaveLength(3);
  // 題を直すと、説明が空の写真は新しい題を使う。題を空にすると「写真」。
  const before = saves(api).length;
  await page.getByLabel("タイトル").fill("朝の鎌倉");
  await expect.poll(() => saves(api).length).toBeGreaterThan(before);
  expect(api.guide.content.markdown).toContain(`![朝の鎌倉](niho-guide-asset:${api.uploads[0]!.id})`);
  expect(api.guide.content.markdown).not.toContain("![鎌倉の朝を歩く]");
  await page.getByLabel("タイトル").fill("");
  await expect.poll(() => api.guide.content.markdown).toContain(`![写真](niho-guide-asset:${api.uploads[0]!.id})`);
});

test("360px: 表は表の中だけが横に動き、ページは横に動かない。ツールバーの道具は44px以上（#923）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "write-desktop", "narrow screens");
  await mockWriterApi(page);
  await openBody(page, "edit-table");
  const wrapper = page.locator(`${BODY} .tableWrapper`).first();
  await expect(wrapper).toBeVisible();
  const sizes = await wrapper.evaluate((element) => ({ scroll: element.scrollWidth, client: element.clientWidth }));
  expect(sizes.scroll).toBeGreaterThan(sizes.client);
  const overflowing = await page.evaluate(() => [...document.querySelectorAll("body *")].filter((element) => !element.closest(".tableWrapper") && element.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 8).map((element) => `${element.tagName.toLowerCase()}.${String(element.className).slice(0, 60)}`));
  expect(overflowing, "画面の右にはみ出す要素").toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.locator(`${BODY} table td`).first().click();
  for (const tool of await page.locator(".write-toolbars .write-tool:visible").all()) {
    const box = await tool.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(43.5);
  }
});

test("Word・Excel などから貼ると、文が貼られる（見た目の画像は写真にしない）。画像だけのときは写真として入る（#923）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor lifecycle");
  const api = await mockWriterApi(page);
  await openBody(page, "edit-table-note");
  await caretAtDocumentEnd(page);
  await dropFiles(page, "paste", [{ name: "image.png", mimeType: "image/png" }], "Excel から貼った、一行の文");
  await expect(page.locator(BODY)).toContainText("Excel から貼った、一行の文");
  await expect(page.locator(`${BODY} figure`)).toHaveCount(0);
  await expect.poll(() => saves(api).length).toBe(1);
  expect(api.uploads).toHaveLength(0);
  expect(api.guide.content.markdown).toContain("Excel から貼った、一行の文");
  // 空白だけの文は、文とは見なさない（画像だけをコピーしたときに、空の文が付く環境がある）。
  await dropFiles(page, "paste", [{ name: "image.png", mimeType: "image/png" }], "  ");
  await expect(page.locator(`${BODY} figure`)).toHaveCount(1);
  expect(api.uploads).toHaveLength(1);
});

test("写真を入れているあいだに、もう一度貼る・落とすと、並んで走らせず、理由を言う（#923）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor lifecycle");
  const api = await mockWriterApi(page, false, false, { holdUploads: true });
  await openBody(page, "edit-table-note");
  await caretAtDocumentEnd(page);
  await dropFiles(page, "paste", [{ name: "a.png", mimeType: "image/png" }]);
  await expect(page.getByRole("status").filter({ hasText: "写真を入れています" })).toBeVisible();
  await dropFiles(page, "drop", [{ name: "b.png", mimeType: "image/png" }]);
  await expect(page.getByRole("alert").filter({ hasText: "いま写真を入れています。終わってから、もう一度入れてください。" })).toBeVisible();
  expect(api.uploads).toHaveLength(1);
  api.releaseUploads();
  await expect(page.locator(`${BODY} figure`)).toHaveCount(1);
  // 終わったあとは、また入れられる。
  await dropFiles(page, "drop", [{ name: "c.png", mimeType: "image/png" }]);
  await expect(page.locator(`${BODY} figure`)).toHaveCount(2);
});
