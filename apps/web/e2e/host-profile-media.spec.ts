import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { build } from "vite";
import { ORIGIN, createMock, mediaAsset } from "./fixtures/host-profile-mock";

// The host's one image (#835): the logo for a business, the face for a person, chosen from the kind, uploaded as soon as it is picked.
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
      lib: { entry: fileURLToPath(new URL("./fixtures/host-settings-client.tsx", import.meta.url)), name: "HostProfileMediaTest", formats: ["iife"] },
      write: false, minify: false,
    },
  });
  const outputs = Array.isArray(result) ? result : "output" in result ? [result] : [];
  const chunk = outputs.flatMap((output) => output.output).find((output) => output.type === "chunk");
  if (!chunk) throw new Error("Host profile client was not built");
  bundle = chunk.code;
});

const FILE = { name: "logo.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64") };
const decode = (value: string) => Buffer.from(value.replaceAll("-", "+").replaceAll("_", "/"), "base64").toString("utf8");

async function mount(page: Page, kind: "PERSON" | "BUSINESS", assets: Parameters<typeof createMock>[1]) {
  const errors: string[] = [];
  const messages: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error" && !message.text().includes("Failed to load resource")) messages.push(message.text()); });
  const mock = createMock(page, { ...assets, name: { providerKind: kind, publicDisplayNameEn: "Midoridani" } });
  await page.route(`${ORIGIN}/`, (route) => route.fulfill({ contentType: "text/html", body: '<!doctype html><meta charset="utf-8"><div id="root"></div>' }));
  await mock.install();
  await page.goto(`${ORIGIN}/`);
  await page.evaluate(() => Object.defineProperty(globalThis, "process", { value: { env: { NODE_ENV: "development" } } }));
  await page.addScriptTag({ content: bundle });
  await page.evaluate((selected) => window.mountHostProfile({ editable: true, kind: selected }), kind);
  return { mock, errors, messages };
}

test("団体はロゴを選ぶとすぐ追加され、権利の確認・説明・クレジットの入力は無く、もう一方の画像は外れる", async ({ page }) => {
  const { mock, errors, messages } = await mount(page, "BUSINESS", { assets: [mediaAsset("old-face", "PROVIDER_PHOTO")] });
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  // The only image there is, the face, is shown until a logo is chosen.
  await expect(page.getByRole("img", { name: "説明" })).toBeVisible();
  await page.getByRole("button", { name: "ロゴを編集" }).click();
  const dialog = page.getByRole("dialog", { name: "ロゴを編集" });
  await expect(dialog.getByText("掲載してよい画像だけを使ってください。選ぶとすぐに体験ページに反映されます。")).toBeVisible();
  await expect(dialog.getByRole("textbox")).toHaveCount(0);
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await page.locator('input[type="file"]').setInputFiles(FILE);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "保存しました。体験ページに反映されました" })).toBeVisible();

  const [headers] = mock.uploads;
  expect(headers).toMatchObject({
    "content-type": "image/png", "x-experience-photo-rights-confirmed": "true", "x-experience-media-placement": "BUSINESS_LOGO", "x-experience-provider-media-version": "1",
  });
  expect(headers).not.toHaveProperty("x-experience-photo-credit-utf8-base64url");
  expect(decode(headers!["x-experience-photo-alt-text-ja-utf8-base64url"]!)).toBe("合成のホストのロゴ");
  expect(decode(headers!["x-experience-photo-alt-text-utf8-base64url"]!)).toBe("Logo of Midoridani");
  // The face goes, with the version the upload made.
  expect(mock.bodies["DELETE provider-media/old-face"]).toEqual([{ version: 2 }]);
  expect(mock.state.media.assets.map((asset) => asset.placement)).toEqual(["BUSINESS_LOGO"]);
  expect(errors).toEqual([]);
  expect(messages).toEqual([]);
});

test("掲載名が未登録でもロゴを選べて、失敗したら同じ画像をもう一度送れる。名前を変えると読み上げ用の文も変わる", async ({ page }) => {
  const { mock, errors } = await mount(page, "BUSINESS", {});
  mock.state.name = { version: 0, publicDisplayName: null, publicDisplayNameEn: null, providerKind: null };
  mock.state.fail["POST provider-media/upload"] = 409;
  await page.evaluate(() => window.mountHostProfile({ editable: true, kind: null }));
  await page.getByRole("button", { name: "ロゴを追加" }).click();
  const dialog = page.getByRole("dialog", { name: "ロゴを追加" });
  await page.locator('input[type="file"]').setInputFiles(FILE);
  await expect(dialog.getByRole("alert")).toContainText("別の画面で内容が変わりました");
  await dialog.getByRole("button", { name: "同じ画像をもう一度送る" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(decode(mock.uploads.at(-1)!["x-experience-photo-alt-text-ja-utf8-base64url"]!)).toBe("合成のホストのロゴ");

  mock.state.media.assets = mock.state.media.assets.map((asset) => ({ ...asset, altTextJa: "合成のホストのロゴ", altText: "Logo of 合成のホスト" }));
  await page.evaluate(() => window.mountHostProfile({ editable: true, kind: "BUSINESS" }));
  await page.getByRole("button", { name: "名前を編集" }).click();
  const name = page.getByRole("dialog", { name: "名前と種別" });
  await name.getByRole("textbox", { name: "日本語" }).fill("新しい名前");
  await name.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => mock.bodies["PUT provider-media"]?.length).toBe(1);
  expect(mock.bodies["PUT provider-media"]?.[0]).toMatchObject({ media: [{ altTextJa: "新しい名前のロゴ", altText: "Logo of 新しい名前" }] });
  expect(errors).toEqual([]);
});

test("個人は顔写真を選ぶ。削除は登録済みの画像をすべて外す。10MBを超える写真は送らない", async ({ page }) => {
  const { mock, errors } = await mount(page, "PERSON", { assets: [mediaAsset("face", "PROVIDER_PHOTO"), mediaAsset("logo", "BUSINESS_LOGO")] });
  await page.getByRole("button", { name: "写真を編集" }).click();
  const dialog = page.getByRole("dialog", { name: "写真を編集" });
  await page.locator('input[type="file"]').setInputFiles({ name: "big.png", mimeType: "image/png", buffer: Buffer.alloc(10 * 1024 * 1024 + 1) });
  await expect(dialog.getByRole("alert")).toContainText("10MB までの写真を選んでください。");
  expect(mock.uploads).toHaveLength(0);
  await page.locator('input[type="file"]').setInputFiles(FILE);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(mock.uploads[0]).toMatchObject({ "x-experience-media-placement": "PROVIDER_PHOTO" });
  expect(mock.state.media.assets.map((asset) => asset.placement)).toEqual(["PROVIDER_PHOTO"]);

  await page.getByRole("button", { name: "写真を編集" }).click();
  await page.getByRole("dialog", { name: "写真を編集" }).getByRole("button", { name: "削除", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(mock.state.media.assets).toEqual([]);
  await expect(page.getByRole("status").filter({ hasText: "削除しました" })).toBeVisible();
  await expect(page.getByRole("button", { name: "写真を追加" })).toBeVisible();
  expect(errors).toEqual([]);
});
