import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { BODY_ONE_TABLE, BODY_ONE_TABLE_ONE_NOTE, BODY_ONE_TABLE_TWO_NOTES } from "../src/lib/write/fixtures/write-bodies";
import { japaneseHeadingsOutsideW6, japaneseTextOutsideNihoSans, japaneseTextOutsideWeightScale } from "./support/japanese-type";

const ID = "00000000-0000-4000-8000-000000000478";
const COVER_ID = "00000000-0000-4000-8000-000000000479";
const UPLOADED_PHOTO_ID = "00000000-0000-4000-8000-000000000480";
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
  content: { markdown: string; language: "en" | "ja"; author?: { name: string; role: string; bio: string } };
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

async function mockWriterApi(page: Page, withCover = false, withUnavailableLink = false, options: { holdUploads?: boolean; takenSlugs?: readonly string[] } = {}) {
  let guide: SyntheticGuide = withCover ? {
    ...initialGuide(),
    content: { ...initialGuide().content, markdown: `${initialGuide().content.markdown}\n\n![A table at NIHO](niho-guide-asset:${COVER_ID})` },
    cover: { assetId: COVER_ID, alt: "A table at NIHO", credit: "NIHO", webConfirmed: true },
  } : initialGuide();
  if (withUnavailableLink) guide = { ...guide, draftProductLinks: [{ providerId: "provider-revoked", productId: "product-revoked" }] };
  let createAttempts = 0;
  const createIds: string[] = [];
  const createBodies: Record<string, unknown>[] = [];
  const events: string[] = [];
  const uploads: Array<{ id: string; width: number; height: number; publicCredit?: string; webConfirmed: boolean; previewUrl?: string }> = [];
  let uploadsReleased = false;
  let release: () => void = () => undefined;
  const mediaAssets = withCover ? [{ id: COVER_ID, width: 800, height: 600, publicCredit: "NIHO", webConfirmed: true }] : [];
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
      const body = request.postDataJSON() as { id: string; slug: string; title: string; description: string; categorySlug?: string; content: SyntheticGuide["content"] };
      createIds.push(body.id); createAttempts++; createBodies.push(body);
      if (createAttempts === 1) { await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "unavailable" }) }); return; }
      events.push("create");
      // 作ったものが、そのまま編集の画面で読める（新しい記事は、作成の答えをそのまま画面の記事にする、#927）
      guide = { ...guide, id: body.id, slug: body.slug, title: body.title, description: body.description, ...(body.categorySlug === undefined ? {} : { categorySlug: body.categorySlug }), content: body.content, draftProductLinks: url.searchParams.get("experience") ? [{ providerId: "provider-e2e", productId: "product-e2e" }] : [], status: "DRAFT", revision: 1, updatedAtUtc: UPDATED };
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ guide, created: true, experienceLinked: true }) }); return;
    }
    if (url.pathname === `/write/api/guides/${ID}/media` && method === "GET") {
      await route.fulfill({ status: 200, json: { assets: [...mediaAssets, ...uploads] } }); return;
    }
    if (url.pathname === `/write/api/guides/${ID}/media` && method === "POST") {
      const id = uploads.length === 0 ? UPLOADED_PHOTO_ID : `00000000-0000-4000-8000-00000000092${uploads.length}`;
      const asset = { id, width: 800, height: 600, publicCredit: "Sample Writer", webConfirmed: true, previewUrl: `/write/api/guides/${ID}/media/${id}` };
      uploads.push(asset);
      events.push("upload-photo", `upload:${request.headers()["content-type"]}`);
      if (options.holdUploads && !uploadsReleased) await new Promise<void>((resolve) => { release = resolve; });
      await route.fulfill({ status: 201, json: { asset } }); return;
    }
    if (url.pathname.startsWith(`/write/api/guides/${ID}/media/`) && method === "PUT") {
      const assetId = url.pathname.slice(`/write/api/guides/${ID}/media/`.length);
      await route.fulfill({ status: 200, json: { asset: [...mediaAssets, ...uploads].find((item) => item.id === assetId) } }); return;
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
      // 別の記事がもう使っている URL（#927）：理由の語つきの 409
      if (typeof draft.slug === "string" && draft.slug !== guide.slug && (options.takenSlugs ?? []).includes(draft.slug)) {
        events.push(`slug-taken:${draft.slug}`);
        await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "conflict", reason: "GUIDE_SLUG_TAKEN" }) }); return;
      }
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
    await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not_found" }) });
  });
  return { get guide() { return guide; }, uploads, releaseUploads() { uploadsReleased = true; release(); }, createIds, createBodies, events, setNextSave(value: "401" | "409" | "409-published") { nextSave = value; } };
}

