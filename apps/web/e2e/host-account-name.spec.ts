import { expect, test, type Page } from "@playwright/test";

// The NIHO account's name and face on the host screens (#859), on synthetic data. Runs against the host server
// (HOST_CONSOLE_ENABLED=true, mock mode; see playwright.config.ts). The synthetic session carries a name and no photo; the states without a name,
// with a photo that cannot be read, and the person's own profile are the unit tests' (account-display*.test.ts, AccountAvatar.test.ts).

const NAME = "サンプル ホスト";

async function signIn(page: Page, query = "") {
  await page.goto(`/host/auth/mock-login${query}`);
  await page.waitForURL(/\/host\/(bookings|experiences|calendar|menu)(\?|$)/);
}

test("メニューとアカウントは、NIHO の名前を1度だけ書き、「アカウント」を名前にしない", async ({ page }) => {
  await signIn(page);
  await page.goto("/host/menu");
  const row = page.getByRole("region", { name: "あなた" }).getByRole("link", { name: /アカウント$/ });
  // The name is the label and アカウント the small word under it: one each, never アカウント twice.
  await expect(row).toContainText(NAME);
  expect((await row.innerText()).split("\n").filter((line) => line.trim() === "アカウント")).toHaveLength(1);
  // The face is the initial of the name, never ア.
  await expect(row.locator('[aria-hidden="true"]').first()).toHaveText("サ");

  await page.goto("/host/account");
  const account = page.getByRole("main");
  await expect(account.getByText(NAME, { exact: true })).toBeVisible();
  await expect(account.getByRole("link", { name: "NIHO アカウントを管理" })).toBeVisible();
});

test("PC のヘッダーのメニューも、同じ名前と顔を出す", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "host-desktop", "The header menu is from md; the phones have メニュー.");
  await signIn(page);
  await page.goto("/host/home");
  await page.getByRole("banner").locator("summary:visible").click();
  const row = page.getByRole("banner").getByRole("link", { name: /アカウント$/ });
  await expect(row).toHaveAttribute("href", /\/host\/account/);
  await expect(row).toContainText(NAME);
  await expect(row.locator('[aria-hidden="true"]').first()).toHaveText("サ");
});
