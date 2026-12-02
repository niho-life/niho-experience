import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { build } from "vite";
import { createMock, memberDraft } from "./fixtures/host-profile-mock";

// A browser-only synthetic harness exercises the real components without host credentials or a production API.
const ORIGIN = "https://host-settings.example.test";
let bundle: string;

test.beforeAll(async () => {
  const result = await build({
    configFile: false, envDir: false, logLevel: "error",
    root: fileURLToPath(new URL("..", import.meta.url)),
    resolve: { alias: {
      "@": fileURLToPath(new URL("../src", import.meta.url)),
      "next/image": fileURLToPath(new URL("./fixtures/host-settings-image.ts", import.meta.url)),
      "next/navigation": fileURLToPath(new URL("./fixtures/host-settings-navigation.ts", import.meta.url)),
    } },
    define: { "process.env.NODE_ENV": JSON.stringify("development") },
    build: {
      lib: { entry: fileURLToPath(new URL("./fixtures/host-settings-client.tsx", import.meta.url)), name: "HostSettingsTest", formats: ["iife"] },
      write: false, minify: false,
    },
  });
  const outputs = Array.isArray(result) ? result : "output" in result ? [result] : [];
  const chunk = outputs.flatMap((output) => output.output).find((output) => output.type === "chunk");
  if (!chunk) throw new Error("Synthetic host client was not built");
  bundle = chunk.code;
});

async function mountHarness(page: Page, { clock = false }: { clock?: boolean } = {}) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  if (clock) await page.clock.install();
  await page.route(`${ORIGIN}/`, (route) => route.fulfill({ contentType: "text/html", body: '<!doctype html><meta charset="utf-8"><div id="root"></div>' }));
  await page.goto(`${ORIGIN}/`);
  await page.evaluate(() => Object.defineProperty(globalThis, "process", { value: { env: { NODE_ENV: "development" } } }));
  await page.addScriptTag({ content: bundle });
  return errors;
}

/*
 * The access check of a host page left open (#954): only a clear answer acts, and the page and what is typed on it always stay.
 * The access route answers as set in `reply`; the page's clock is fake, so a minute passes at once.
 */
type AccessReply = "same" | "changed" | "abort" | 503 | 401;
async function mountGuard(page: Page) {
  const errors = await mountHarness(page, { clock: true });
  const access = { reply: "same" as AccessReply, calls: 0 };
  await page.route(`${ORIGIN}/host/api/team/access`, (route) => {
    access.calls += 1;
    const reply = access.reply;
    if (reply === "abort") return route.abort("failed");
    if (typeof reply === "number") return route.fulfill({ status: reply, json: { error: reply === 401 ? "unauthenticated" : "access_unavailable" } });
    return route.fulfill({ json: { contractVersion: 1, fingerprint: (reply === "changed" ? "b" : "a").repeat(64) } });
  });
  await page.evaluate(() => window.mountHostGuard("a".repeat(64)));
  const typed = page.getByLabel("合成の入力");
  await typed.fill("書きかけの合成の文");
  // Let an answer reach the page before the clock moves on (the request itself is real, only the timers are fake).
  const settle = async (calls: number) => { await expect.poll(() => access.calls).toBe(calls); await page.waitForTimeout(100); };
  const returnToTab = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const band = page.locator("[data-host-access-notice]");
  const pageAndInputStay = async () => {
    await expect(page.getByTestId("private")).toBeVisible();
    await expect(typed).toHaveValue("書きかけの合成の文");
  };
  return { errors, access, settle, returnToTab, band, pageAndInputStay };
}

test("a failed, 5xx or slow check never closes the page or what is typed; after a minute it says it is checking, and that goes when the check answers (#954)", async ({ page }) => {
  const { errors, access, settle, returnToTab, band, pageAndInputStay } = await mountGuard(page);
  access.reply = "abort";
  await returnToTab();
  await settle(1);
  access.reply = 503;
  await page.clock.runFor(5_000);
  await settle(2);
  await page.clock.runFor(15_000);
  await settle(3);
  // Twenty seconds of not knowing: nothing on screen changes.
  await expect(band).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await pageAndInputStay();
  // A minute: a small band says it is checking. The page is still there.
  await page.clock.runFor(40_000);
  await settle(4);
  await expect(band).toHaveText("接続を確認しています");
  await expect(band).toHaveAttribute("data-host-access-notice", "checking");
  await pageAndInputStay();
  // The check answers again: the band goes by itself.
  access.reply = "same";
  await page.clock.runFor(60_000);
  await settle(5);
  await expect(band).toHaveCount(0);
  await pageAndInputStay();
  expect(errors).toEqual([]);
});

test("offline, a band says so, and back online it goes and the access is checked at once (#954)", async ({ page }) => {
  const { errors, access, band, pageAndInputStay } = await mountGuard(page);
  await page.context().setOffline(true);
  await expect(band).toHaveText("オフラインです");
  await pageAndInputStay();
  await page.context().setOffline(false);
  await expect(band).toHaveCount(0);
  await expect.poll(() => access.calls).toBe(1);
  await pageAndInputStay();
  expect(errors).toEqual([]);
});

