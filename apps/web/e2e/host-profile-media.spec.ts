import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { build } from "vite";

const ORIGIN = "https://profile.example.test";
let bundle: string;
test.beforeAll(async () => {
  const result = await build({
    configFile: false, envDir: false, logLevel: "error",
    root: fileURLToPath(new URL("..", import.meta.url)),
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)), "next/image": fileURLToPath(new URL("./fixtures/next-image.tsx", import.meta.url)) } },
    define: { "process.env.NODE_ENV": JSON.stringify("development") },
    build: {
      lib: { entry: fileURLToPath(new URL("./fixtures/host-provider-media-client.tsx", import.meta.url)), name: "HostProviderMediaTest", formats: ["iife"] },
      write: false, minify: false,
    },
  });
  const outputs = Array.isArray(result) ? result : "output" in result ? [result] : [];
  const chunk = outputs.flatMap((output) => output.output).find((output) => output.type === "chunk");
  if (!chunk) throw new Error("Host profile media client was not built");
  bundle = chunk.code;
});

type Asset = { id: string; placement: "PROVIDER_PHOTO" | "BUSINESS_LOGO"; width: number; height: number; byteSize: number; altText: string; altTextJa: string; publicCredit: string | null; previewUrl: string };
type Collection = { version: number; assets: Asset[] };
const providerId = "synthetic-provider";
const asset = (version: number, altText = "Synthetic logo", altTextJa = "合成のロゴ"): Asset => ({
  id: "asset-synthetic", placement: "BUSINESS_LOGO", width: 240, height: 120, byteSize: 42,
  altText, altTextJa, publicCredit: null, previewUrl: `/host/api/provider-media/asset-synthetic?providerId=${providerId}`,
});

async function mount(page: Page, initial: Collection) {
  const collectionUrl = `${ORIGIN}/host/api/provider-media?providerId=${providerId}`;
  const uploadUrl = `${ORIGIN}/host/api/provider-media/upload?providerId=${providerId}`;
  let current = structuredClone(initial);
  const saves: Array<Record<string, unknown>> = [];
  const uploads: Array<{ headers: Record<string, string>; body: string }> = [];
  const deletes: Array<Record<string, unknown>> = [];
  await page.route(`${ORIGIN}/`, (route) => route.fulfill({ contentType: "text/html", body: '<!doctype html><meta charset="utf-8"><div id="root"></div>' }));
  await page.route(collectionUrl, async (route) => {
    const method = route.request().method();
    if (method === "GET") return route.fulfill({ json: { providerMedia: current } });
    if (method === "PUT") {
      const body = route.request().postDataJSON() as { version: number; media: Array<Pick<Asset, "id" | "placement" | "altText" | "altTextJa" | "publicCredit">> };
      saves.push(body);
      current = { version: current.version + 1, assets: body.media.map((item) => ({ ...asset(current.version, item.altText, item.altTextJa), ...item })) };
      return route.fulfill({ json: { providerMedia: current } });
    }
    return route.fulfill({ status: 404, json: { error: "not_found" } });
  });
  await page.route(uploadUrl, async (route) => {
    const request = route.request();
    uploads.push({ headers: request.headers(), body: request.postDataBuffer()?.toString("base64") ?? "" });
    const headers = request.headers();
    const decode = (value: string) => Buffer.from(value.replaceAll("-", "+").replaceAll("_", "/"), "base64").toString("utf8");
    current = { version: current.version + 1, assets: [asset(current.version + 1, decode(headers["x-experience-photo-alt-text-utf8-base64url"] ?? ""), decode(headers["x-experience-photo-alt-text-ja-utf8-base64url"] ?? ""))] };
    return route.fulfill({ status: 201, json: { providerMedia: current } });
  });
  await page.route(`${ORIGIN}/host/api/provider-media/asset-synthetic?providerId=${providerId}`, async (route) => {
    if (route.request().method() !== "DELETE") return route.fulfill({ status: 404, json: {} });
    deletes.push(route.request().postDataJSON() as Record<string, unknown>);
    current = { version: current.version + 1, assets: [] };
    return route.fulfill({ json: { providerMedia: current } });
  });
  await page.goto(`${ORIGIN}/`);
  await page.evaluate(() => Object.defineProperty(globalThis, "process", { value: { env: { NODE_ENV: "development" } } }));
  await page.addScriptTag({ content: bundle });
  await page.evaluate((selectedProviderId) => window.mountHostProviderMedia(selectedProviderId), providerId);
  return { saves, uploads, deletes };
}

test("ホストのプロフィールから共通写真・ロゴを権利確認つきで追加し、説明を編集して削除できる", async ({ page }) => {
  const { saves, uploads, deletes } = await mount(page, { version: 1, assets: [] });
  await expect(page.getByRole("heading", { name: "ホストの写真・ロゴ" })).toBeVisible();
  await expect(page.getByText("このホストの公開中のすべての体験に共通で反映されます")).toBeVisible();

  const upload = page.getByRole("button", { name: "ホストのロゴを追加・差し替え" });
  await expect(upload).toBeDisabled();
  await page.getByRole("textbox", { name: "英語の説明", exact: true }).fill("NIHO community logo");
  await page.getByRole("textbox", { name: "日本語の説明", exact: true }).fill("NIHOコミュニティのロゴ");
  await page.getByLabel("端末から選ぶ").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: Buffer.from("synthetic image") });
  const rights = page.getByRole("checkbox", { name: /この画像を「ホストのロゴ」/ });
  await expect(rights).toBeEnabled();
  await expect(upload).toBeDisabled();
  await rights.check();
  await expect(upload).toBeEnabled();
  await upload.click();
  await expect(page.getByText("ホストのロゴを保存しました。公開中のすべての体験に反映されます。")).toBeVisible();
  expect(uploads).toHaveLength(1);
  expect(uploads[0]!.headers).toMatchObject({
    "x-experience-photo-rights-confirmed": "true",
    "x-experience-media-placement": "BUSINESS_LOGO",
    "x-experience-provider-media-version": "1",
    "x-experience-photo-alt-text-utf8-base64url": "TklITyBjb21tdW5pdHkgbG9nbw",
  });
  await expect(page.getByRole("img", { name: "NIHOコミュニティのロゴ" })).toBeVisible();

  await page.getByRole("textbox", { name: "日本語の説明", exact: true }).first().fill("NIHOのロゴ");
  await page.getByRole("button", { name: "説明を保存" }).click();
  await expect(page.getByRole("status").filter({ hasText: "プロフィール画像の説明を保存しました" })).toBeVisible();
  expect(saves).toEqual([{ version: 2, media: [{ id: "asset-synthetic", placement: "BUSINESS_LOGO", altText: "NIHO community logo", altTextJa: "NIHOのロゴ", publicCredit: null }] }]);

  page.on("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "すべての体験から削除" }).click();
  await expect(page.getByText("プロフィール画像を削除しました")).toBeVisible();
  expect(deletes).toEqual([{ version: 3 }]);
  await expect(page.getByText("ホストの写真・ロゴはまだ設定されていません。", { exact: true })).toBeVisible();
});