test("opening an existing article does not create an unpublished revision", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor lifecycle");
  const api = await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit/${ID}`);
  await expect(page.locator("#write-settings")).toBeVisible();
  // 書くあいだは、ホストの画面の共通ヘッダーを出さない。左上の「‹ 記事」で一覧へ戻る。状態は上の1行に1つだけ（#925）
  await expect(page.locator("[data-host-header]")).toHaveCount(0);
  await expect(page.locator(".write-editor-header").getByRole("link", { name: "記事", exact: true })).toHaveAttribute("href", "/write");
  await expect(page.locator(".write-editor-header .write-publication-status")).toHaveText("下書き");
  // 題は1か所（上の行に繰り返さない）。公開 URL の帯・言語の注意の文・公開前チェックの常時表示は無い
  await expect(page.locator(".write-editor-header")).not.toContainText("A slow Kamakura morning");
  await expect(page.locator(".write-public-bar, .write-language-note")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "公開前チェック" })).toHaveCount(0);
  await page.waitForTimeout(1200); // Exceeds the editor's 900ms autosave debounce.
  expect(api.events.filter((event) => event.startsWith("save:"))).toEqual([]);
  expect(api.guide.revision).toBe(1);
});

test("lets a writer remove a saved experience link that is no longer available", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor interaction");
  const api = await mockWriterApi(page, false, true);
  await page.goto(`/write/write-e2e-fixture/edit-revoked-link/${ID}`);
  await expect(page.locator("#write-settings")).toBeVisible();
  // The heading can render on the server before the title field has its React change handler.
  await expect(page.locator(".write-prosemirror[contenteditable='true']")).toBeVisible();
  await page.getByLabel("タイトル", { exact: true }).fill("Text saved after removing the expired link");
  await expect(page.getByRole("alert").filter({ hasText: "現在は関連付けられない体験があります" })).toBeVisible({ timeout: 15_000 });
  // 右の列は開閉しない：関連する体験は、最初から見えている（#925）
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
  await expect(page.locator("#write-settings")).toBeVisible();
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

test("1403×671, 1280px and 1024px: the center (704px) and the right column sit side by side, and the right one scrolls on its own (#925)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor layout");
  await mockWriterApi(page);
  for (const [width, height] of [[1403, 671], [1280, 900], [1024, 768]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`/write/write-e2e-fixture/edit/${ID}`);
    const center = page.locator(".write-center");
    const side = page.locator(".write-side");
    await expect(center).toBeVisible();
    await expect(side).toBeVisible();
    const [centerBox, sideBox, headerBox] = await Promise.all([center.boundingBox(), side.boundingBox(), page.locator(".write-editor-header").boundingBox()]);
    expect(centerBox).not.toBeNull();
    expect(sideBox).not.toBeNull();
    // 上の1行の下から、まん中と右が並ぶ
    expect(Math.abs(centerBox!.y - sideBox!.y)).toBeLessThanOrEqual(2);
    expect(sideBox!.x).toBeGreaterThanOrEqual(centerBox!.x + centerBox!.width - 1);
    expect(headerBox!.y).toBe(0);
    const bodyBox = await page.locator(".write-body-field").boundingBox();
    if (width >= 1280) expect(Math.round(bodyBox!.width)).toBeLessThanOrEqual(704);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    // 右だけで巻く：中身が高ければ、右の列の中で巻き、画面の高さに収まる
    expect(sideBox!.height).toBeLessThanOrEqual(height);
    const titleFontSize = await page.getByLabel("タイトル", { exact: true }).evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
    expect(titleFontSize).toBeGreaterThanOrEqual(28);
    expect(titleFontSize).toBeLessThanOrEqual(64);
  }
});

test("article list filters and searches, distinguishes empty results, and links to a blank writing screen", async ({ page }, testInfo) => {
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

  // 「新しい記事」は、名義が1つなら、そのまま空の書く画面へのリンク（言語・題を先に聞く画面は無い、#927）。押すまで何も作らない。
  const trigger = page.locator(".write-page-head").getByRole("link", { name: /新しい記事/ });
  await expect(trigger).toHaveAttribute("href", "/write/write-e2e-fixture/new?experience=tea-walk");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(api.createIds).toHaveLength(0);
});

test("empty list and the choice of who writes keep their distinct safe states (#927)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop list states");
  const api = await mockWriterApi(page);
  await page.goto("/write/write-e2e-fixture/list-empty");
  await expect(page.getByRole("heading", { name: "最初の記事を書きましょう" })).toBeVisible();
  await expect(page.locator(".write-empty")).toContainText("下書きを作る");
  await expect(page.locator(".write-empty")).toContainText("すぐ書けます");
  // 名義が複数のときだけ、どの名義で書くかを1回選ぶ（作成後は変えられない）。選ぶまで何も作らない。
  await page.goto("/write/write-e2e-fixture/list-multi");
  const trigger = page.locator(".write-page-head").getByRole("button", { name: /新しい記事/ });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "新しい記事" });
  await expect(dialog).toContainText("作成後に名義は変更できません");
  await expect(dialog.getByRole("link", { name: "Synthetic Owner" })).toHaveAttribute("href", "/write/write-e2e-fixture/new?experience=tea-walk&as=provider-e2e");
  await expect(dialog.getByRole("link", { name: "Second Owner" })).toHaveAttribute("href", "/write/write-e2e-fixture/new?experience=tea-walk&as=provider-two");
  expect(await dialog.evaluate((element: HTMLDialogElement) => element.matches(":modal"))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  // 記事ライターだけの人は、名義が1つ：そのまま書く画面へ
  await page.goto("/write/write-e2e-fixture/list-writer");
  await expect(page.locator(".write-page-head").getByRole("link", { name: /新しい記事/ })).toHaveAttribute("href", "/write/write-e2e-fixture/new?experience=tea-walk");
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
  // 書いた言語の小さな印（日本語・English、#927）
  await expect(card(/A slow Kamakura morning/)).toContainText("English");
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

test("a writer with no host can open an article, and there is no host header while writing (#845, #925)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop writer-only");
  await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit-writer/${ID}`);
  await expect(page.locator("#write-settings")).toBeVisible();
  await expect(page.locator("[data-host-header]")).toHaveCount(0);
  await expect(page.locator(".write-editor-header").getByRole("link", { name: "記事", exact: true })).toBeVisible();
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

test("a blank writing screen creates its draft only on the first input, once, and keeps the URL of the created article (#927)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop flow");
  const api = await mockWriterApi(page);
  // 画面を開くたびに別の ID。ここでは、1つ目の ID を固定して、作った記事を編集の画面で読めるようにする。
  await page.addInitScript((id) => { crypto.randomUUID = () => id as ReturnType<typeof crypto.randomUUID>; }, ID);
  await page.goto("/write/write-e2e-fixture");
  await page.getByRole("link", { name: "NIHOでログインして記事を書く" }).click();
  await expect(page).toHaveURL(/\/write\/write-e2e-fixture\/new$/);
  const language = page.getByRole("group", { name: "記事を書く言語" });
  const title = page.getByLabel("タイトル", { exact: true });
  // 題も本文も空。言語は日本語（直前に書いた言語が無いホスト）。言語の先の画面も、題の先の画面も無い。
  await expect(title).toHaveValue("");
  await expect(language.getByRole("button", { name: "日本語" })).toHaveAttribute("aria-pressed", "true");
  await expect(language.getByRole("button", { name: "English" })).toHaveAttribute("aria-pressed", "false");
  await expect(title).toHaveAttribute("placeholder", "読んでほしい話を、ひとつ");
  await expect(page.getByRole("button", { name: "プレビュー" })).toBeDisabled();
  await expect(page.getByLabel("カテゴリ")).toContainText("暮らし / Local life");

  // 言語だけを替えても、何も作らない。題・本文はそのまま、例文と題の案内がその言語になる。設定の選択肢は日英併記。
  await language.getByRole("button", { name: "English" }).click();
  await expect(language.getByRole("button", { name: "English" })).toHaveAttribute("aria-pressed", "true");
  await expect(title).toHaveAttribute("placeholder", "A story worth sharing");
  await expect(page.getByLabel("カテゴリ")).toContainText("暮らし / Local life");
  await page.waitForTimeout(1300);
  expect(api.createIds).toHaveLength(0);

  // 最初に書いたとき、作る。1回目は通信の失敗：入力は残り、押し直しても同じ記事（同じ ID）の作成になる。
  await title.fill("A new local story");
  await expect(page.getByRole("alert").filter({ hasText: "通信できず保存できませんでした" })).toBeVisible();
  expect(api.createIds).toHaveLength(1);
  await expect(title).toHaveValue("A new local story");
  await page.getByRole("button", { name: "今すぐ再試行" }).click();
  await expect(page).toHaveURL(new RegExp(`/write/write-e2e-fixture/edit/${ID}\\?experience=tea-walk$`));
  expect(api.createIds).toHaveLength(2);
  expect(api.createIds[0]).toBe(api.createIds[1]);
  // 作ったのは1つ。題・言語・関連する体験は、書いたとおり。
  expect(api.createBodies[1]).toMatchObject({ id: ID, subject: { kind: "PROVIDER", providerId: "provider-e2e" }, title: "A new local story", content: { markdown: "", language: "en" } });
  expect(api.events.filter((event) => event === "create")).toHaveLength(1);
  await expect(page.getByText(/保存済み/)).toBeVisible();
  await expect(page.getByRole("button", { name: "プレビュー" })).toBeEnabled();

  // 続きの入力は、更新（作成のやり直しではない）。記事の URL の保存は、最初の入力を待たず1回ずつ。
  await page.locator(".write-prosemirror").click();
  await page.keyboard.type("First sentence.");
  await expect(page.getByText(/保存済み/)).toBeVisible();
  expect(api.createIds).toHaveLength(2);
  expect(api.guide.content.markdown).toMatch(/First sentence/);
  expect(api.events.some((event) => event.startsWith("save:"))).toBe(true);
});