test("an ended login keeps the page and offers to sign in again in another tab; back from it, the band goes (#954)", async ({ page }) => {
  const { errors, access, settle, returnToTab, band, pageAndInputStay } = await mountGuard(page);
  access.reply = 401;
  await returnToTab();
  await settle(1);
  await expect(band).toContainText("ログインの有効期限が切れました。入力はそのままです。");
  const signIn = band.getByRole("link", { name: /もう一度ログイン/ });
  await expect(signIn).toHaveAttribute("target", "_blank");
  await expect(signIn).toHaveAttribute("href", /^\/host\/auth\/login/);
  await pageAndInputStay();
  access.reply = "same";
  await returnToTab();
  await settle(2);
  await expect(band).toHaveCount(0);
  await pageAndInputStay();
  expect(errors).toEqual([]);
});

test("changed access says so and opens the page again after a few seconds, or at once with the button (#954)", async ({ page }) => {
  const { errors, access, settle, returnToTab, band, pageAndInputStay } = await mountGuard(page);
  let loads = 0;
  page.on("request", (request) => { if (request.url() === `${ORIGIN}/` && request.resourceType() === "document") loads += 1; });
  access.reply = "changed";
  await returnToTab();
  await settle(1);
  await expect(band).toContainText("ホストや役割が変わりました。開き直します。");
  await expect(band.getByRole("button", { name: "すぐ開き直す" })).toBeVisible();
  // Until it opens again, the page is there; no further checks.
  await pageAndInputStay();
  await page.clock.runFor(4_000);
  expect(loads).toBe(0);
  await page.clock.runFor(1_000);
  await expect.poll(() => loads).toBe(1);
  expect(access.calls).toBe(1);
  expect(errors).toEqual([]);
});

test("changed access with something not saved waits for the host, and says the input is not saved (#954)", async ({ page }) => {
  const { errors, access, settle, returnToTab, band, pageAndInputStay } = await mountGuard(page);
  let loads = 0;
  page.on("request", (request) => { if (request.url() === `${ORIGIN}/` && request.resourceType() === "document") loads += 1; });
  // What an editor's leave guard says while something is not saved.
  await page.evaluate(() => Object.assign(window, { __nihoHostHistoryGuard: { dirty: true } }));
  access.reply = "changed";
  await returnToTab();
  await settle(1);
  await expect(band).toContainText("ホストや役割が変わりました。入力は保存されていません。");
  await page.clock.runFor(60_000);
  expect(loads).toBe(0);
  await pageAndInputStay();
  await band.getByRole("button", { name: "開き直す", exact: true }).click();
  await expect.poll(() => loads).toBe(1);
  expect(errors).toEqual([]);
});

test("a tab out of view is not checked; in view it is checked every minute, and at once on coming back (#954)", async ({ page }) => {
  const { errors, access, settle } = await mountGuard(page);
  const setVisibility = (state: "visible" | "hidden") => page.evaluate((value) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => value });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
  // In view: the first check a minute after the page was drawn (it was drawn with this access).
  await page.clock.runFor(59_000);
  expect(access.calls).toBe(0);
  await page.clock.runFor(1_000);
  await settle(1);
  await setVisibility("hidden");
  await page.clock.runFor(10 * 60_000);
  await page.waitForTimeout(100);
  expect(access.calls).toBe(1);
  await setVisibility("visible");
  await settle(2);
  await page.clock.runFor(60_000);
  await settle(3);
  expect(errors).toEqual([]);
});

