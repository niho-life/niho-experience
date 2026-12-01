import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { build } from "vite";

// The shared panel (#837) with a real browser and no server: the column, the sheet and the move between them.
const ORIGIN = "https://side-panel.example.test";
const WIDE = { width: 1280, height: 800 };
const NARROW = { width: 800, height: 900 };
let bundle: string;
test.beforeAll(async () => {
  const result = await build({
    configFile: false, envDir: false, logLevel: "error",
    root: fileURLToPath(new URL("..", import.meta.url)),
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
    define: { "process.env.NODE_ENV": JSON.stringify("development") },
    build: { lib: { entry: fileURLToPath(new URL("./fixtures/host-side-panel-client.tsx", import.meta.url)), name: "HostSidePanelTest", formats: ["iife"] }, write: false, minify: false },
  });
  const outputs = Array.isArray(result) ? result : "output" in result ? [result] : [];
  const chunk = outputs.flatMap((output) => output.output).find((output) => output.type === "chunk");
  if (!chunk) throw new Error("Synthetic side panel client was not built");
  bundle = chunk.code;
});

async function mount(page: Page, size: { width: number; height: number }, persistent = false) {
  await page.setViewportSize(size);
  await page.route(`${ORIGIN}/`, (route) => route.fulfill({ contentType: "text/html", body: '<!doctype html><meta charset="utf-8"><div id="root"></div>' }));
  await page.goto(`${ORIGIN}/`);
  await page.evaluate(() => Object.defineProperty(globalThis, "process", { value: { env: { NODE_ENV: "development" } } }));
  await page.addScriptTag({ content: bundle });
  await page.evaluate((value) => window.mountHostSidePanel(value), persistent);
}

const column = (page: Page) => page.getByRole("complementary", { name: "Hannah Kim" });
const sheet = (page: Page) => page.getByRole("dialog", { name: "Hannah Kim" });

test("turning the screen keeps what the panel's children hold, both ways", async ({ page }) => {
  await mount(page, WIDE);
  await page.getByRole("button", { name: "開く" }).click();
  await expect(column(page)).toBeVisible();
  await page.getByRole("button", { name: "数える 0" }).click();
  await page.getByRole("textbox", { name: "メモ" }).fill("消えない");

  await page.setViewportSize(NARROW);
  await expect(sheet(page)).toBeVisible();
  await expect(column(page)).toHaveCount(0);
  await expect(sheet(page).getByRole("button", { name: "数える 1" })).toBeVisible();
  await expect(sheet(page).getByRole("textbox", { name: "メモ" })).toHaveValue("消えない");
  await sheet(page).getByRole("button", { name: "数える 1" }).click();

  await page.setViewportSize(WIDE);
  await expect(column(page).getByRole("button", { name: "数える 2" })).toBeVisible();
  await expect(column(page).getByRole("textbox", { name: "メモ" })).toHaveValue("消えない");
});

test("the column takes focus, closes on Escape from inside, and gives focus back", async ({ page }) => {
  await mount(page, WIDE);
  await page.getByRole("button", { name: "開く" }).click();
  await expect(page.getByRole("heading", { name: "Hannah Kim" })).toBeFocused();
  await page.getByRole("textbox", { name: "メモ" }).focus();
  await page.keyboard.press("Escape");
  await expect(column(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "開く" })).toBeFocused();
});

test("while blocked it stays open and says why", async ({ page }) => {
  await mount(page, WIDE);
  await page.getByRole("button", { name: "開く" }).click();
  await page.getByRole("button", { name: "止める" }).click();
  await expect(column(page).getByRole("status")).toHaveText("保存中です");
  await expect(column(page).getByRole("button", { name: "閉じる" })).toBeDisabled();
  await page.getByRole("textbox", { name: "メモ" }).focus();
  await page.keyboard.press("Escape");
  await expect(column(page)).toBeVisible();
});

test("a persistent column is there from the start, takes no focus and has no close button", async ({ page }) => {
  await mount(page, WIDE, true);
  await expect(column(page).getByRole("button", { name: "数える 0" })).toBeVisible();
  await expect(column(page).getByRole("button", { name: "閉じる" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Hannah Kim" })).not.toBeFocused();
  // Below lg it is a sheet that opens on demand.
  await page.setViewportSize(NARROW);
  await expect(sheet(page)).toHaveCount(0);
  await page.getByRole("button", { name: "開く" }).click();
  await expect(sheet(page)).toBeVisible();
});