test("opening, re-opening, going back and reloading the blank screen leave no draft; writing the body first creates one, and back goes to the list (#927)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop flow");
  const api = await mockWriterApi(page);
  const list = "/write/write-e2e-fixture/list";
  await page.goto(list);
  const trigger = page.locator(".write-page-head").getByRole("link", { name: /新しい記事/ });
  // 連打・戻る・再読込・言語だけの切替では、何も作らない（開いただけでは作らない）
  for (let index = 0; index < 3; index += 1) {
    await trigger.click();
    await expect(page.getByLabel("タイトル", { exact: true })).toHaveValue("");
    await page.goBack();
    await expect(trigger).toBeVisible();
  }
  await trigger.click();
  await page.getByRole("group", { name: "記事を書く言語" }).getByRole("button", { name: "English" }).click();
  await page.reload();
  await expect(page.getByRole("group", { name: "記事を書く言語" }).getByRole("button", { name: "日本語" })).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(1300);
  expect(api.createIds).toHaveLength(0);

  // 本文だけを書いたとき（題は空）も、最初の入力で1回だけ作る。1回目は通信の失敗。
  await page.locator(".write-prosemirror").click();
  await page.keyboard.type("Body first");
  await expect(page.getByRole("alert").filter({ hasText: "通信できず保存できませんでした" })).toBeVisible();
  await page.getByRole("button", { name: "今すぐ再試行" }).click();
  await expect(page).toHaveURL(/\/write\/write-e2e-fixture\/edit\/[0-9a-f-]{36}\?experience=tea-walk$/);
  expect(api.createIds).toHaveLength(2);
  expect(api.createIds[0]).toBe(api.createIds[1]);
  expect(api.createBodies[1]).toMatchObject({ title: "", content: { language: "ja" } });
  expect(String((api.createBodies[1] as { content: { markdown: string } }).content.markdown)).toContain("Body first");
  expect(api.events.filter((event) => event === "create")).toHaveLength(1);
  // 戻るは、一覧へ（空の新しい記事の画面へは戻らない）
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${list}$`));
  await expect(trigger).toBeVisible();
});

test("publishing a new article: its URL follows its title; a URL the writer fixed is kept; a taken URL gets a short word; a Japanese title keeps the plain date-and-random URL (#927)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop flow");
  const api = await mockWriterApi(page, false, false, { takenSlugs: ["a-slow-kamakura-morning"] });
  await page.addInitScript((id) => { crypto.randomUUID = () => id as ReturnType<typeof crypto.randomUUID>; }, ID);
  const fillRequirements = async (heading: string) => {
    await page.getByLabel("カテゴリ").selectOption("local-life");
    await page.getByText("著者", { exact: true }).click();
    await page.getByLabel("名前").fill("Sample Writer");
    await page.getByLabel("肩書き").fill("Local host");
    await page.getByLabel("紹介", { exact: true }).fill("Writes about Kamakura.");
    await page.locator(".write-prosemirror").click();
    await page.getByRole("button", { name: "入れるものを選ぶ" }).click();
    await page.getByRole("button", { name: "見出し", exact: true }).click();
    await page.keyboard.type(heading);
    await page.keyboard.press("Enter");
    await page.keyboard.type(heading === "Start with the market" ? "Walk slowly and greet the neighbors." : "ゆっくり歩いて、あいさつをします。");
  };
  await page.goto("/write/write-e2e-fixture/new-en");
  // 画面が動く（ハイドレーションが済む）のを、言語の切替で確かめてから書く：済む前に書いた字は、消える
  const language = page.getByRole("group", { name: "記事を書く言語" });
  await language.getByRole("button", { name: "日本語" }).click();
  await expect(language.getByRole("button", { name: "日本語" })).toHaveAttribute("aria-pressed", "true");
  await language.getByRole("button", { name: "English" }).click();
  await expect(language.getByRole("button", { name: "English" })).toHaveAttribute("aria-pressed", "true");
  const title = page.getByLabel("タイトル", { exact: true });
  await title.fill("A slow Kamakura morning");
  await expect(page.getByRole("alert").filter({ hasText: "通信できず保存できませんでした" })).toBeVisible();
  await page.getByRole("button", { name: "今すぐ再試行" }).click();
  await expect(page).toHaveURL(new RegExp(`/write/write-e2e-fixture/edit/${ID}\\?experience=tea-walk$`));
  // 作ったときの仮の URL は、日付と乱数だけ（draft- は付けない）
  expect(api.createBodies[1]).toMatchObject({ slug: expect.stringMatching(/^\d{8}-000000000000$/) });
  await expect(page.getByLabel("記事の URL")).toHaveValue(/^\d{8}-000000000000$/);
  await fillRequirements("Start with the market");
  await expect(page.getByText(/保存済み/)).toBeVisible();

  // 公開を押すと、仮の URL が題から付け直される。使われていた URL には、短い語が付く。
  await page.getByRole("button", { name: "公開する" }).click();
  const dialog = page.getByRole("dialog", { name: "この記事を公開しますか" });
  await expect(dialog.locator(".write-publish-url b")).toHaveText("/guides/a-slow-kamakura-morning-00000");
  expect(api.events).toContain("slug-taken:a-slow-kamakura-morning");
  expect(api.guide.slug).toBe("a-slow-kamakura-morning-00000");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await dialog.getByRole("button", { name: "公開する" }).click();
  await expect(page.locator(".write-editor-header .write-publication-status")).toHaveText("公開中");
  expect(api.guide.slug).toBe("a-slow-kamakura-morning-00000");
});

test("a URL the writer fixed is never changed at publication; a Japanese title keeps the plain date-and-random URL (#927)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop flow");
  const api = await mockWriterApi(page);
  await page.addInitScript((id) => { crypto.randomUUID = () => id as ReturnType<typeof crypto.randomUUID>; }, ID);
  await page.goto("/write/write-e2e-fixture/new");
  const language = page.getByRole("group", { name: "記事を書く言語" });
  await language.getByRole("button", { name: "English" }).click();
  await expect(language.getByRole("button", { name: "English" })).toHaveAttribute("aria-pressed", "true");
  await language.getByRole("button", { name: "日本語" }).click();
  await expect(language.getByRole("button", { name: "日本語" })).toHaveAttribute("aria-pressed", "true");
  const title = page.getByLabel("タイトル", { exact: true });
  await title.fill("雨の日の鎌倉");
  await expect(page.getByRole("alert").filter({ hasText: "通信できず保存できませんでした" })).toBeVisible();
  await page.getByRole("button", { name: "今すぐ再試行" }).click();
  await expect(page).toHaveURL(new RegExp(`/write/write-e2e-fixture/edit/${ID}\\?experience=tea-walk$`));
  const articleUrl = page.getByLabel("記事の URL");
  const generated = await articleUrl.inputValue();
  await page.getByLabel("カテゴリ").selectOption("local-life");
  await page.getByText("著者", { exact: true }).click();
  await page.getByLabel("名前").fill("書き手");
  await page.getByLabel("肩書き").fill("ホスト");
  await page.getByLabel("紹介", { exact: true }).fill("鎌倉のことを書きます。");
  await page.locator(".write-prosemirror").click();
  await page.getByRole("button", { name: "入れるものを選ぶ" }).click();
  await page.getByRole("button", { name: "見出し", exact: true }).click();
  await page.keyboard.type("屋根の下で");
  await page.keyboard.press("Enter");
  await page.keyboard.type("雨の日は、手を動かす体験がいいです。");
  await expect(page.getByText(/保存済み/)).toBeVisible();

  // 日本語の題：題から作れない。`draft-` の無い 日付-乱数のまま（付け直さない）。
  await page.getByRole("button", { name: "公開する" }).click();
  const dialog = page.getByRole("dialog", { name: "この記事を公開しますか" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(".write-publish-url b")).toHaveText(`/ja/guides/${generated}`);
  expect(api.guide.slug).toBe(generated);
  expect(generated).not.toContain("draft");
  expect(api.events.filter((event) => event.startsWith("slug-taken"))).toHaveLength(0);

  // 書き手が「記事URL」を自分で直したら、言語・題・本文・紹介文を英語に替えても、公開で URL は変えない
  await dialog.getByRole("button", { name: "やめる" }).click();
  await articleUrl.fill("rainy-kamakura-days");
  await language.getByRole("button", { name: "English" }).click();
  await expect(language.getByRole("button", { name: "English" })).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("短い紹介（任意）").fill("A rainy day in Kamakura.");
  await title.fill("A rainy day in Kamakura");
  const body = page.locator(".write-prosemirror");
  await body.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("Backspace");
  await page.getByRole("button", { name: "入れるものを選ぶ" }).click();
  await page.getByRole("button", { name: "見出し", exact: true }).click();
  await page.keyboard.type("Rainy days in Kamakura");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Walking in the rain is a quiet way to explore town.");
  await expect(page.getByText(/保存済み/)).toBeVisible();
  await page.getByRole("button", { name: "公開する" }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(".write-publish-url b")).toHaveText("/guides/rainy-kamakura-days");
  expect(api.guide.slug).toBe("rainy-kamakura-days");
});

test("a published article keeps its language: no switch, only the language name (#927)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop flow");
  await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit/${ID}`);
  const language = page.getByRole("group", { name: "記事を書く言語" });
  // 下書きのあいだは切り替えられる
  await expect(language.getByRole("button", { name: "English" })).toHaveAttribute("aria-pressed", "true");
  await language.getByRole("button", { name: "日本語" }).click();
  await expect(page.getByLabel("カテゴリ")).toContainText("暮らし");
  await language.getByRole("button", { name: "English" }).click();
  await expect(page.getByText(/保存済み/)).toBeVisible();
  await page.goto("/write/write-e2e-fixture/edit-published/" + ID);
  await expect(page.getByRole("group", { name: "記事を書く言語" })).toHaveCount(0);
  await expect(page.locator(".write-language-fixed")).toHaveText("記事の言語：English");
});

