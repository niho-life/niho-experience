import { expect, test } from "@playwright/test";

test("設定の独立した画面から同じ提供者の一覧へ戻れる", async ({ page }) => {
  await page.goto("/host/auth/mock-login");
  await page.waitForURL(/\/host\/(bookings|experiences|calendar|menu)/);
  const providerId = "sample-provider-kitchen";
  for (const path of [
    `/host/profile?providerId=${providerId}`,
    `/host/seller?providerId=${providerId}`,
    `/host/support?hostKind=EXPERIENCE_PROVIDER&hostId=${providerId}`,
  ]) {
    await page.goto(path);
    const back = page.getByRole("link", { name: "設定へ戻る", exact: true });
    await expect(back).toBeVisible();
    await expect(back).toHaveAttribute("href", `/host/settings?providerId=${providerId}`);
    await back.click();
    await expect(page.getByRole("heading", { level: 1, name: "設定", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2 })).toHaveText(["旅行者に見せる", "お金", "運営"]);
  }
});

test("旧設定のブックマークは提供者・追加query・hashを保って項目を開く", async ({ page }) => {
  await page.goto("/host/auth/mock-login");
  await page.waitForURL(/\/host\/(bookings|experiences|calendar|menu)/);
  await page.goto("/host/settings?providerId=sample-provider-kitchen&from=bookmark#settings-notification");
  await page.waitForURL((url) => url.searchParams.get("section") === "notifications");
  const url = new URL(page.url());
  expect(url.searchParams.get("providerId")).toBe("sample-provider-kitchen");
  expect(url.searchParams.get("from")).toBe("bookmark");
  expect(url.hash).toBe("#settings-notification");
  await expect(page.getByRole("heading", { level: 1, name: "通知設定", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "通知設定", exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "掲載名", exact: true })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "カレンダー", exact: true })).toHaveCount(0);
});

test("旧設定の「ログイン情報」「この端末」「チーム」「集合案内」の入口は新しい画面へ着く", async ({ page }) => {
  await page.goto("/host/auth/mock-login");
  await page.waitForURL(/\/host\/(bookings|experiences|calendar|menu)/);
  await page.goto("/host/settings?providerId=sample-provider-kitchen#settings-account");
  await expect(page).toHaveURL(/\/host\/account\?providerId=sample-provider-kitchen$/);
  await expect(page.getByRole("heading", { level: 1, name: "アカウント" })).toBeVisible();
  await page.goto("/host/settings?providerId=sample-provider-kitchen#settings-device");
  await expect(page).toHaveURL(/\/host\/account\?providerId=sample-provider-kitchen#account-device$/);
  await page.goto("/host/settings?providerId=sample-provider-kitchen#settings-team");
  await expect(page).toHaveURL(/\/host\/members\?providerId=sample-provider-kitchen$/);
  await expect(page.getByRole("heading", { level: 1, name: "メンバー" })).toBeVisible();
  await page.goto("/host/settings?providerId=sample-provider-kitchen#settings-meeting");
  await expect(page).toHaveURL(/\/host\/experiences\?providerId=sample-provider-kitchen$/);
  await expect(page.getByRole("heading", { level: 1, name: "体験", exact: true })).toBeVisible();
});

test("OWNERは設定の運営からメンバーを開き、設定へ戻れる", async ({ page }, testInfo) => {
  await page.goto("/host/auth/mock-login");
  await page.waitForURL(/\/host\/(bookings|experiences|calendar|menu)/);
  await page.goto("/host/settings?providerId=sample-provider-kitchen");
  await page.getByRole("link", { name: /^メンバー/ }).click();
  await expect(page).toHaveURL(/\/host\/members\?providerId=sample-provider-kitchen$/);
  if (testInfo.project.name === "host-desktop") {
    // PC: 設定 is in the header's menu (#837); it says where the person is.
    const banner = page.getByRole("banner");
    await banner.locator("summary:visible").click();
    await expect(banner.getByRole("link", { name: "設定", exact: true })).toHaveAttribute("aria-current", "page");
  } else {
    const back = page.getByRole("link", { name: "設定へ戻る", exact: true });
    await expect(back).toHaveAttribute("href", "/host/settings?providerId=sample-provider-kitchen");
    await back.click();
    await expect(page.getByRole("heading", { level: 1, name: "設定", exact: true })).toBeVisible();
  }
});

test("項目別の設定は必要なパネルだけを開き、未保存の入力を守る", async ({ page }) => {
  await page.goto("/host/auth/mock-login");
  await page.waitForURL(/\/host\/(bookings|experiences|calendar|menu)/);
  await page.goto("/host/settings?providerId=sample-provider-kitchen");
  await page.getByRole("link", { name: /^通知設定/ }).click();
  const review = page.getByRole("switch", { name: "新しいレビュー", exact: true });
  await expect(review).toBeVisible();
  await expect(page.getByRole("textbox", { name: "掲載名" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "カレンダー", exact: true })).toHaveCount(0);
  await review.uncheck();
  await page.getByRole("navigation", { name: "パンくずリスト" }).getByRole("link", { name: "設定", exact: true }).click();
  const leave = page.getByRole("dialog", { name: "保存していない変更があります", exact: true });
  await expect(leave).toBeVisible();
  await leave.getByRole("button", { name: "編集を続ける", exact: true }).click();
  await expect(review).not.toBeChecked();
  await page.goBack();
  await expect(leave).toBeVisible();
  await leave.getByRole("button", { name: "編集を続ける", exact: true }).click();
  await expect(review).not.toBeChecked();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "保存しました" })).toBeVisible();
  await page.getByRole("navigation", { name: "パンくずリスト" }).getByRole("link", { name: "設定", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "設定", exact: true })).toBeVisible();
});

test("通知だけを開いた画面でも保存でき、他項目の非表示入力に妨げられない", async ({ page }) => {
  await page.goto("/host/auth/mock-login");
  await page.waitForURL(/\/host\/(bookings|experiences|calendar|menu)/);
  await page.goto("/host/settings?providerId=sample-provider-kitchen&section=notifications");
  await expect(page.getByRole("textbox", { name: "掲載名", exact: true })).toHaveCount(0);
  const review = page.getByRole("switch", { name: "新しいレビュー", exact: true });
  await review.uncheck();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "保存しました" })).toBeVisible();
  await expect(review).not.toBeChecked();
  await page.getByRole("navigation", { name: "パンくずリスト" }).getByRole("link", { name: "設定", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "設定", exact: true })).toBeVisible();
});

test("個人と団体のホストのプロフィールは設定から開ける", async ({ page }) => {
  await page.goto("/host/auth/mock-login");
  await page.waitForURL(/\/host\/(bookings|experiences|calendar|menu)/);
  for (const [id, kind] of [["sample-provider-kitchen", "個人"], ["sample-provider-studio", "会社・お店・団体"]] as const) {
    await page.goto(`/host/settings?providerId=${id}`);
    await page.getByRole("link", { name: /^プロフィール/ }).click();
    await expect(page).toHaveURL(`/host/profile?providerId=${id}`);
    await expect(page.getByRole("heading", { name: "プロフィール", exact: true, level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "見え方", exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "ホストのプロフィール" })).toContainText(kind);
    const personCopy = page.getByText("個人ホストでは、ホストと本人が同じなので、このプロフィールもあなた自身のものです。");
    await expect(personCopy).toHaveCount(kind === "個人" ? 1 : 0);
  }
});
