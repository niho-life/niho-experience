import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// The console as an installable app (#177, docs/host-pwa.md). Runs against the second server
// (HOST_CONSOLE_ENABLED=true, HOST_PWA_ENABLED=true, mock mode; see playwright.config.ts), the
// only spec there that lets the service worker register. "Inside the app" is emulated by
// answering `(display-mode: standalone)` as an installed app's page does.

test.use({ serviceWorkers: "allow" });

async function insideTheApp(page: Page) {
  await page.addInitScript(() => {
    const original = window.matchMedia.bind(window);
    window.matchMedia = (query: string) =>
      query.includes("display-mode: standalone")
        ? ({ matches: true, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false } as MediaQueryList)
        : original(query);
  });
}

const loginLink = (page: Page) => page.getByRole("link", { name: "NIHO でログイン" });
const manifestLinks = (page: Page) => page.locator('link[rel="manifest"]');
const registrations = (page: Page) => page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map((registration) => new URL(registration.scope).pathname));

test("traveler pages have no manifest and no worker; the console's pages link both", async ({ page }) => {
  for (const path of ["/", "/experiences", "/host"]) {
    await page.goto(path);
    await expect(manifestLinks(page), path).toHaveCount(0);
  }
  expect(await registrations(page)).toEqual([]);

  await page.goto("/host/launch");
  await expect(manifestLinks(page)).toHaveAttribute("href", "/host/manifest.webmanifest");
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute("href", "/host-app/apple-touch-icon.png");
  await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute("content", "体験ホスト");
  // The worker is the console's alone: its scope is /host/, not the site and not the introduction.
  const worker = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return { scope: new URL(registration.scope).pathname, script: new URL(registration.active!.scriptURL).pathname };
  });
  expect(worker).toEqual({ scope: "/host/", script: "/host/sw.js" });
});

test("the manifest opens the console's start page and stays inside /host/", async ({ request }) => {
  const response = await request.get("/host/manifest.webmanifest");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("application/manifest+json");
  expect(response.headers()["cache-control"]).toContain("no-store");
  const manifest = await response.json();
  expect(manifest).toMatchObject({ id: "/host/", name: "NIHO Travel ホスト", short_name: "体験ホスト", lang: "ja", start_url: "/host/launch?source=pwa", scope: "/host/", display: "standalone" });
  expect(manifest.shortcuts.map((shortcut: { name: string }) => shortcut.name)).toEqual(["承認待ち", "今日の回", "メッセージ", "カレンダー"]);
  for (const icon of manifest.icons as { src: string }[]) expect((await request.get(icon.src)).headers()["content-type"]).toBe("image/png");

  const worker = await request.get("/host/sw.js");
  expect(worker.headers()["content-type"]).toBe("text/javascript; charset=utf-8");
  expect(await worker.text()).not.toContain("caches.open");

  // Photos from Android's share sheet (#177 P3): one POST route inside the scope.
  expect(manifest.share_target).toEqual({ action: "/host/share-target", method: "POST", enctype: "multipart/form-data", params: { files: [{ name: "photos", accept: ["image/jpeg", "image/png"] }] } });
  // Without a worker, the route keeps nothing and tells 体験 the photo did not arrive.
  const shared = await request.post("/host/share-target", { multipart: { photos: { name: "kitchen.jpg", mimeType: "image/jpeg", buffer: Buffer.from([255, 216, 255]) } }, maxRedirects: 0 });
  expect(shared.status()).toBe(303);
  expect(shared.headers()["location"]).toBe("/host/experiences?shared=none");
  expect(shared.headers()["cache-control"]).toContain("no-store");
});

/** What Android's share sheet does: a multipart POST of the photo to the manifest's action, as a page navigation. */
async function shareFromTheSheet(page: Page, file: { name: string; type: string }) {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await new Promise((resolve) => navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true }));
  });
  await page.evaluate(({ name, type }) => {
    const form = document.createElement("form");
    form.method = "POST";
    form.action = "/host/share-target";
    form.enctype = "multipart/form-data";
    const input = document.createElement("input");
    input.type = "file";
    input.name = "photos";
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array([255, 216, 255, 224])], name, { type }));
    input.files = transfer.files;
    form.append(input);
    document.body.append(form);
    form.submit();
  }, file);
}