test("login entry → latest save → private preview → publish → public guide → stop", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop flow");
  const api = await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit/${ID}`);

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
  // 書き手が決めた URL は公開前に付け直さない（#927）
  const publishDialog = page.getByRole("dialog", { name: "この記事を公開しますか" });
  await expect(publishDialog.locator(".write-publish-url b")).toHaveText("/guides/slow-kamakura-morning");
  // 公開を押したとき：そろっていれば、一覧に出る見え方と見せる範囲を見せて公開する（#925）
  await expect(publishDialog.getByRole("article", { name: "一覧に出る見え方" })).toContainText("A slow Kamakura morning");
  await expect(publishDialog.getByRole("radio", { name: /だれでも/ })).toBeChecked();
  await publishDialog.getByRole("button", { name: "公開する" }).click();
  await expect(page.locator(".write-editor-header .write-publication-status")).toHaveText("公開中");
  await expect(page.locator("#write-settings")).toBeVisible();
  // 最初の公開のあとは、記事の URL の欄を出さない（変えられない）
  await expect(page.getByLabel("記事の URL")).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "記事を公開しました。" })).toBeVisible();
  // 変更が無いあいだ、主ボタンは「公開ページを見る」（公開ページを新しいタブで開く）
  const viewLink = page.locator(".write-header-actions").getByRole("link", { name: "公開ページを見る" });
  await expect(viewLink).toHaveAttribute("href", `/guides/${api.guide.slug}`);
  const publicPagePromise = page.context().waitForEvent("page");
  await viewLink.click();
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
  await expect(page.getByRole("button", { name: "もう一度公開する" })).toBeVisible();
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
  // 題は1か所：上の行には繰り返さない（#925）
  await expect(page.locator(".write-editor-header")).not.toContainText("A title kept through relogin");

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
  await page.getByLabel("記事の URL").fill("my-local-slug");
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
  // 公開済みになったので、記事の URL の欄は出ない（最初の公開の前だけ、#925）
  await expect(page.getByLabel("記事の URL")).toHaveCount(0);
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

test("カバー写真：大きな写真に「入れ替える・はずす」。説明は任意。許諾・クレジット・権利の取り消しは出さない。無いときは「写真を選ぶ」から（#925）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop cover");
  const api = await mockWriterApi(page, true);
  await page.goto(`/write/write-e2e-fixture/edit-photo/${ID}`);
  const side = page.locator(".write-side");
  const photo = side.locator(".write-cover-photo");
  await expect(photo.locator("img")).toBeVisible();
  // 右の列の上に、大きな写真（列の幅いっぱい）
  expect((await photo.locator("img").boundingBox())!.width).toBeGreaterThan(250);
  await expect(photo.getByRole("button", { name: "入れ替える" })).toBeVisible();
  await expect(photo.getByRole("button", { name: "はずす" })).toBeVisible();
  // 許諾・クレジット・権利の取り消しは、画面のどこにも出さない
  await expect(page.getByText(/掲載権利を取り消す|公開クレジット|掲載許諾|クレジット/)).toHaveCount(0);
  // 説明は任意。空のままでも公開の条件に入らない
  const alt = side.getByLabel("写真の説明（任意）");
  await expect(alt).toHaveValue("A table at NIHO");
  await alt.fill("");
  await expect(side.getByText("空なら、題を使います。")).toBeVisible();
  await page.getByRole("button", { name: "公開する" }).click();
  await expect(page.getByRole("dialog", { name: "この記事を公開しますか" })).toBeVisible();
  await page.keyboard.press("Escape");

  // はずす → 「写真を選ぶ」
  await photo.getByRole("button", { name: "はずす" }).click();
  const empty = side.getByRole("button", { name: /写真を選ぶ/ });
  await expect(empty).toBeVisible();
  await expect(empty).toContainText("ここに置いても入ります");
  await expect.poll(() => api.guide.cover).toBeUndefined();

  // 写真選び：上げた写真を小さな画像で並べる。押すと、その写真がカバーになる
  await empty.click();
  const picker = page.getByRole("dialog", { name: "カバー写真を選ぶ" });
  await expect(picker.locator("img")).toHaveCount(1);
  expect((await picker.getByRole("button", { name: "写真 1" }).boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
  await expect(picker.getByText(/クレジット|許諾/)).toHaveCount(0);
  await picker.getByRole("button", { name: "写真 1" }).click();
  await expect(picker).toBeHidden();
  await expect(photo.locator("img")).toBeVisible();
  await expect.poll(() => api.guide.cover?.assetId).toBe(COVER_ID);
  await expect(page.getByRole("button", { name: "入れ替える" })).toBeFocused();

  // 入れ替える：新しい写真を上げると、そのままカバーになる
  await photo.getByRole("button", { name: "入れ替える" }).click();
  await picker.getByLabel("新しい写真を入れる").setInputFiles({ name: "sample.jpg", mimeType: "image/jpeg", buffer: Buffer.from("synthetic image") });
  await expect(picker).toBeHidden();
  await expect.poll(() => api.guide.cover?.assetId).toBe(api.uploads[0]!.id);
  expect(api.events).toContain("upload:image/jpeg");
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
  await page.locator(".write-status-group").click({ position: { x: 4, y: 4 } });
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

test("公開中で変更が無ければ主ボタンは「公開ページを見る」（枠線）。公開前チェックは常には出さず、足りなくなって公開を押したときに言う（#925）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor");
  await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit-published/${ID}`);
  const actions = page.locator(".write-header-actions");
  const view = actions.getByRole("link", { name: "公開ページを見る" });
  await expect(view).toBeVisible();
  // 葉色の主ボタンではない（急ぐ操作ではない）
  expect(await view.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe("rgb(178, 214, 124)");
  await expect(page.getByRole("region", { name: "公開前チェック" })).toHaveCount(0);
  await expect(page.locator(".write-check-panel")).toHaveCount(0);

  // 「…」の見せる範囲：公開の確認が、見せる範囲を選べる形で開く。変更が無くても、範囲を替えて公開できる
  await page.getByLabel("記事のその他の操作", { exact: true }).click();
  await page.getByRole("button", { name: /見せる範囲/ }).click();
  const confirm = page.getByRole("dialog", { name: "変更を公開しますか" });
  await expect(confirm.getByRole("radio", { name: /URL を知っている人だけ/ })).toBeVisible();
  // 公開後の「変更を公開」では、公開の URL の行は出さない（変えられない）
  await expect(confirm).not.toContainText("公開の URL");
  await confirm.getByRole("button", { name: "やめる" }).click();
  await expect(confirm).toBeHidden();

  // 足りなくなったら、主ボタンが「変更を公開」（葉色）に戻り、押すと、足りないものだけを言う
  await page.getByLabel("タイトル", { exact: true }).fill("");
  const publish = actions.getByRole("button", { name: "変更を公開" });
  await expect.poll(() => publish.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(178, 214, 124)");
  await publish.click();
  const missing = page.getByRole("dialog", { name: "あと1つで公開できます" });
  await expect(missing).toContainText("英語の記事タイトル");
  await expect(missing.getByRole("button", { name: "公開する" })).toHaveCount(0);
  await missing.getByRole("button", { name: "題へ" }).click();
  await expect(missing).toBeHidden();
  await expect(page.getByLabel("タイトル", { exact: true })).toBeFocused();
});