test("a delayed mutation from a former provider cannot repopulate the current team", async ({ page }) => {
  const errors = await mountHarness(page);
  const ownerA = `hst_${"1".repeat(32)}`, ownerB = `hst_${"2".repeat(32)}`, member = `hst_${"3".repeat(32)}`;
  let release!: () => void;
  let started = false;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  await page.route(`${ORIGIN}/host/api/team/**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/resolve")) return route.fulfill({ json: { contractVersion: 1, teamRevision: 0, candidate: { hostAccountId: member, label: "member@example.test" } } });
    if (request.method() === "PUT") {
      const body = request.postDataJSON() as { commandId: string };
      started = true;
      await pending;
      return route.fulfill({ json: {
        contractVersion: 1, teamRevision: 1,
        members: [{ hostAccountId: ownerA, role: "OWNER", label: "owner-a@example.test" }, { hostAccountId: member, role: "COHOST", label: "member@example.test" }],
        receipt: { commandId: body.commandId, operation: "ADD_COHOST", fingerprint: "a".repeat(64), version: 1, repeated: false },
      } });
    }
    const providerB = path.includes("/provider-b/");
    return route.fulfill({ json: { contractVersion: 1, teamRevision: 0, members: [{ hostAccountId: providerB ? ownerB : ownerA, role: "OWNER", label: providerB ? "owner-b@example.test" : "owner-a@example.test" }] } });
  });
  try {
    await page.evaluate(() => window.mountHostTeam("provider-a"));
    await expect(page.getByText("owner-a@example.test", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "メンバーを追加", exact: true }).click();
    await page.getByLabel("メールアドレス", { exact: true }).fill("member@example.test");
    await page.getByRole("button", { name: "次へ", exact: true }).click();
    await page.getByRole("button", { name: "スタッフに追加", exact: true }).click();
    await expect.poll(() => started).toBe(true);
    await page.evaluate(() => window.mountHostTeam("provider-b"));
    await expect(page.getByText("owner-b@example.test", { exact: true })).toBeVisible();
    release();
    await page.waitForTimeout(100);
    await expect(page.getByText("owner-a@example.test", { exact: true })).toHaveCount(0);
    await expect(page.getByText("owner-b@example.test", { exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    release();
  }
});

test("unknown and unavailable mutation results keep one command until a verified retry succeeds", async ({ page }) => {
  const errors = await mountHarness(page);
  const owner = `hst_${"1".repeat(32)}`, member = `hst_${"3".repeat(32)}`;
  const payloads: string[] = [];
  await page.route(`${ORIGIN}/host/api/team/**`, async (route) => {
    const request = route.request();
    if (request.url().endsWith("/resolve")) return route.fulfill({ json: { contractVersion: 1, teamRevision: 0, candidate: { hostAccountId: member, label: "member@example.test" } } });
    const ownerRow = { hostAccountId: owner, role: "OWNER", label: "owner@example.test" };
    if (request.method() !== "PUT") return route.fulfill({ json: { contractVersion: 1, teamRevision: 0, members: [ownerRow] } });
    payloads.push(request.postData()!);
    const body = request.postDataJSON() as { commandId: string };
    if (payloads.length === 2) return route.fulfill({ status: 503, json: { error: "team_unavailable" } });
    return route.fulfill({ json: {
      contractVersion: 1, teamRevision: 1,
      // The first 200 has a valid shape but does not show the requested member: it is not success.
      members: payloads.length === 1 ? [ownerRow] : [ownerRow, { hostAccountId: member, role: "COHOST", label: "member@example.test" }],
      receipt: { commandId: body.commandId, operation: "ADD_COHOST", fingerprint: "a".repeat(64), version: 1, repeated: payloads.length > 1 },
    } });
  });
  await page.evaluate(() => window.mountHostTeam("provider-a"));
  await expect(page.getByText("owner@example.test", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "メンバーを追加", exact: true }).click();
  await page.getByLabel("メールアドレス", { exact: true }).fill("member@example.test");
  await page.getByRole("button", { name: "次へ", exact: true }).click();
  await page.getByRole("button", { name: "スタッフに追加", exact: true }).click();
  const retry = page.getByRole("button", { name: "同じ操作を再送", exact: true });
  await expect(retry).toBeEnabled();
  await expect(page.getByRole("status")).toHaveCount(0);
  await retry.click();
  await expect(retry).toBeEnabled();
  await expect(page.getByRole("status")).toHaveCount(0);
  await retry.click();
  await expect(page.getByRole("status").filter({ hasText: "追加しました" })).toBeVisible();
  await expect(retry).toHaveCount(0);
  expect(payloads).toHaveLength(3);
  expect(new Set(payloads).size).toBe(1);
  expect(errors).toEqual([]);
});

test("a list begun before adding a member cannot roll back the successful team revision", async ({ page }) => {
  const errors = await mountHarness(page);
  const owner = `hst_${"1".repeat(32)}`, member = `hst_${"3".repeat(32)}`;
  const ownerRow = { hostAccountId: owner, role: "OWNER", label: "owner@example.test" };
  let release!: () => void;
  let listed = false, returned = false;
  let removeRevision: number | undefined;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  await page.route(`${ORIGIN}/host/api/team/**`, async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      listed = true;
      await pending;
      await route.fulfill({ json: { contractVersion: 1, teamRevision: 0, members: [ownerRow] } });
      returned = true;
      return;
    }
    if (request.url().endsWith("/resolve")) return route.fulfill({ json: { contractVersion: 1, teamRevision: 0, candidate: { hostAccountId: member, label: "member@example.test" } } });
    const body = request.postDataJSON() as { commandId: string; expectedRevision: number };
    const remove = request.method() === "DELETE";
    if (remove) removeRevision = body.expectedRevision;
    return route.fulfill({ json: {
      contractVersion: 1, teamRevision: remove ? 2 : 1,
      members: remove ? [ownerRow] : [ownerRow, { hostAccountId: member, role: "COHOST", label: "member@example.test" }],
      receipt: { commandId: body.commandId, operation: remove ? "REMOVE_COHOST" : "ADD_COHOST", fingerprint: "a".repeat(64), version: remove ? 2 : 1, repeated: false },
    } });
  });
  try {
    await page.evaluate(() => window.mountHostTeam("provider-a"));
    await expect.poll(() => listed).toBe(true);
    await page.getByRole("button", { name: "メンバーを追加", exact: true }).click();
    await page.getByLabel("メールアドレス", { exact: true }).fill("member@example.test");
    await page.getByRole("button", { name: "次へ", exact: true }).click();
    await page.getByRole("button", { name: "スタッフに追加", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "追加しました" })).toBeVisible();
    release();
    await expect.poll(() => returned).toBe(true);
    await page.waitForTimeout(100);
    await expect(page.getByText("member@example.test", { exact: true })).toBeVisible();
    await page.getByLabel("member@example.testの操作", { exact: true }).click();
    await page.getByRole("button", { name: "スタッフから外す", exact: true }).click();
    const removal = page.getByRole("dialog", { name: /スタッフから外しますか/ });
    await expect(removal).toContainText("このホストの体験・予約・予約者情報を見られなくなります");
    await removal.getByRole("button", { name: "外す", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "外しました" })).toBeVisible();
    expect(removeRevision).toBe(1);
    expect(errors).toEqual([]);
  } finally {
    release();
  }
});

test("招待が有効なら、権限を確認してから送り、同じ画面で取り消せる", async ({ page }) => {
  const errors = await mountHarness(page);
  const owner = { hostAccountId: `hst_${"1".repeat(32)}`, role: "OWNER", label: "合成のオーナー" };
  const invitation = {
    id: "00000000-0000-4000-8000-000000000636", email: "invitee@example.test", state: "QUEUED",
    createdAt: "2026-11-30T00:00:00Z", expiresAt: "2026-12-07T00:00:00Z",
  };
  const calls: string[] = [];
  await page.route(`${ORIGIN}/host/api/team/**`, (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/members")) return route.fulfill({ json: { contractVersion: 1, teamRevision: 0, members: [owner] } });
    if (path.endsWith("/invitations") && request.method() === "GET") return route.fulfill({ json: { contractVersion: 1, invitations: [] } });
    calls.push(`${request.method()} ${path}`);
    if (path.endsWith("/invitations") && request.method() === "POST") {
      expect(request.postDataJSON()).toEqual({ email: invitation.email });
      return route.fulfill({ status: 201, json: { kind: "created", invitation } });
    }
    if (path.endsWith(invitation.id) && request.method() === "DELETE") return route.fulfill({ status: 204 });
    return route.fulfill({ status: 405 });
  });
  await page.evaluate(() => window.mountHostTeam("provider-a", true));
  const add = page.getByRole("button", { name: "メンバーを追加", exact: true });
  await add.click();
  const dialog = page.getByRole("dialog", { name: "メンバーを追加", exact: true });
  await expect(dialog.getByLabel("メールアドレス", { exact: true })).toBeFocused();
  await dialog.getByLabel("メールアドレス", { exact: true }).fill(invitation.email);
  await dialog.getByRole("button", { name: "次へ", exact: true }).click();
  await expect(dialog.getByText(invitation.email)).toBeVisible();
  await expect(dialog.getByText("スタッフができること")).toBeVisible();
  await expect(dialog.getByText("オーナーだけができること")).toBeVisible();
  expect(calls).toEqual([]);
  await dialog.getByRole("button", { name: "招待を送る", exact: true }).click();
  const list = page.getByRole("region", { name: "招待中" });
  await expect(list).toContainText(invitation.email);
  await expect(list).toContainText("送信待ち");
  await list.getByRole("button", { name: "取り消す", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "招待を取り消す", exact: true }).click();
  await expect(list).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "招待を取り消しました" })).toBeVisible();
  expect(calls).toEqual(["POST /host/api/team/provider-a/invitations", `DELETE /host/api/team/provider-a/invitations/${invitation.id}`]);
  expect(errors).toEqual([]);
});

test("メンバーを読み込めなかったときは、文だけで終わらず「読み直す」で読み直せる (#869)", async ({ page }) => {
  const errors = await mountHarness(page);
  const owner = { hostAccountId: `hst_${"1".repeat(32)}`, role: "OWNER", label: "合成のオーナー" };
  let failing = true;
  await page.route(`${ORIGIN}/host/api/team/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/members")) return failing ? route.fulfill({ status: 500, json: {} }) : route.fulfill({ json: { contractVersion: 1, teamRevision: 0, members: [owner] } });
    if (path.endsWith("/invitations")) return route.fulfill({ json: { contractVersion: 1, invitations: [] } });
    return route.fulfill({ status: 405 });
  });
  await page.evaluate(() => window.mountHostTeam("provider-a", true));
  await expect(page.getByRole("alert")).toContainText("メンバーを読み込めませんでした");
  const retry = page.getByRole("button", { name: "読み直す", exact: true });
  await expect(retry).toBeVisible();
  failing = false;
  await retry.click();
  await expect(page.getByText("合成のオーナー")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(errors).toEqual([]);
});

const PNG_FILE = { name: "face.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64") };

async function mountProfile(page: Page, options: Parameters<typeof createMock>[1] & { editable?: boolean; kind?: "PERSON" | "BUSINESS" | null; live?: boolean } = {}) {
  const errors = await mountHarness(page);
  const mock = createMock(page, options);
  await mock.install();
  await page.evaluate((mount) => window.mountHostProfile(mount), { editable: options.editable ?? true, kind: options.kind === undefined ? "BUSINESS" : options.kind, live: options.live ?? true });
  return { errors, mock };
}
const toast = (page: Page, text: string) => expect(page.getByRole("status").filter({ hasText: text })).toBeVisible();

test("オーナーは押した項目だけを直せる。チェックも入力欄も開く前は無く、保存は今と同じ同意の値を送る", async ({ page }) => {
  const { errors, mock } = await mountProfile(page);
  const name = page.getByRole("button", { name: "名前を編集" });
  await expect(name).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await name.click();
  const dialog = page.getByRole("dialog", { name: "名前" });
  await dialog.getByRole("textbox", { name: "日本語" }).fill("新しい名前");
  await expect(dialog.getByRole("textbox", { name: "英語" })).toHaveAttribute("placeholder", "空なら、英語ページにも日本語の名前を出します");
  await dialog.getByRole("textbox", { name: "英語" }).fill("Green Valley");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await toast(page, "保存しました。体験ページに反映されました");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(mock.bodies["PUT public-name"]).toEqual([{
    publicDisplayName: "新しい名前", publicDisplayNameEn: "Green Valley", expectedVersion: 2, consentVersion: "public-profile-v1", consentConfirmed: true,
  }]);
  expect(errors).toEqual([]);
});

test("種別を個人に保存すると「あなた」のタブが消え、未登録のホストは名前と種別を同じダイアログで入れる", async ({ page }) => {
  const { errors, mock } = await mountProfile(page, { member: { draft: memberDraft() } });
  await expect(page.getByRole("tab", { name: "あなた" })).toBeVisible();
  await page.getByRole("button", { name: "種別を編集" }).click();
  const dialog = page.getByRole("dialog", { name: "種別" });
  await dialog.getByRole("radio", { name: /個人/ }).check();
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("tablist")).toHaveCount(0);
  expect(mock.bodies["PUT public-name"]?.[0]).toMatchObject({ providerKind: "PERSON", publicDisplayName: "合成のホスト", expectedVersion: 2 });
  expect(errors).toEqual([]);

  const fresh = await page.context().newPage();
  const second = await mountProfile(fresh, { name: { version: 0, publicDisplayName: null, publicDisplayNameEn: null, providerKind: null }, kind: null });
  await fresh.getByRole("button", { name: "名前を編集" }).click();
  const first = fresh.getByRole("dialog", { name: "名前と種別" });
  await expect(first.getByRole("radio")).toHaveCount(2);
  await first.getByRole("button", { name: "保存", exact: true }).click();
  await expect(first.getByRole("alert")).toContainText("種別を選んでください");
  await first.getByRole("radio", { name: /団体・お店/ }).check();
  await first.getByRole("button", { name: "保存", exact: true }).click();
  await expect(fresh.getByRole("dialog")).toHaveCount(0);
  expect(second.mock.bodies["PUT public-name"]?.[0]).toMatchObject({ providerKind: "BUSINESS", expectedVersion: 0, consentConfirmed: true });
  expect(second.errors).toEqual([]);
});

test("ホストの紹介文：英語が空なら保存で作る。作れなければ日本語だけ。入っている英語は勝手に変えない", async ({ page }) => {
  const { errors, mock } = await mountProfile(page);
  const edit = page.getByRole("button", { name: "編集", exact: true });
  await expect(edit).toBeEnabled();
  await edit.click();
  const dialog = page.getByRole("dialog", { name: "紹介文" });
  await expect(dialog.getByRole("textbox", { name: "英語" })).toHaveAttribute("placeholder", "空なら、保存するときに自動で作ります");
  await dialog.getByRole("textbox", { name: "日本語" }).fill("新しい紹介");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await toast(page, "保存しました。英語も作り、体験ページに反映しました");
  expect(mock.bodies["POST host-bio/translation"]).toEqual([{ bioJa: "新しい紹介" }]);
  expect(mock.bodies["PUT host-bio"]?.[0]).toMatchObject({ bioJa: "新しい紹介", bioEn: "Translated bio", expectedVersion: 1, consentVersion: "host-bio-save-publishes-v2" });

  // Japanese changed while English is there: offered, not applied.
  await edit.click();
  await dialog.getByRole("textbox", { name: "日本語" }).fill("さらに変えた紹介");
  await expect(dialog.getByText("日本語が変わりました。")).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "英語" })).toHaveValue("Translated bio");
  mock.state.translationFails = true;
  await dialog.getByRole("button", { name: "英語を作り直す" }).click();
  await expect(dialog.getByText("英語を作り直せませんでした")).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "英語" })).toHaveValue("Translated bio");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await toast(page, "保存しました。体験ページに反映されました");
  expect(mock.bodies["PUT host-bio"]?.[1]).toMatchObject({ bioJa: "さらに変えた紹介", bioEn: "Translated bio" });
  expect(mock.bodies["POST host-bio/translation"]).toHaveLength(2);

  // English is empty and cannot be made: Japanese is saved alone, and the host is told.
  await edit.click();
  await dialog.getByRole("textbox", { name: "日本語" }).fill("英語なしの紹介");
  await dialog.getByRole("textbox", { name: "英語" }).fill("");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await toast(page, "保存しました。英語は作れませんでした");
  expect(mock.bodies["PUT host-bio"]?.[2]).toMatchObject({ bioJa: "英語なしの紹介", bioEn: null });
  expect(errors).toEqual([]);
});

test("ホストの紹介文を空にして保存すると消える", async ({ page }) => {
  const { errors, mock } = await mountProfile(page, { bio: { bioEn: "Bio", englishConfirmed: true } });
  const edit = page.getByRole("button", { name: "編集", exact: true });
  await expect(edit).toBeEnabled();
  await edit.click();
  const dialog = page.getByRole("dialog", { name: "紹介文" });
  await dialog.getByRole("textbox", { name: "日本語" }).fill("");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(mock.bodies["DELETE host-bio"]).toEqual([{ expectedVersion: 1 }]);
  await expect(page.getByRole("button", { name: /紹介文を書く/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test("「あなた」：足りないものを伝え、公開し、公開中の保存はそのまま体験ページへ。非公開の保存は公開しない", async ({ page }) => {
  const { errors, mock } = await mountProfile(page, { member: { draft: memberDraft({ photo: null, photoReady: false }) } });
  await page.getByRole("tab", { name: "あなた" }).click();
  const bar = page.getByText("まだ公開されていません");
  await expect(bar).toBeVisible();
  await expect(page.getByText("写真を入れると公開できます。")).toBeVisible();
  await expect(page.getByRole("button", { name: "公開する" })).toBeDisabled();

  await page.getByRole("button", { name: "写真を追加" }).click();
  await expect(page.getByRole("dialog", { name: "写真を追加" }).getByText("掲載してよい写真だけを使ってください。選ぶとすぐに保存されます。")).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles(PNG_FILE);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(mock.bodies["POST member-profiles/photo"]?.[0]).toMatchObject({ "x-experience-photo-rights-confirmed": "true", "x-experience-profile-version": "1" });
  expect(mock.bodies["POST member-profiles/photo"]?.[0]).not.toHaveProperty("x-experience-profile-publish");

  await page.getByRole("button", { name: "公開する" }).click();
  await expect(page.getByText("公開中", { exact: true })).toBeVisible();
  // The first publication makes the English that is still empty, then publishes that draft.
  expect(mock.bodies["POST member-profiles translation"]).toEqual([
    { action: "translation", ja: { role: "案内役", area: null, quote: null, intro: null } },
    { action: "translation", ja: { role: null, area: null, quote: null, intro: "合成の紹介です。" } },
  ]);
  expect(mock.bodies["PUT member-profiles"]?.[0]).toMatchObject({ expectedVersion: 2, en: { role: "Guide", intro: "Translated intro" } });
  expect(mock.bodies["PUT member-profiles"]?.[0]).not.toHaveProperty("publish");
  expect(mock.bodies["POST member-profiles publish"]).toEqual([{ action: "publish", expectedVersion: 3, profileConsent: true, photoConsent: true }]);

  // Published: a save publishes too, English is made when empty, and the area, quote and credit stay as saved.
  await page.getByRole("button", { name: "肩書を編集" }).click();
  const dialog = page.getByRole("dialog", { name: "肩書" });
  await dialog.getByRole("textbox", { name: "日本語" }).fill("新しい肩書");
  await dialog.getByRole("textbox", { name: "英語" }).fill("");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await toast(page, "保存しました。英語も作り、体験ページに反映しました");
  expect(mock.bodies["POST member-profiles translation"]?.[2]).toEqual({ action: "translation", ja: { role: "新しい肩書", area: null, quote: null, intro: null } });
  expect(mock.bodies["PUT member-profiles"]?.[1]).toMatchObject({
    publish: true, expectedVersion: 3, ja: { role: "新しい肩書", area: "鎌倉", quote: "合成のひとこと", intro: "合成の紹介です。" }, en: { role: "Guide" },
    photo: { assetId: "new-photo", credit: null },
  });

  // 公開中は紹介文を空にできない（送らない）。
  await page.getByRole("button", { name: "編集", exact: true }).click();
  const intro = page.getByRole("dialog", { name: "紹介文" });
  await intro.getByRole("textbox", { name: "日本語" }).fill("");
  await intro.getByRole("button", { name: "保存", exact: true }).click();
  await expect(intro.getByRole("alert")).toContainText("公開中は紹介文を空にできません。");
  expect(mock.bodies["PUT member-profiles"]).toHaveLength(2);
  // 書きかけ（空にした）がある：閉じる前に確かめる（#868）。
  await intro.getByRole("button", { name: "閉じる" }).click();
  await expect(intro.getByRole("group", { name: "書きかけの内容" })).toBeVisible();
  await intro.getByRole("button", { name: "捨てて閉じる" }).click();
  await expect(intro).toHaveCount(0);

  await page.getByRole("button", { name: "非公開にする" }).click();
  await page.getByRole("dialog", { name: "非公開にしますか？" }).getByRole("button", { name: "非公開にする" }).click();
  await expect(page.getByText("公開の準備ができました")).toBeVisible();
  expect(mock.bodies["POST member-profiles withdraw"]).toEqual([{ action: "withdraw", publicationId: "pub-1", revokePhoto: true }]);

  await page.getByRole("button", { name: "名前を編集" }).click();
  const named = page.getByRole("dialog", { name: "名前" });
  await named.getByRole("textbox", { name: "名前" }).fill("改めた名前");
  await named.getByRole("button", { name: "保存", exact: true }).click();
  await toast(page, "保存しました");
  expect(mock.bodies["PUT member-profiles"]?.[2]).not.toHaveProperty("publish");
  expect(mock.bodies["PUT member-profiles"]?.[2]).toMatchObject({ name: "改めた名前", photo: { alt: "改めた名前の写真" } });
  expect(errors).toEqual([]);
});

test("事務局が公開後に直した内容は、本人の1項目の保存では公開されず、「公開する」で公開される", async ({ page }) => {
  const en = { role: "Guide", area: null, quote: null, intro: "Intro" };
  const { errors, mock } = await mountProfile(page, { member: {
    draft: memberDraft({ version: 5, en, updatedBy: { kind: "ADMIN", id: "sample-admin", at: "2026-01-01T00:00:00Z" } }),
    publication: { id: "pub-1", version: 4, visible: true, name: "合成の本人", english: true },
  } });
  await page.getByRole("tab", { name: "あなた" }).click();
  await expect(page.getByText("NIHO事務局が内容を更新しました")).toBeVisible();
  await page.getByRole("button", { name: "肩書を編集" }).click();
  const dialog = page.getByRole("dialog", { name: "肩書" });
  await dialog.getByRole("textbox", { name: "日本語" }).fill("新しい肩書");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await toast(page, "保存しました");
  expect(mock.bodies["PUT member-profiles"]?.[0]).not.toHaveProperty("publish");
  await expect(page.getByText("公開していない変更があります")).toBeVisible();
  await page.getByRole("button", { name: "公開する" }).click();
  await toast(page, "公開しました");
  expect(mock.bodies["POST member-profiles publish"]).toEqual([{ action: "publish", expectedVersion: 6, profileConsent: true, photoConsent: true }]);
  await expect(page.getByRole("button", { name: "公開する" })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("ダイアログは保存中の Esc では閉じず、文字を選んで背景で離しても閉じない", async ({ page }) => {
  const { errors, mock } = await mountProfile(page);
  await page.getByRole("button", { name: "名前を編集" }).click();
  const dialog = page.getByRole("dialog", { name: "名前" });
  const box = (await dialog.getByRole("textbox", { name: "日本語" }).boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(2, 2);
  await page.mouse.up();
  await expect(dialog).toBeVisible();
  let release = () => undefined as void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/host/api/public-name**", async (route) => { if (route.request().method() === "PUT") await gate; await route.fallback(); });
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "保存しています…" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  release();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(mock.bodies["PUT public-name"]).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("団体のスタッフはホストのプロフィールを読むだけで、自分の「あなた」は直せる", async ({ page }) => {
  const { errors } = await mountProfile(page, { editable: false, member: { draft: memberDraft() } });
  await expect(page.getByText("公開中の合成紹介")).toBeVisible();
  await expect(page.getByText("ホストのプロフィールはオーナーが編集します。")).toBeVisible();
  await expect(page.getByRole("button", { name: "名前を編集" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /写真を|ロゴを/ })).toHaveCount(0);
  await page.getByRole("tab", { name: "あなた" }).click();
  await expect(page.getByRole("button", { name: "名前を編集" })).toBeVisible();
  await expect(page.getByRole("button", { name: "写真を編集" })).toBeVisible();
  // The arrow keys move between the tabs.
  await page.getByRole("tab", { name: "あなた" }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("tab", { name: "ホスト" })).toHaveAttribute("aria-selected", "true");
  expect(errors).toEqual([]);
});

test("個人のホストにタブは無く、種別が個人になる前に公開したプロフィールの取り下げは残る", async ({ page }) => {
  const { errors, mock } = await mountProfile(page, { kind: "PERSON", name: { providerKind: "PERSON" }, member: { draft: memberDraft(), publication: { id: "pub-1", version: 1, visible: true, name: "合成の本人", english: false } } });
  await expect(page.getByRole("tablist")).toHaveCount(0);
  await expect(page.getByText("公開中の合成紹介")).toBeVisible();
  await page.locator("summary").filter({ hasText: "以前のメンバープロフィール" }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "公開を取り下げる" }).click();
  await expect(page.getByText("公開を取り下げました。")).toBeVisible();
  expect(mock.bodies["POST member-profiles withdraw"]).toEqual([{ action: "withdraw", publicationId: "pub-1", revokePhoto: false }]);
  expect(errors).toEqual([]);
});

test("見え方：公開ページと同じホスト欄を日本語と英語で見られる", async ({ page }) => {
  const { errors } = await mountProfile(page, { member: { draft: memberDraft({ en: { role: "Guide", area: null, quote: null, intro: "Synthetic intro." } }) } });
  await page.getByRole("button", { name: "見え方" }).click();
  const dialog = page.getByRole("dialog", { name: "見え方" });
  await expect(dialog.getByRole("heading", { name: "ホストについて" })).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "メンバー" })).toBeVisible();
  await expect(dialog.getByText("合成の紹介です。")).toBeVisible();
  await expect(dialog.getByText("あなたの紹介は、公開すると出ます。")).toBeVisible();
  await expect(dialog.getByText("鎌倉")).toHaveCount(0);
  await dialog.getByRole("button", { name: "英語" }).click();
  await expect(dialog.getByRole("heading", { name: "About your host" })).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "Team" })).toBeVisible();
  await expect(dialog.getByText("Synthetic intro.")).toBeVisible();
  await dialog.getByRole("button", { name: "閉じる" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("保存できたか分からないときは入力を残して読み直し、一致なら成功、不一致や読み直し失敗なら送り直さずに知らせる", async ({ page }) => {
  const { errors, mock } = await mountProfile(page);
  await page.getByRole("button", { name: "名前を編集" }).click();
  const dialog = page.getByRole("dialog", { name: "名前" });
  const japanese = dialog.getByRole("textbox", { name: "日本語" });

  // 409: the screen is reloaded, the typing stays.
  await japanese.fill("競合した名前");
  mock.state.fail["PUT public-name"] = 409;
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("別の画面で内容が変わりました。最新の内容を確認してから、もう一度保存してください。");
  await expect(japanese).toHaveValue("競合した名前");

  // The connection drops but the server kept the change: success, one PUT.
  mock.state.fail["PUT public-name"] = "network";
  mock.state.keepOnFail = true;
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await toast(page, "保存しました。体験ページに反映されました");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(mock.calls.filter((call) => call === "PUT public-name")).toHaveLength(2);

  // The connection drops and the change was not kept: told, not retried.
  mock.state.keepOnFail = false;
  await page.getByRole("button", { name: "名前を編集" }).click();
  await japanese.fill("届かなかった名前");
  mock.state.fail["PUT public-name"] = "network";
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("保存できませんでした。もう一度保存してください。");
  await expect(japanese).toHaveValue("届かなかった名前");

  // The re-read fails too: only a GET can be asked for again.
  mock.state.fail["PUT public-name"] = 500;
  mock.state.fail["GET public-name"] = "network";
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("通信が切れて、保存できたか確認できませんでした。");
  const puts = mock.calls.filter((call) => call === "PUT public-name").length;
  await dialog.getByRole("button", { name: "もう一度確認する" }).click();
  await expect(dialog.getByRole("alert")).toContainText("保存できませんでした。もう一度保存してください。");
  expect(mock.calls.filter((call) => call === "PUT public-name")).toHaveLength(puts);
  expect(errors).toEqual([]);
});

test("書きかけの名前は、Esc・背景のタップ・×では黙って消えず、確かめてから閉じる", async ({ page }) => {
  const { errors } = await mountProfile(page);
  await page.getByRole("button", { name: "名前を編集" }).click();
  const dialog = page.getByRole("dialog", { name: "名前" });
  const field = dialog.getByRole("textbox", { name: "日本語" });
  // Nothing typed: Esc just closes.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await page.getByRole("button", { name: "名前を編集" }).click();
  await field.fill("途中の名前");
  const asking = dialog.getByRole("group", { name: "書きかけの内容" });
  // Esc (twice: the browser may close a second one natively), the backdrop and × each ask first and keep the text.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(asking).toBeVisible();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "編集を続ける" })).toBeFocused();
  await dialog.getByRole("button", { name: "編集を続ける" }).click();
  await expect(field).toHaveValue("途中の名前");
  await page.mouse.click(2, 2);
  await expect(asking).toBeVisible();
  await dialog.getByRole("button", { name: "編集を続ける" }).click();
  await dialog.getByRole("button", { name: "閉じる" }).click();
  await expect(asking).toBeVisible();
  await expect(field).toHaveValue("途中の名前");
  await dialog.getByRole("button", { name: "捨てて閉じる" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("権限が切れたら入力を画面から消して知らせ、ログインし直す入口を出す", async ({ page }) => {
  const { errors, mock } = await mountProfile(page);
  await page.getByRole("button", { name: "名前を編集" }).click();
  const dialog = page.getByRole("dialog", { name: "名前" });
  await dialog.getByRole("textbox", { name: "日本語" }).fill("途中の名前");
  mock.state.fail["PUT public-name"] = 401;
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("権限を確認できません。もう一度ログインしてください。");
  await expect(page.getByRole("link", { name: "ログインし直す" })).toHaveAttribute("href", "/host/auth/login?reauth=1");
  await expect(page.getByRole("textbox")).toHaveCount(0);
  expect(errors).toEqual([]);
});
