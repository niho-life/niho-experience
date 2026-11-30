import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { build } from "vite";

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

async function mountHarness(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route(`${ORIGIN}/`, (route) => route.fulfill({ contentType: "text/html", body: '<!doctype html><meta charset="utf-8"><div id="root"></div>' }));
  await page.goto(`${ORIGIN}/`);
  await page.evaluate(() => Object.defineProperty(globalThis, "process", { value: { env: { NODE_ENV: "development" } } }));
  await page.addScriptTag({ content: bundle });
  return errors;
}

test("StrictMode revalidates after remount and unmounts a revoked private view", async ({ page }) => {
  const errors = await mountHarness(page);
  let calls = 0;
  let revoked = false;
  await page.route(`${ORIGIN}/host/api/team/access`, (route) => {
    calls += 1;
    return route.fulfill({ json: { contractVersion: 1, fingerprint: (revoked ? "b" : "a").repeat(64) } });
  });
  await page.evaluate(() => window.mountHostGuard("a".repeat(64)));
  await expect(page.getByTestId("private")).toBeVisible();
  await expect.poll(() => calls).toBeGreaterThan(0);
  // Finish the first verification before changing the response; the next check comes from focus.
  await page.waitForTimeout(75);
  const before = calls;
  revoked = true;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect.poll(() => calls).toBeGreaterThan(before);
  await expect(page.getByTestId("private")).toHaveCount(0);
  await expect(page.getByRole("alert")).toContainText("アクセス権が変更");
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

test("団体のスタッフは自分のプロフィールだけを公開・撤回できる", async ({ page }) => {
  const errors = await mountHarness(page);
  const draft = {
    name: "合成の本人", ja: { role: "案内役", area: null, quote: null, intro: "合成の紹介です。" }, en: null,
    version: 1, photo: { assetId: "sample-photo", alt: "合成の写真", credit: null }, photoReady: true,
    updatedBy: { kind: "MEMBER", id: "sample-member", at: "2026-01-01T00:00:00Z" }, pendingConsent: null,
  };
  const publication = { id: "sample-publication", version: 1, name: draft.name, visible: true, english: false };
  const actions: string[] = [];
  await page.route(`${ORIGIN}/host/api/member-profiles/provider-a`, async (route) => {
    const request = route.request();
    if (request.method() === "GET") return route.fulfill({ json: { draft, publication: null, proxyPermission: null } });
    const body = request.postDataJSON() as { action: string };
    actions.push(body.action);
    return route.fulfill({ json: { draft, publication: body.action === "publish" ? publication : null, proxyPermission: null } });
  });
  await page.route(`${ORIGIN}/host/api/member-profiles/provider-a/photo?*`, (route) => route.fulfill({ status: 204 }));
  await page.evaluate(() => window.mountHostProfile(false, "BUSINESS"));
  const host = page.getByRole("region", { name: "ホストのプロフィール" });
  await expect(host).toContainText("公開中の合成紹介");
  await expect(host.getByRole("textbox")).toHaveCount(0);
  const own = page.getByRole("region", { name: "あなたのプロフィール" });
  await expect(own.getByRole("textbox", { name: "掲載する名前" })).toHaveValue(draft.name);
  await expect(page.getByRole("region", { name: "見え方" })).toContainText(draft.name);
  await own.getByRole("textbox", { name: "掲載する名前" }).fill("書きかけの名前");
  await expect(page.getByRole("region", { name: "見え方" })).toContainText("書きかけの名前");
  await own.getByRole("textbox", { name: "掲載する名前" }).fill(draft.name);
  await own.getByLabel("この下書きの内容を体験ページなどに公開することに同意します。").check();
  await own.getByLabel("この写真を掲載することに同意します。").check();
  await own.getByRole("button", { name: "同意して公開する" }).click();
  await expect(own.getByText("プロフィールを公開しました。")).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await own.getByRole("button", { name: "公開を取り下げる" }).click();
  await expect(own.getByText("公開を取り下げました。")).toBeVisible();
  await expect(page.getByRole("region", { name: "ほかのメンバー" })).toContainText("公開前のメンバー");
  expect(actions).toEqual(["publish", "withdraw"]);
  expect(errors).toEqual([]);
});

test("個人ホストのプロフィールが見え方に反映される", async ({ page }) => {
  const errors = await mountHarness(page);
  await page.route(`${ORIGIN}/host/api/host-bio?*`, (route) => route.fulfill({ json: {
    consentVersion: "host-bio-save-publishes-v2",
    hostBio: { version: 1, bioJa: "公開中の合成紹介", bioEn: null, englishConfirmed: false, consentVersion: "host-bio-save-publishes-v2", updatedAtUtc: "2026-01-01T00:00:00.000Z" },
  } }));
  await page.evaluate(() => window.mountHostProfile(true, "PERSON"));
  await page.getByRole("textbox", { name: "紹介文", exact: true }).fill("書きかけの紹介文");
  await expect(page.getByRole("region", { name: "見え方" })).toContainText("書きかけの紹介文");
  await expect(page.getByRole("region", { name: "あなたのプロフィール" })).toHaveCount(0);
  expect(errors).toEqual([]);
});