test("a photo shared from the share sheet is held by the worker, shown in the console and let go on request (#177 P3)", async ({ page }, testInfo) => {
  await page.goto("/host/auth/mock-login?surface=app");
  await page.waitForURL(/\/host\/bookings$/);
  const notice = page.getByRole("status").filter({ hasText: "共有された写真" });

  await shareFromTheSheet(page, { name: "kitchen.jpg", type: "image/jpeg" });
  // The worker answered the POST itself and the page took the photo; the parameter is gone, so a reload does not look again.
  await expect(page).toHaveURL(/\/host\/experiences$/);
  await expect(notice).toContainText("共有された写真「kitchen.jpg」を受け取りました");
  // It stays while the host moves about the console, and points back to 体験.
  if (testInfo.project.name === "host-desktop") await page.getByRole("link", { name: /NIHO Travel/ }).click();
  else await page.getByRole("navigation", { name: "ホストのメニュー" }).getByRole("link", { name: "予約" }).click();
  await page.waitForURL(/\/host\/bookings$/);
  await expect(notice).toContainText("kitchen.jpg");
  await expect(notice.getByRole("link", { name: "体験を開く" })).toHaveAttribute("href", "/host/experiences");
  await notice.getByRole("button", { name: "この写真を使わない" }).click();
  await expect(notice).toHaveCount(0);

  // A reload finds nothing to take: the worker gave the photo up, and the notice does not come back.
  await page.reload();
  await expect(notice).toHaveCount(0);
});

test("a share that is not a usable image is said to have failed, and can be closed (#177 P3)", async ({ page }) => {
  await page.goto("/host/auth/mock-login?surface=app");
  await page.waitForURL(/\/host\/bookings$/);
  await shareFromTheSheet(page, { name: "notes.pdf", type: "application/pdf" });
  await expect(page).toHaveURL(/\/host\/experiences$/);
  const notice = page.getByRole("status").filter({ hasText: "共有された写真を受け取れませんでした" });
  await expect(notice).toBeVisible();
  await notice.getByRole("button", { name: "閉じる" }).click();
  await expect(notice).toHaveCount(0);
});

test("in a browser, /host/launch signs in as usual and forwards a signed-in host to the first screen", async ({ page }) => {
  await page.goto("/host/launch");
  await expect(page.getByRole("heading", { level: 1, name: "NIHO Travel ホスト" })).toBeVisible();
  await expect(loginLink(page)).toHaveAttribute("href", "/host/auth/login");
  await loginLink(page).click();
  await page.waitForURL(/\/host\/bookings$/);
  await page.goto("/host/launch");
  await page.waitForURL(/\/host\/bookings$/);
});

test("inside the app, a browser session is never used: the app signs in on its own and signs out to its start page", async ({ page }) => {
  await insideTheApp(page);
  await page.goto("/host/launch?source=pwa");
  await expect(loginLink(page)).toHaveAttribute("href", "/host/auth/login?surface=app");

  // A browser session, as iOS and macOS Safari copy it into the app: the console sends it back to the start page.
  await page.goto("/host/auth/mock-login");
  await page.waitForURL(/\/host\/launch\?source=pwa$/);
  await expect(loginLink(page)).toHaveAttribute("href", "/host/auth/login?surface=app");
  // The refresh call refuses it too, without renewing or clearing it.
  const refresh = await page.evaluate(async () => {
    const response = await fetch("/host/auth/refresh", { method: "POST", headers: { "x-niho-host-display": "standalone" } });
    return { status: response.status, body: await response.json() };
  });
  expect(refresh).toEqual({ status: 401, body: { error: "app_sign_in_required" } });

  await loginLink(page).click();
  await page.waitForURL(/\/host\/bookings$/);
  await expect(page.getByRole("heading", { level: 1, name: "予約" })).toBeVisible();
  // The app's own session opens the first permitted screen from the start page.
  await page.goto("/host/launch?source=pwa");
  await page.waitForURL(/\/host\/bookings$/);

  await page.goto("/host/account");
  const device = page.getByRole("region", { name: "この端末" });
  await expect(device.getByRole("group", { name: "ホーム画面に追加" })).toHaveText("この端末ではアプリとして使っています。");
  await page.goto("/host/menu");
  await page.getByRole("button", { name: "ログアウト" }).click();
  await page.waitForURL(/\/host\/launch$/);
  await expect(loginLink(page)).toHaveAttribute("href", "/host/auth/login?surface=app");
});