test("公開の確認は、外側を押す・Esc・「やめる」のどれでも閉じて、押したボタンへ戻る。足りないとき、そろっているときのどちらも axe を通る（#925）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop dialog");
  await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit/${ID}`);
  const publish = page.locator(".write-header-actions").getByRole("button", { name: "公開する" });
  const dialog = page.getByRole("dialog", { name: "この記事を公開しますか" });
  await publish.click();
  await expect(dialog).toBeVisible();
  await auditSerious(page);
  // 最初の公開のときだけ、公開の URL を1行出す（公開したあとは変えられない）。「変える」で記事の URL の欄へ行く
  await expect(dialog).toContainText("公開の URL");
  await expect(dialog).toContainText("/guides/slow-kamakura-morning");
  await expect(dialog).toContainText("公開したあとは変えられません。");
  await dialog.getByRole("button", { name: "変える" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel("記事の URL")).toBeFocused();
  await publish.click();
  await expect(dialog).toBeVisible();
  // 外側（暗い所）を押す
  await page.mouse.click(8, 400);
  await expect(dialog).toBeHidden();
  await expect(publish).toBeFocused();
  // Esc
  await publish.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(publish).toBeFocused();
  // 「やめる」
  await publish.click();
  await dialog.getByRole("button", { name: "やめる" }).click();
  await expect(dialog).toBeHidden();
  await expect(publish).toBeFocused();

  // 足りないとき（カテゴリー）
  await page.getByLabel("カテゴリー").selectOption("");
  await publish.click();
  const missing = page.getByRole("dialog", { name: "あと1つで公開できます" });
  await expect(missing).toContainText("カテゴリー");
  await auditSerious(page);
  await page.mouse.click(8, 400);
  await expect(missing).toBeHidden();
  await expect(publish).toBeFocused();
});

test("本文の道具は、選んだ所にだけ出る：空の行の「＋」、選んだ文字の上。どれも名前で言い、44px 以上（#870、#925）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor");
  await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit/${ID}`);
  await expect(page.locator(".write-prosemirror[contenteditable='true']")).toBeVisible();
  // いつも出ている道具の帯は無い。本文にフォーカスが無いあいだは、何も出ない
  await expect(page.locator(".write-float")).toHaveCount(0);
  await expect(page.getByRole("toolbar", { name: "本文の書式" })).toHaveCount(0);
  const tall = async (button: ReturnType<Page["locator"]>) => expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);

  // 空の行：左の「＋」。押すと、入れるものが並ぶ
  // 本文の終わりへ（クリックの位置は、そのときの配置にたよるので、DOM の選びで決める）。Enter で空の段落になる
  await caretAtDocumentEnd(page);
  await page.keyboard.press("Enter");
  const plus = page.getByRole("button", { name: "入れるものを選ぶ" });
  await expect(plus).toBeVisible();
  await tall(plus);
  const plusBox = (await plus.boundingBox())!;
  const lineBox = (await page.locator(".write-prosemirror p").last().boundingBox())!;
  expect(plusBox.x + plusBox.width).toBeLessThanOrEqual(lineBox.x); // 行の左（本文の外）に出る
  await plus.click();
  const row = page.getByRole("group", { name: "入れるものの一覧" });
  for (const name of ["写真", "見出し", "小見出し", "箇条書き", "番号リスト", "表", "囲み"]) {
    await expect(row.getByRole("button", { name, exact: true })).toBeVisible();
    await tall(row.getByRole("button", { name, exact: true }));
  }
  // キーボードだけで：Esc で本文へ戻り、Ctrl/⌘ + / で道具へ行き、矢印で動く
  await page.keyboard.press("Escape");
  await expect(page.locator(".write-prosemirror")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+/");
  await expect(plus).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(row.getByRole("button", { name: "写真", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(row.getByRole("button", { name: "見出し", exact: true })).toBeFocused();

  // 文字を選ぶ：その上に、文字の道具だけ（「＋」は出ない）
  await page.keyboard.press("Escape");
  await page.locator(".write-prosemirror p").first().click({ clickCount: 3 });
  const bar = page.getByRole("toolbar", { name: "文字の書式" });
  await expect(bar).toBeVisible();
  await expect(plus).toHaveCount(0);
  for (const name of ["太字", "斜体", "リンク", "見出し", "小見出し", "箇条書き", "囲み", "確認の印"]) {
    await expect(bar.getByRole("button", { name, exact: true })).toBeVisible();
    await tall(bar.getByRole("button", { name, exact: true }));
  }
  await expect(bar).not.toContainText(/H2|H3|alt/);
  await expect(page.getByText(/英語alt|H2見出し|revision/)).toHaveCount(0);
  // 選んだ文字の上に出る（文字より上）
  expect((await bar.boundingBox())!.y + (await bar.boundingBox())!.height).toBeLessThanOrEqual((await page.locator(".write-prosemirror p").first().boundingBox())!.y + 1);
  // 本文の外を押すと消える
  await page.getByLabel("タイトル", { exact: true }).click();
  await expect(page.locator(".write-float")).toHaveCount(0);
});

test("本文の写真：「＋」から写真選びを開き、写真を押すと入る。写真を押すと小さな道具（入れ替える・説明・上へ・下へ・はずす）。許諾・クレジットは出ない（#925）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop photo");
  const api = await mockWriterApi(page, true);
  // 写真の画像は、小さな画像を返す（本文の写真が、画面に出る大きさを持つように）
  await page.route(/\/write\/api\/guides\/[^/]+\/media\/[0-9a-f-]{36}$/, (route) => route.request().method() === "GET"
    ? route.fulfill({ status: 200, contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64") })
    : route.fallback());
  await page.goto(`/write/write-e2e-fixture/edit-photo/${ID}`);
  await expect(page.locator(".write-prosemirror[contenteditable='true']")).toBeVisible();
  await caretInParagraphEnd(page, page.locator(`${BODY} > p`).last());
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "入れるものを選ぶ" }).click();
  await page.getByRole("group", { name: "入れるものの一覧" }).getByRole("button", { name: "写真", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "本文に写真を入れる" });
  await expect(picker).toBeVisible();
  await expect(picker.getByText(/公開クレジット|掲載許諾|権利/)).toHaveCount(0);
  // 新しい写真は、上げると、そのまま入る
  await picker.getByLabel("新しい写真を入れる").setInputFiles({ name: "sample.jpg", mimeType: "image/jpeg", buffer: Buffer.from("synthetic image") });
  await expect(picker).toBeHidden();
  await expect.poll(() => api.events.includes("upload-photo")).toBe(true);
  const figures = page.locator(`${BODY} figure`);
  await expect.poll(() => figures.count()).toBeGreaterThanOrEqual(1);
  await expect.poll(() => api.guide.content.markdown).toContain(`niho-guide-asset:${api.uploads[0]!.id}`);

  // 写真を押す：小さな道具
  await figures.last().click();
  const tools = page.getByRole("toolbar", { name: "写真の操作" });
  await expect(tools).toBeVisible();
  for (const name of ["入れ替える", "説明", "上へ", "下へ", "はずす"]) {
    await expect(tools.getByRole("button", { name, exact: true })).toBeVisible();
    expect((await tools.getByRole("button", { name, exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
  }
  // 説明（任意）：書くと、写真の下に出る。空なら記事の題を使う
  await tools.getByRole("button", { name: "説明", exact: true }).click();
  await page.getByLabel("写真の説明（英語・任意）").fill("The market at dawn");
  await page.keyboard.press("Enter");
  await expect.poll(() => api.guide.content.markdown).toContain("![The market at dawn](niho-guide-asset:");
  // 入れ替える：別の写真に
  await figures.last().click();
  await page.getByRole("toolbar", { name: "写真の操作" }).getByRole("button", { name: "入れ替える" }).click();
  const replace = page.getByRole("dialog", { name: "写真を入れ替える" });
  await replace.getByRole("button", { name: "写真 1" }).click();
  await expect(replace).toBeHidden();
  await expect.poll(() => api.guide.content.markdown).toContain(`niho-guide-asset:${COVER_ID}`);
  // はずす：本文から外す（写真そのものは残る）
  await figures.last().click();
  const before = await figures.count();
  await page.getByRole("toolbar", { name: "写真の操作" }).getByRole("button", { name: "はずす" }).click();
  await expect(figures).toHaveCount(before - 1);
});

test("operations stop remains explicit and cannot publish", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop operations stop");
  await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit-ops/${ID}`);
  await expect(page.getByRole("alert").filter({ hasText: "運営により公開が停止されています" })).toContainText("Synthetic policy review");
  await expect(page.getByRole("button", { name: "公開する" })).toBeDisabled();
});

test("secondary setting failures keep the authorized article body mounted, and the host header is not shown while writing (#925)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop auxiliary failure");
  const api = await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit-aux/${ID}`);
  await expect(page.getByText("一部の設定を読み込めませんでした。本文の編集は続けられます。")).toBeVisible();
  await expect(page.locator(".write-prosemirror")).toBeVisible();
  await page.waitForTimeout(1200);
  expect(api.events.filter((event) => event.startsWith("save:"))).toEqual([]);

  // 別のホストの記事も開ける。書くあいだは、ホストの画面の共通ヘッダーを出さない（#925）
  await page.goto(`/write/write-e2e-fixture/edit-multi-provider/${ID}`);
  await expect(page.locator(".write-prosemirror")).toBeVisible();
  await expect(page.locator("[data-host-header]")).toHaveCount(0);
});

test("公開を押して足りないものは、押すとその欄へ行き、書いた題は残る（#925）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop checklist focus");
  await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit/${ID}`);
  await page.getByLabel("名前").fill("");
  await page.getByLabel("タイトル", { exact: true }).fill("A title that must remain here");
  await expect(page.getByLabel("タイトル", { exact: true })).toHaveValue("A title that must remain here");
  await page.getByRole("button", { name: "公開する" }).click();
  const missing = page.getByRole("dialog", { name: "あと1つで公開できます" });
  const requirement = missing.getByRole("listitem").filter({ hasText: "公開する著者名" });
  await requirement.getByRole("button", { name: "入れる" }).click();
  await expect(page.getByLabel("名前")).toBeVisible();
  await expect(page.getByLabel("名前")).toBeFocused();
  await expect(page.getByLabel("タイトル", { exact: true })).toHaveValue("A title that must remain here");
});

test("未保存のまま「‹ 記事」で戻ろうとすると確認が出て、やめると入力が残る。「移動する」なら戻る（#845、#925）", async ({ page }, testInfo) => {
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
  // 書くあいだ、ほかへ出る入口は「‹ 記事」だけ（ホストの画面の共通ヘッダーは出さない）
  await expect(page.locator("[data-host-header]")).toHaveCount(0);
  const back = page.locator(".write-editor-header").getByRole("link", { name: "記事", exact: true });
  await back.click();
  expect(asked).toEqual(["未保存の入力があります。この画面から移動しますか？"]);
  await expect(page).toHaveURL(new RegExp(`${editUrl}$`));
  await expect(page.getByLabel("タイトル", { exact: true })).toHaveValue("An unsaved title");

  // 確認で「移動する」を選ぶと、本当に移動する
  page.removeAllListeners("dialog");
  page.once("dialog", (dialog) => { asked.push(dialog.message()); void dialog.accept(); });
  await page.route(/\/write(\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<title>List</title><h1>List</h1>" }));
  await back.click();
  await expect(page).toHaveURL(/\/write$/);
  expect(asked).toHaveLength(2);
});

test("保存済みなら、「‹ 記事」で戻るときに確認は出ない（#845、#925）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop header");
  await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit/${ID}`);
  await expect(page.locator("#write-settings")).toBeVisible();
  const asked: string[] = [];
  page.on("dialog", (dialog) => { asked.push(dialog.message()); void dialog.dismiss(); });
  await page.route(/\/write(\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<title>List</title><h1>List</h1>" }));
  await page.locator(".write-editor-header").getByRole("link", { name: "記事", exact: true }).click();
  await expect(page).toHaveURL(/\/write$/);
  expect(asked).toEqual([]);
});

test("360px and 320px: the list never scrolls sideways, the filters scroll inside themselves, and メニュー leads back to the host screens", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "write-desktop", "mobile layout");
  await mockWriterApi(page);
  await page.goto("/write/write-e2e-fixture/list-states");
  await expect(page.locator("[data-host-header]")).toBeHidden();
  // `/write` does not see the host the console keeps chosen (#964): the way back names the host its header shows.
  await expect(page.getByRole("link", { name: "メニュー", exact: true })).toHaveAttribute("href", "/host/menu?providerId=provider-e2e");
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

test("360px and 320px: the top line, the bottom line and the settings sheet stay inside the viewport; no tabs, no host header (#925)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "write-desktop", "mobile layout");
  await mockWriterApi(page);
  const width = page.viewportSize()!.width;
  const inside = async (control: ReturnType<Page["locator"]>, label: string) => {
    const box = await control.boundingBox();
    expect(box, label).not.toBeNull();
    expect(box!.x, label).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, label).toBeLessThanOrEqual(width);
    expect(box!.height, label).toBeGreaterThanOrEqual(44);
  };
  await page.goto(`/write/write-e2e-fixture/edit/${ID}`);
  await expect(page.locator(".write-prosemirror")).toBeVisible();
  // タブも、ホストの共通ヘッダーも、「‹ メニュー」の行も無い。上は「‹・状態・設定・…」、下は「プレビュー・主ボタン」
  await expect(page.locator(".write-mobile-tabs")).toHaveCount(0);
  await expect(page.locator("[data-host-header]")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "メニュー", exact: true })).toHaveCount(0);
  const top = page.locator(".write-editor-header");
  const bottom = page.getByRole("navigation", { name: "記事の操作" });
  await inside(top.getByRole("link", { name: "記事", exact: true }), "back");
  await inside(top.getByRole("button", { name: "記事の設定" }), "settings");
  await inside(top.getByLabel("記事のその他の操作", { exact: true }), "more");
  // 下の1行：道具（＋・写真・太字・箇条書き・戻す）と、主ボタン（見えている文字は「公開」。名前は「公開する」）
  for (const name of ["入れるものを選ぶ", "写真", "太字", "箇条書き", "戻す"]) await inside(bottom.getByRole("button", { name, exact: true }), `bottom ${name}`);
  await inside(bottom.getByRole("button", { name: "公開する" }), "bottom publish");
  await expect(top.getByRole("button", { name: "公開する" })).toBeHidden();
  // 公開の確認の URL の行：長い URL でも横にはみ出さず、「変える」で設定の1枚が開いて記事の URL の欄へ行く
  await top.getByRole("button", { name: "記事の設定" }).click();
  const slug = page.getByLabel("記事の URL");
  await slug.fill(`${"a-very-long-slug-".repeat(7)}end`);
  await expect(slug).toBeFocused(); // Typing rerenders the editor; the open sheet must not steal focus back to its heading.
  await page.keyboard.press("Escape");
  await bottom.getByRole("button", { name: "公開する" }).click();
  const ready = page.getByRole("dialog", { name: "この記事を公開しますか" });
  await expect(ready).toContainText("a-very-long-slug-");
  const urlBox = await ready.locator(".write-publish-url b").boundingBox();
  expect(urlBox).not.toBeNull();
  expect(urlBox!.x).toBeGreaterThanOrEqual(0);
  expect(urlBox!.x + urlBox!.width).toBeLessThanOrEqual(width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await ready.getByRole("button", { name: "変える" }).click();
  await expect(page.getByRole("dialog", { name: "記事の設定" })).toBeVisible();
  await expect(page.getByLabel("記事の URL")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "記事の設定" })).toBeHidden();
  // 下の1行は、長い本文を巻いても画面の下端に付いている
  await page.locator(".write-prosemirror").evaluate((element) => { element.style.minHeight = "1500px"; });
  await page.evaluate(() => window.scrollTo(0, 900));
  await expect.poll(async () => { const box = await bottom.boundingBox(); return box ? Math.round(box.y + box.height) : -1; }).toBe(page.viewportSize()!.height);

  // 公開中の記事：上の「…」に URL のコピー・見せる範囲・停止・プレビュー、下は「公開ページを見る」
  await page.goto(`/write/write-e2e-fixture/edit-published/${ID}`);
  await inside(page.getByRole("navigation", { name: "記事の操作" }).getByRole("link", { name: "公開ページを見る" }), "bottom view");
  await page.getByLabel("記事のその他の操作", { exact: true }).click();
  for (const name of ["プレビュー", "公開ページの URL をコピー", /見せる範囲/, "公開を停止"]) await inside(page.locator(".write-more-menu").getByRole("button", { name }), String(name));
  await page.keyboard.press("Escape");

  // 長い題でも、題の欄は横にはみ出さない
  await page.goto(`/write/write-e2e-fixture/edit/${ID}`);
  const title = page.getByLabel("タイトル", { exact: true });
  await title.fill("A long title about experiencing the slower side of Kamakura and finding beautiful places around the neighborhood");
  const titleMetrics = await title.evaluate((element) => ({ height: element.clientHeight, content: element.scrollHeight, width: element.clientWidth, contentWidth: element.scrollWidth }));
  expect(titleMetrics.height).toBeGreaterThan(100);
  expect(titleMetrics.content).toBeLessThanOrEqual(titleMetrics.height + 1);
  expect(titleMetrics.contentWidth).toBeLessThanOrEqual(titleMetrics.width + 1);

  // 設定は下から出る1枚：順番は PC の右の列と同じ。Esc で閉じて、押したボタンへ戻る
  const settingsButton = top.getByRole("button", { name: "記事の設定" });
  await settingsButton.click();
  const sheet = page.getByRole("dialog", { name: "記事の設定" });
  await expect(sheet).toBeVisible();
  const order = await sheet.locator(".write-side-section").evaluateAll((sections) => sections.map((section) => section.querySelector("h3, label")?.textContent?.trim()));
  expect(order).toEqual(["カバー写真", "カテゴリー", "短い紹介（任意）", "著者", "関連する体験", "記事の URL"]);
  await page.getByLabel("カテゴリー").selectOption("");
  await auditSerious(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(settingsButton).toBeFocused();

  // 公開を押すと、足りないものだけ。押すと設定の1枚が開いて、その欄へ行く
  await bottom.getByRole("button", { name: "公開する" }).click();
  await page.getByRole("dialog", { name: "あと1つで公開できます" }).getByRole("button", { name: "選ぶ" }).click();
  await expect(page.getByRole("dialog", { name: "記事の設定" })).toBeVisible();
  await expect(page.getByLabel("カテゴリー")).toBeFocused();
  const metrics = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth }));
  expect(metrics.scroll).toBeLessThanOrEqual(metrics.width);
  await auditSerious(page);
});

