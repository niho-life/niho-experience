import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { build } from "vite";

/**
 * 登録フォームが書き残した入力を、画面を開き直したあとに元へ戻す（#890）。ブラウザだけの確認：ページが送るサーバーの描き出しを #root に置き、
 * ブラウザがそれを引き継ぐ（hydrate）順序で動かす。引き継ぐ最初の描き出しは入力が空で、そのあと、このタブに残してあった入力が入る。
 * 開いた直後に初期値を書いて、残してあった入力を消してはいけない。
 */
const ORIGIN = "https://registration.example.test";
const KEY = "niho-host-registration-draft";
const SUBJECT = "n.0123456789abcdef0123456789abcdef";
const props = { accountName: "合成 花子", nihoDisplayName: "合成 花子", nihoNotificationEmail: "hanako@example.test", termsVersion: "host-registration-test", mode: "niho" as const, quitHref: "/host", subject: SUBJECT };
const kept = (owner: string) => JSON.stringify({ v: 1, k: "BUSINESS", n: "残してあった屋号", e: "", m: "kept@example.test", a: owner });

let bundle: string;

test.beforeAll(async () => {
  const result = await build({
    configFile: false, envDir: false, logLevel: "error",
    root: fileURLToPath(new URL("..", import.meta.url)),
    resolve: { alias: [
      { find: "@/host/actions", replacement: fileURLToPath(new URL("./fixtures/host-registration-actions.ts", import.meta.url)) },
      { find: "@", replacement: fileURLToPath(new URL("../src", import.meta.url)) },
    ] },
    define: { "process.env.NODE_ENV": JSON.stringify("development") },
    build: {
      lib: { entry: fileURLToPath(new URL("./fixtures/host-registration-client.tsx", import.meta.url)), name: "HostRegistrationTest", formats: ["iife"] },
      write: false, minify: false,
    },
  });
  const outputs = Array.isArray(result) ? result : "output" in result ? [result] : [];
  const chunk = outputs.flatMap((output) => output.output).find((output) => output.type === "chunk");
  if (!chunk) throw new Error("Synthetic registration client was not built");
  bundle = chunk.code;
});

async function openWithServerMarkup(page: Page, stored: string | null) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  await page.route(`${ORIGIN}/`, (route) => route.fulfill({ contentType: "text/html", body: '<!doctype html><meta charset="utf-8"><div id="root"></div>' }));
  await page.goto(`${ORIGIN}/`);
  await page.evaluate(() => Object.defineProperty(globalThis, "process", { value: { env: { NODE_ENV: "development" } } }));
  await page.addScriptTag({ content: bundle });
  await page.evaluate(({ key, value }) => { if (value === null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, value); }, { key: KEY, value: stored });
  // The page's server markup first, then the browser takes it over.
  await page.evaluate((p) => { document.getElementById("root")!.innerHTML = window.renderRegistration(p); }, props);
  await page.evaluate((p) => window.hydrateRegistration(p), props);
  return errors;
}

// 欄は name で選ぶ（見出しの言葉が変わっても、この確認は変わらない）。
const nameField = (page: Page) => page.locator('input[name="publicDisplayName"]');
const emailField = (page: Page) => page.locator('input[name="notificationEmail"]');

test("引き継いだあと、このタブに残してあった入力が戻り、保存してあった入力は消えない", async ({ page }) => {
  const errors = await openWithServerMarkup(page, kept(SUBJECT));
  await expect(nameField(page)).toHaveValue("残してあった屋号");
  await expect(emailField(page)).toHaveValue("kept@example.test");
  await expect(page.locator('input[name="providerKind"][value="BUSINESS"]')).toBeChecked();
  // 開いただけでは、初期値で書き換えない。
  expect(await page.evaluate((key) => sessionStorage.getItem(key), KEY)).toBe(kept(SUBJECT));
  // 規約への同意は残さない。
  await expect(page.locator('input[type="checkbox"]')).not.toBeChecked();
  expect(errors).toEqual([]);
});

test("残してあるものが無ければ初期値のまま、開いただけでは何も書かない。書き換えると、そのときに残る", async ({ page }) => {
  const errors = await openWithServerMarkup(page, null);
  await expect(nameField(page)).toHaveValue("合成 花子");
  await expect(emailField(page)).toHaveValue("hanako@example.test");
  expect(await page.evaluate((key) => sessionStorage.getItem(key), KEY)).toBeNull();
  await emailField(page).fill("edited@example.test");
  const written = JSON.parse(await page.evaluate((key) => sessionStorage.getItem(key)!, KEY));
  expect(written).toMatchObject({ v: 1, k: "PERSON", n: "合成 花子", m: "edited@example.test", a: SUBJECT });
  expect(errors).toEqual([]);
});

test("別の人の印の入力は戻さず、そのまま消さない（同名のアカウントでも、サーバーが渡した印で分ける）", async ({ page }) => {
  const other = kept("n.ffffffffffffffffffffffffffffffff");
  const errors = await openWithServerMarkup(page, other);
  await expect(nameField(page)).toHaveValue("合成 花子");
  await expect(emailField(page)).toHaveValue("hanako@example.test");
  expect(await page.evaluate((key) => sessionStorage.getItem(key), KEY)).toBe(other);
  expect(errors).toEqual([]);
});