test("アカウント shows the NIHO profile before notifications and this device", async ({ page }) => {
  await page.goto("/host/auth/mock-login");
  await page.waitForURL(/\/host\/bookings$/);
  await page.goto("/host/account");
  await expect(page.getByRole("link", { name: "NIHO アカウントを管理" })).toHaveAttribute("href", "https://niho.life/account");
  const headings = await page.locator("main").getByRole("heading", { level: 2 }).allTextContents();
  expect(headings.indexOf("通知の届け先")).toBeGreaterThanOrEqual(0);
  expect(headings.indexOf("この端末")).toBeGreaterThan(headings.indexOf("通知の届け先"));
  await expect(page.getByRole("region", { name: "この端末" }).getByRole("group", { name: "ホーム画面に追加" })).not.toBeEmpty();
});

test("/host/launch has no WCAG 2.2 AA violations, in a browser and inside the app", async ({ page }) => {
  for (const app of [false, true]) {
    if (app) await insideTheApp(page);
    await page.goto("/host/launch");
    await expect(loginLink(page)).toHaveAttribute("href", app ? "/host/auth/login?surface=app" : "/host/auth/login");
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(results.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  }
});

// Push (#177 P2) in the preview: HOST_PUSH_ENABLED=true on this server; mock mode checks and answers, never stores or sends.
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const pushRow = (page: Page) => page.getByRole("region", { name: "通知の届け先", exact: true }).getByRole("group", { name: "この端末のプッシュ通知" });

/** A stand-in for the browser's Notification and PushManager; the subscription survives reloads in sessionStorage. */
async function stubPush(page: Page) {
  await page.addInitScript(() => {
    const KEY = "e2e-push-subscription";
    let permission: NotificationPermission = sessionStorage.getItem(KEY) ? "granted" : "default";
    const subscription = (key: number[]) => ({
      endpoint: "https://fcm.googleapis.com/fcm/send/e2e-device",
      options: { applicationServerKey: new Uint8Array(key).buffer, userVisibleOnly: true },
      toJSON: () => ({ endpoint: "https://fcm.googleapis.com/fcm/send/e2e-device", expirationTime: null, keys: { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" } }),
      unsubscribe: async () => {
        if (sessionStorage.getItem("e2e-push-unsubscribe-fails") === "1") throw new Error("unsubscribe unavailable");
        sessionStorage.removeItem(KEY);
        return true;
      },
    });
    const stored = () => {
      const raw = sessionStorage.getItem(KEY);
      return raw ? subscription(JSON.parse(raw) as number[]) : null;
    };
    class StubNotification {
      static get permission() { return permission; }
      static async requestPermission() { permission = "granted"; return permission; }
    }
    Object.defineProperty(window, "Notification", { configurable: true, writable: true, value: StubNotification });
    if (!("PushManager" in window)) Object.defineProperty(window, "PushManager", { configurable: true, value: function PushManager() {} });
    const manager = {
      getSubscription: async () => stored(),
      subscribe: async (options: { applicationServerKey: Uint8Array }) => {
        sessionStorage.setItem(KEY, JSON.stringify(Array.from(new Uint8Array(options.applicationServerKey))));
        return stored();
      },
    };
    Object.defineProperty(ServiceWorkerRegistration.prototype, "pushManager", { configurable: true, get: () => manager });
  });
}

function pushCalls(page: Page): string[] {
  const calls: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/host/api/push-subscriptions")) calls.push(`${request.method()} ${url.pathname}`);
  });
  return calls;
}

test.describe("通知 on an iPhone's browser tab", () => {
  test.use({ userAgent: IPHONE });

  test("points to the home-screen app instead of asking", async ({ page }) => {
    await page.goto("/host/auth/mock-login");
    await page.waitForURL(/\/host\/bookings$/);
    await page.goto("/host/account");
    await expect(pushRow(page)).toHaveText("ホーム画面に追加すると使えます。");
    await expect(page.getByRole("region", { name: "通知の届け先", exact: true })).toContainText("ロック画面には体験名・日時・人数だけを表示します。");
  });
});

test("通知 inside the app: on, checked again after a reload, a test, and off, each through the BFF", async ({ page }) => {
  await insideTheApp(page);
  await stubPush(page);
  const calls = pushCalls(page);
  await page.goto("/host/auth/mock-login?surface=app");
  await page.waitForURL(/\/host\/bookings$/);
  await page.goto("/host/account");

  const row = pushRow(page);
  await row.getByRole("switch", { checked: false }).click();
  await expect(row.getByRole("switch")).toBeChecked();
  expect(calls).toEqual(["POST /host/api/push-subscriptions"]);

  // On every visit the server says whether this device is still the host's.
  await page.reload();
  await expect(row.getByRole("switch")).toBeChecked();
  expect(calls.at(-1)).toBe("POST /host/api/push-subscriptions/status");

  await row.getByRole("button", { name: "テスト通知を送る" }).click();
  await expect(page.getByText("プレビューでは通知を送りません。")).toBeVisible();
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);

  await row.getByRole("switch", { checked: true }).click();
  await expect(row.getByRole("switch", { checked: false })).toBeVisible();
  expect(calls).toEqual(["POST /host/api/push-subscriptions", "POST /host/api/push-subscriptions/status", "POST /host/api/push-subscriptions/test", "DELETE /host/api/push-subscriptions"]);
});

test("VAPID 鍵が変わった端末はオンと表示せず、再登録できる", async ({ page }) => {
  await insideTheApp(page);
  await stubPush(page);
  await page.goto("/host/auth/mock-login?surface=app");
  await page.waitForURL(/\/host\/bookings$/);
  await page.goto("/host/account");
  const row = pushRow(page);
  await row.getByRole("switch", { checked: false }).click();
  await expect(row.getByRole("switch")).toBeChecked();

  await page.evaluate(() => sessionStorage.setItem("e2e-push-subscription", JSON.stringify([1, 2, 3])));
  await page.reload();
  await expect(row.getByRole("switch", { checked: false })).toBeVisible();
  await expect(page.getByText("通知の設定が新しくなりました。もう一度オンにしてください。")).toBeVisible();
  await expect(row).not.toContainText("この端末に通知が届きます");

  await row.getByRole("switch", { checked: false }).click();
  await expect(row.getByRole("switch")).toBeChecked();
});

test("ブラウザとサーバーの解除が両方失敗したらオンを維持して再試行を案内する", async ({ page }) => {
  await insideTheApp(page);
  await stubPush(page);
  await page.goto("/host/auth/mock-login?surface=app");
  await page.waitForURL(/\/host\/bookings$/);
  await page.goto("/host/account");
  const row = pushRow(page);
  await row.getByRole("switch", { checked: false }).click();
  await expect(row.getByRole("switch")).toBeChecked();

  await page.evaluate(() => sessionStorage.setItem("e2e-push-unsubscribe-fails", "1"));
  const url = "**/host/api/push-subscriptions";
  await page.route(url, (route) => route.request().method() === "DELETE"
    ? route.fulfill({ status: 503, contentType: "application/json", body: '{"error":"unavailable"}' })
    : route.continue());
  await row.getByRole("switch", { checked: true }).click();
  await expect(row.getByRole("switch")).toBeChecked();
  await expect(page.getByText("通知を止められませんでした。もう一度お試しください。")).toBeVisible();
  await expect(row.getByRole("switch", { checked: false })).toHaveCount(0);

  await page.evaluate(() => sessionStorage.removeItem("e2e-push-unsubscribe-fails"));
  await page.unroute(url);
  await row.getByRole("switch", { checked: true }).click();
  await expect(row.getByRole("switch", { checked: false })).toBeVisible();
});

test("状態確認が失敗した場合は通知をオフと断定しない", async ({ page }) => {
  await insideTheApp(page);
  await stubPush(page);
  await page.goto("/host/auth/mock-login?surface=app");
  await page.waitForURL(/\/host\/bookings$/);
  await page.goto("/host/account");
  const row = pushRow(page);
  await row.getByRole("switch", { checked: false }).click();
  await expect(row.getByRole("switch")).toBeChecked();

  await page.route("**/host/api/push-subscriptions/status", (route) => route.fulfill({ status: 503, contentType: "application/json", body: '{"error":"unavailable"}' }));
  await page.reload();
  await expect(row).toContainText("通知の状態を確認できません。");
  await expect(page.getByText("通知の状態を確認できません。通信を確認してページを再読み込みしてください。")).toBeVisible();
  await expect(row.getByRole("switch", { checked: false })).toHaveCount(0);
  await expect(row.getByRole("switch", { checked: true })).toHaveCount(0);
});