test("スマホの下の1行の道具：＋で入れるものと文字の道具、写真、太字、箇条書き、戻す。キーボードの上に持ち上がる（#925）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "write-desktop", "mobile layout");
  const api = await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit/${ID}`);
  await expect(page.locator(".write-prosemirror[contenteditable='true']")).toBeVisible();
  // 開発用の表示（Next の丸い印）が、下の1行の左端に重なって押せなくなるので、隠す
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  const bottom = page.getByRole("navigation", { name: "記事の操作" });
  // 本文の上には、道具の帯も、「＋」も、文字の上の道具も出ない（下の1行だけ）
  await caretAtDocumentEnd(page);
  await page.keyboard.type(" 追記");
  await page.locator(".write-prosemirror p").last().click({ clickCount: 3 });
  await expect(page.locator(".write-float")).toHaveCount(0);
  // 太字：選んだ文字に。押しても、選びは外れない
  await bottom.getByRole("button", { name: "太字", exact: true }).click();
  await expect.poll(() => api.guide.content.markdown).toContain("**");
  // 戻す
  await bottom.getByRole("button", { name: "戻す", exact: true }).click();
  await expect.poll(() => api.guide.content.markdown).not.toContain("**");
  // ＋：入れるもの（見出し・写真・表…）と、選んだ文字の道具（斜体・リンク・確認の印）
  await bottom.getByRole("button", { name: "入れるものを選ぶ" }).click();
  const sheet = page.getByRole("group", { name: "入れるものの一覧" });
  for (const name of ["写真", "見出し", "小見出し", "箇条書き", "番号リスト", "表", "囲み", "斜体", "リンク", "確認の印"]) {
    const button = sheet.getByRole("button", { name, exact: true });
    await expect(button).toBeVisible();
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  // 写真：写真選びが開く（許諾・クレジットは出ない）
  await bottom.getByRole("button", { name: "写真", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "本文に写真を入れる" });
  await expect(picker).toBeVisible();
  await expect(picker.getByText(/公開クレジット|掲載許諾|権利/)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  // 箇条書き
  await bottom.getByRole("button", { name: "箇条書き", exact: true }).click();
  await expect.poll(() => api.guide.content.markdown).toContain("- ");
  await auditSerious(page);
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
/** 段落の終わりへ。クリックの位置は、そのときの配置（文字の読み込みなど）で動くので、選びが本当にその段落に入るまで、やり直す。 */
const caretInParagraphEnd = async (page: Page, locator: ReturnType<Page["locator"]>) => {
  await expect(async () => {
    await locator.click();
    await page.keyboard.press("End");
    expect(await locator.evaluate((element) => element.contains(window.getSelection()?.focusNode ?? null))).toBe(true);
  }).toPass();
};
/** 段落の終わりの数文字を選ぶ（三回クリックは、次の段落の頭まで選んでしまうので使わない）。 */
const selectLastChars = async (page: Page, locator: ReturnType<Page["locator"]>, count = 3) => {
  await caretAtEnd(page, locator);
  for (let index = 0; index < count; index++) await page.keyboard.press("Shift+ArrowLeft");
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

/** 道具が、見えている範囲（上の行の下〜画面の下端。スマホは下の1行の上まで）にあるか。 */
const toolInView = async (page: Page, tools: ReturnType<Page["locator"]>) => {
  const box = (await tools.boundingBox())!;
  const header = (await page.locator(".write-editor-header").boundingBox())!;
  const barBox = await page.locator(".write-bottom-bar").boundingBox();
  const bottom = Math.min(page.viewportSize()!.height, barBox ? barBox.y : Infinity);
  expect(box.y, "道具の上").toBeGreaterThanOrEqual(header.y + header.height - 1);
  expect(box.y + box.height, "道具の下").toBeLessThanOrEqual(bottom + 1);
};

test("縦に長い表の中ほどのセルを選んでも、表の道具は、見えている範囲にあり、巻いても残る（desktop と 360、#925）", async ({ page }) => {
  await mockWriterApi(page);
  await openBody(page, "edit-table");
  // 画面より縦に長い表を、本文の終わりに足す（40行）
  await page.locator(BODY).evaluate((element) => {
    const editor = (element as unknown as { editor: { state: { doc: { content: { size: number } } }; commands: { insertContentAt(position: number, content: object): boolean } } }).editor;
    const cell = (type: string, text: string) => ({ type, content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
    const rows = Array.from({ length: 40 }, (_, row) => ({ type: "tableRow", content: ["場所", "時間", "一言"].map((name, column) => cell(row === 0 ? "tableHeader" : "tableCell", `${name}${row}-${column}`)) }));
    editor.commands.insertContentAt(editor.state.doc.content.size, { type: "table", content: rows });
  });
  const tall = page.locator(`${BODY} table`).last();
  expect((await tall.boundingBox())!.height).toBeGreaterThan(page.viewportSize()!.height);
  const middle = page.locator(`${BODY} table`).last().locator("tr").nth(20).locator("td").first();
  await middle.scrollIntoViewIfNeeded();
  await middle.click();
  const tools = page.getByRole("toolbar", { name: "表の操作" });
  await expect(tools).toBeVisible();
  await toolInView(page, tools);
  // 巻いても（表の上も下も画面の外になっても）、道具は見えている範囲に残る
  for (const distance of [350, -700, 900]) {
    await page.evaluate((by) => window.scrollBy(0, by), distance);
    await page.waitForTimeout(150);
    await toolInView(page, tools);
  }
  await tools.getByRole("button", { name: "下に行を足す" }).click();
  await expect(tools).toBeVisible();
  await toolInView(page, tools);
});

test("画面より縦に長い写真を選んでも、写真の道具は、見えている範囲にある（desktop と 360、#925）", async ({ page }) => {
  await mockWriterApi(page, true);
  await page.route(/\/write\/api\/guides\/[^/]+\/media\/[0-9a-f-]{36}$/, (route) => route.request().method() === "GET"
    ? route.fulfill({ status: 200, contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64") })
    : route.fallback());
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: size.width, height: 460 });
  await page.goto(`/write/write-e2e-fixture/edit-photo/${ID}`);
  await expect(page.locator(BODY)).toBeVisible();
  const figure = page.locator(`${BODY} figure`).first();
  await expect(figure).toBeVisible();
  await figure.scrollIntoViewIfNeeded();
  await figure.click();
  const tools = page.getByRole("toolbar", { name: "写真の操作" });
  await expect(tools).toBeVisible();
  await toolInView(page, tools);
  for (const distance of [120, 220, -300]) {
    await page.evaluate((by) => window.scrollBy(0, by), distance);
    await page.waitForTimeout(150);
    await toolInView(page, tools);
  }
});

test("囲みを入れる・はずす、確認の印を入れる・直す・はずす。確認の印が残っているあいだは、公開前の確認に出る（#923）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor lifecycle");
  const api = await mockWriterApi(page);
  await openBody(page, "edit-table-note");
  await caretAtDocumentEnd(page);
  await page.keyboard.press("Enter");
  await page.keyboard.type("囲みにする文");
  // 文字を選ぶと、その上に文字の道具が出る（囲みもそこから）
  await selectLastChars(page, page.locator(BODY).locator("> p").last());
  const bar = page.getByRole("toolbar", { name: "文字の書式" });
  await bar.getByRole("button", { name: "囲み", exact: true }).click();
  await expect.poll(() => saves(api).length).toBe(1);
  expect(api.guide.content.markdown).toContain(":::note\n囲みにする文\n:::");
  await selectLastChars(page, page.locator(`${BODY} [role="note"] p`).last());
  await bar.getByRole("button", { name: "囲み", exact: true }).click();
  await expect.poll(() => saves(api).length).toBe(2);
  expect(api.guide.content.markdown).not.toContain("囲みにする文\n:::");
  // 確認の印
  await bar.getByRole("button", { name: "確認の印" }).click();
  await page.getByLabel("あとで確かめること").fill("冬の営業時間");
  await page.getByRole("button", { name: "設定", exact: true }).click();
  await expect(page.locator(`${BODY} .write-confirm`)).toHaveText("要確認：冬の営業時間");
  await expect.poll(() => saves(api).length).toBe(3);
  expect(api.guide.content.markdown).toContain("[CONFIRM: 冬の営業時間]");
  // #925 では確認項目は常時表示せず、公開を押したときに出す。
  await page.getByRole("button", { name: "公開する" }).click();
  const publishDialog = page.getByRole("dialog");
  await expect(publishDialog.getByText("確認の印を、本文からはずす")).toBeVisible();
  await publishDialog.getByRole("button", { name: "閉じる" }).click();
  // 印を押すと、文字の道具が出て、そこから直す・はずすができる
  await page.locator(`${BODY} .write-confirm`).click();
  await bar.getByRole("button", { name: "確認の印" }).click();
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

test("Shift+Enter は段落を分け、戻す・やり直すで、書いた文字が戻る（#923、#925）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor lifecycle");
  const api = await mockWriterApi(page);
  await openBody(page, "edit-table-note");
  await caretAtDocumentEnd(page);
  await page.keyboard.type("一行め");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("二行め");
  await expect.poll(() => saves(api).length).toBe(1);
  expect(api.guide.content.markdown).toContain("一行め\n\n二行め");
  // 戻す・やり直すは、キーボードで（スマホは下の1行の「戻す」）
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(BODY)).not.toContainText("二行め");
  await page.keyboard.press("ControlOrMeta+Shift+z");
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

test("日本語の変換中は、道具を出さず・消さない。確定したあとで、いまの場所に合わせる（#925）", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "write-desktop", "desktop editor lifecycle");
  const api = await mockWriterApi(page);
  await page.goto(`/write/write-e2e-fixture/edit-blank-ja/${ID}`);
  await expect(page.locator(BODY)).toBeVisible();
  await page.locator(BODY).click();
  const plus = page.getByRole("button", { name: "入れるものを選ぶ" });
  await expect(plus).toBeVisible();
  const session = await page.context().newCDPSession(page);
  // 変換中（確定前）：文字が入っても、出ている「＋」は消えず、文字の道具も増えない。保存もしない
  await session.send("Input.imeSetComposition", { text: "かまくら", selectionStart: 4, selectionEnd: 4 });
  await page.waitForTimeout(1300);
  await expect(plus).toBeVisible();
  await expect(page.getByRole("toolbar", { name: "文字の書式" })).toHaveCount(0);
  expect(saves(api)).toEqual([]);
  // 確定すると、行に文字があるので、「＋」は消える。保存される
  await session.send("Input.insertText", { text: "鎌倉" });
  await expect(plus).toHaveCount(0);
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
  await page.getByRole("toolbar", { name: "写真の操作" }).getByRole("button", { name: "はずす" }).click();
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
