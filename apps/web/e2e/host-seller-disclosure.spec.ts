import { expect, test, type Page, type TestInfo } from "@playwright/test";
import type { HostSellerDisclosure, SaveSellerDisclosureCommand, SellerDisclosureState } from "@niho-experience/experience-store";

const CONSENT = "seller-public-disclosure-v1";
const PROVIDER = "sample-provider-kitchen";
const PATH = `/host/seller?providerId=${PROVIDER}`;
const PUBLIC_PATH = "/experiences/synthetic-seller/seller";
const SAVED: SellerDisclosureState = {
  method: "NATIVE", version: 1, sellerKind: "BUSINESS", sellerDisplayName: "みどり谷アクティビティ合同会社",
  representativeName: "合成 花子", publicAddress: "神奈川県鎌倉市 合成町 0-0-0\nみどりビル 2F",
  publicPhone: "0467-00-0000", publicEmail: "hello@example.test", externalUrl: null,
  consentVersion: CONSENT, consentedAtUtc: "2026-11-30T08:00:00.000Z", withdrawnAtUtc: null,
};

async function sellerPage(page: Page, testInfo: TestInfo, seller: HostSellerDisclosure, writes: ("abort" | "conflict" | "conflict-other-fields" | "conflict-registered")[] = []) {
  const mobile = testInfo.project.name === "host-mobile-360";
  if (mobile) await page.setViewportSize({ width: 390, height: 844 });
  const payloads: string[] = [];
  let current = seller.disclosure;
  await page.route((url) => url.pathname === "/host/api/seller", async (route) => {
    const request = route.request();
    expect(new URL(request.url()).searchParams.get("providerId")).toBe(PROVIDER);
    if (request.method() === "GET") {
      await route.fulfill({ json: {
        seller: { ...seller, disclosure: current }, consentVersion: CONSENT,
        ...(current?.method === "NATIVE" ? { publishedHref: PUBLIC_PATH } : {}),
      } });
      return;
    }
    expect(request.method()).toBe("PUT");
    payloads.push(request.postData()!);
    const { expectedVersion, disclosure }: SaveSellerDisclosureCommand = request.postDataJSON();
    expect(expectedVersion).toBe(current?.version ?? null);
    expect(disclosure).toMatchObject({ consentVersion: CONSENT, accepted: true });
    const result = writes.shift();
    if (result === "abort") return route.abort();
    if (result === "conflict") {
      current = { ...SAVED, version: 2, publicEmail: "updated-elsewhere@example.test" };
      await route.fulfill({ status: 409, json: { error: { code: "VERSION_CONFLICT" } } });
      return;
    }
    if (result === "conflict-other-fields") {
      // Someone else saved the address and the phone first.
      current = { ...SAVED, version: 2, publicAddress: "鎌倉市 9-9-9", publicPhone: "0467-99-9999" };
      await route.fulfill({ status: 409, json: { error: { code: "VERSION_CONFLICT" } } });
      return;
    }
    if (result === "conflict-registered") {
      // Someone registered the first entry while this one was being typed.
      current = { ...SAVED, version: 1, publicAddress: "鎌倉市 2-2-2" };
      await route.fulfill({ status: 409, json: { error: { code: "VERSION_CONFLICT" } } });
      return;
    }
    const { accepted, ...fields } = disclosure;
    expect(accepted).toBe(true);
    current = { ...SAVED, ...fields, version: (current?.version ?? 0) + 1 };
    await route.fulfill({ json: { disclosure: current } });
  });

  await page.goto("/host/auth/mock-login");
  await page.waitForURL(/\/host\/(bookings|experiences|calendar|menu)/);
  await page.goto(PATH);
  await expect(page.getByRole("heading", { name: "販売者表示", exact: true })).toBeVisible();
  return { mobile, payloads };
}

async function evidence(page: Page, testInfo: TestInfo, name: string) {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path, fullPage: true, animations: "disabled", scale: "css", style: "nextjs-portal { display: none; }" });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

test("保存済みの販売者表示は1行ずつ編集でき、入力が旅行者の見え方に反映される", async ({ page }, testInfo) => {
  const { mobile, payloads } = await sellerPage(page, testInfo, { sellerDisplayName: SAVED.sellerDisplayName, disclosure: SAVED });
  const address = page.getByRole("region", { name: "所在地", exact: true });
  const editAddress = address.getByRole("button", { name: "所在地を編集" });
  await expect(editAddress).toBeVisible();
  await expect(page.getByText("販売者として登録済みの名前です。変えるときはNIHOへご連絡ください。")).toBeVisible();
  await expect(page.getByRole("button", { name: "販売者名を編集" })).toHaveCount(0);
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /撤回|再読込/ })).toHaveCount(0);
  await evidence(page, testInfo, mobile ? "seller-saved-390px" : "seller-saved-desktop");
  // 「ページを見る」(#844): the traveler's view opens in a dialog, from what is typed at that moment.
  const preview = page.getByRole("dialog", { name: "旅行者の見え方" });
  await expect(preview).toHaveCount(0);
  const openPreview = page.getByRole("button", { name: "ページを見る", exact: true });
  await openPreview.click();
  await expect(preview.getByRole("link", { name: "実際のページを見る" })).toHaveAttribute("href", PUBLIC_PATH);
  await expect(preview.locator("dd")).toHaveText([SAVED.sellerDisplayName, SAVED.representativeName!, SAVED.publicAddress!, SAVED.publicPhone!, SAVED.publicEmail!]);
  if (mobile) await evidence(page, testInfo, "seller-preview-390px");
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
  await expect(openPreview).toBeFocused();

  await editAddress.click();
  await expect(page.getByRole("button", { name: "電話番号を編集" })).toBeDisabled();
  await address.getByRole("textbox", { name: "所在地" }).fill("鎌倉市 合成町 0-0-1\n新しいビル 3F");
  await openPreview.click();
  await expect(preview.locator("dd")).toContainText(["鎌倉市 合成町 0-0-1\n新しいビル 3F"]);
  await page.keyboard.press("Escape");
  await address.getByRole("button", { name: "所在地の編集をキャンセル" }).click();
  await openPreview.click();
  await expect(preview.locator("dd")).toContainText([SAVED.publicAddress!]);
  await page.keyboard.press("Escape");
  expect(payloads).toHaveLength(0);

  await editAddress.click();
  await address.getByRole("textbox", { name: "所在地" }).fill("鎌倉市 合成町 0-0-2");
  await address.getByRole("button", { name: "保存", exact: true }).click();
  await expect(address).toContainText("鎌倉市 合成町 0-0-2");
  await expect(address.getByRole("textbox")).toHaveCount(0);
  await expect(editAddress).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: "保存しました。体験ページに反映されました" })).toBeVisible();
  expect(payloads).toHaveLength(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(await page.evaluate(() => document.documentElement.clientWidth));
});

test("WITHDRAWN行は掲載名を初期値にし、版を引き継いで保存する", async ({ page }, testInfo) => {
  const withdrawn: SellerDisclosureState = {
    ...SAVED, method: "WITHDRAWN", version: 5, representativeName: null, publicAddress: null, publicPhone: null,
    publicEmail: null, withdrawnAtUtc: "2026-11-30T09:00:00.000Z",
  };
  const { mobile, payloads } = await sellerPage(page, testInfo, { sellerDisplayName: "", nameEditable: true, disclosure: withdrawn });
  const publish = page.getByRole("button", { name: "保存して公開する" });
  await expect(publish).toBeVisible();
  await page.getByRole("button", { name: "ページを見る", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "旅行者の見え方" })).toBeVisible();
  await expect(page.getByRole("link", { name: "実際のページを見る" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  if (!mobile) await evidence(page, testInfo, "seller-first-desktop");
  const name = page.getByRole("textbox", { name: "販売者名" });
  await expect(name).toHaveValue("サンプルの台所");
  await publish.click();
  await expect(name).not.toHaveAttribute("aria-invalid", "true");
  await expect(page.getByRole("textbox", { name: "所在地" })).toHaveAttribute("aria-invalid", "true");
  expect(payloads).toHaveLength(0);

  await name.fill(SAVED.sellerDisplayName);
  await page.getByRole("textbox", { name: "所在地" }).fill(SAVED.publicAddress!);
  await page.getByRole("textbox", { name: "電話番号" }).fill(SAVED.publicPhone!);
  await page.getByRole("textbox", { name: "メールアドレス" }).fill(SAVED.publicEmail!);
  await publish.click();
  await expect(page.getByRole("button", { name: "販売者名を編集" })).toBeVisible();
  expect(JSON.parse(payloads[0]!).expectedVersion).toBe(withdrawn.version);

  const sellerName = page.getByRole("region", { name: "販売者名", exact: true });
  await sellerName.getByRole("button", { name: "販売者名を編集" }).click();
  await sellerName.getByRole("textbox", { name: "販売者名" }).fill("合成販売者合同会社");
  await sellerName.getByRole("button", { name: "保存", exact: true }).click();
  await expect(sellerName).toContainText("合成販売者合同会社");

  const kind = page.getByRole("region", { name: "販売者の種類" });
  await kind.getByRole("button", { name: "販売者の種類を編集" }).click();
  await kind.getByText("法人・事業者", { exact: true }).click();
  const representative = kind.getByRole("textbox", { name: "運営責任者" });
  await expect(representative).toBeVisible();
  await representative.fill(SAVED.representativeName!);
  await kind.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("region", { name: "運営責任者", exact: true })).toContainText(SAVED.representativeName!);
});

test("保存結果が不明な間は同じ内容を再送し、競合時には最新の値を表示する", async ({ page }, testInfo) => {
  const { mobile, payloads } = await sellerPage(page, testInfo, { sellerDisplayName: SAVED.sellerDisplayName, nameEditable: false, disclosure: SAVED }, ["abort", "conflict"]);
  await expect(page.getByText("受付中の体験があるため、受付をやめるまで変えられません。")).toBeVisible();
  await expect(page.getByRole("button", { name: "販売者名を編集" })).toHaveCount(0);
  const email = page.getByRole("region", { name: "メールアドレス", exact: true });
  await email.getByRole("button", { name: "メールアドレスを編集" }).click();
  const field = email.getByRole("textbox", { name: "メールアドレス" });
  await field.fill("updated@example.test");
  await email.getByRole("button", { name: "保存", exact: true }).click();
  await expect(email.getByRole("alert")).toContainText("保存できたか確認できませんでした");
  await expect(field).toBeDisabled();
  await expect(email.getByRole("button", { name: "メールアドレスの編集をキャンセル" })).toBeDisabled();
  if (!mobile) await evidence(page, testInfo, "seller-unknown-desktop");
  await email.getByRole("button", { name: "もう一度送る" }).click();
  // Another change went in first (409) and changed the same field: what was typed is not overwritten, the value now in force is shown, and the person chooses (#868).
  await expect(page.getByRole("status").filter({ hasText: "メールアドレスは、別の人も変えています" })).toBeVisible();
  await expect(field).toHaveValue("updated@example.test");
  const difference = email.getByRole("group", { name: "メールアドレスの違い" });
  await expect(difference).toContainText("updated-elsewhere@example.test");
  expect(payloads).toHaveLength(2);
  expect(payloads[1]).toBe(payloads[0]);
  // Saving is held until it is chosen; then it goes against the latest version and takes the choice.
  await email.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "上の違いを、どちらにするか選んでから保存してください" })).toBeVisible();
  expect(payloads).toHaveLength(2);
  await difference.getByRole("button", { name: "自分の入力のままにする" }).click();
  await email.getByRole("button", { name: "保存", exact: true }).click();
  await expect(email).toContainText("updated@example.test");
  await expect(email.getByRole("textbox")).toHaveCount(0);
  expect(payloads).toHaveLength(3);
});

test("別の人が先に別の項目を保存したあと、自分の保存でその項目を古い値で上書きしない", async ({ page }, testInfo) => {
  const { payloads } = await sellerPage(page, testInfo, { sellerDisplayName: SAVED.sellerDisplayName, nameEditable: false, disclosure: SAVED }, ["conflict-other-fields"]);
  const email = page.getByRole("region", { name: "メールアドレス", exact: true });
  await email.getByRole("button", { name: "メールアドレスを編集" }).click();
  await email.getByRole("textbox", { name: "メールアドレス" }).fill("mine@example.test");
  await email.getByRole("button", { name: "保存", exact: true }).click();
  // The other person's address and phone are named, shown as they are now, and kept; mine stays typed.
  await expect(page.getByRole("status").filter({ hasText: "別の人が変えた項目（所在地、電話番号）は、いまの値になっています" })).toBeVisible();
  await expect(email.getByRole("textbox", { name: "メールアドレス" })).toHaveValue("mine@example.test");
  await expect(page.getByRole("region", { name: "所在地", exact: true })).toContainText("鎌倉市 9-9-9");
  await expect(page.getByRole("region", { name: "電話番号", exact: true })).toContainText("0467-99-9999");
  expect(payloads).toHaveLength(1);
  // The next save carries the other person's address and phone, not the old ones, with my email.
  await email.getByRole("button", { name: "保存", exact: true }).click();
  await expect(email).toContainText("mine@example.test");
  expect(payloads).toHaveLength(2);
  const sent = JSON.parse(payloads[1]!).disclosure;
  expect(sent).toMatchObject({ publicAddress: "鎌倉市 9-9-9", publicPhone: "0467-99-9999", publicEmail: "mine@example.test" });
});

test("最初の入力中に別の人が登録しても、入力は消えず、違う項目は選べる", async ({ page }, testInfo) => {
  await sellerPage(page, testInfo, { sellerDisplayName: SAVED.sellerDisplayName, nameEditable: true, disclosure: null }, ["conflict-registered"]);
  await page.getByRole("textbox", { name: "所在地" }).fill("鎌倉市 1-1-1");
  await page.getByRole("textbox", { name: "電話番号" }).fill(SAVED.publicPhone!);
  await page.getByRole("textbox", { name: "メールアドレス" }).fill(SAVED.publicEmail!);
  await page.getByRole("button", { name: "保存して公開する" }).click();
  await expect(page.getByRole("status").filter({ hasText: "別の人が先にこの表示を登録しました。入力は残しています。" })).toBeVisible();
  // Typed values are still on screen (the single form stays), and the one that differs is a choice.
  await expect(page.getByRole("textbox", { name: "所在地" })).toHaveValue("鎌倉市 1-1-1");
  const difference = page.getByRole("group", { name: "所在地の違い" });
  await expect(difference).toContainText("鎌倉市 2-2-2");
  await difference.getByRole("button", { name: "いまの値にする" }).click();
  await expect(page.getByRole("textbox", { name: "所在地" })).toHaveValue("鎌倉市 2-2-2");
});

test("入力途中・結果不明のまま別の項目へ移ろうとすると、先に確認が出る", async ({ page }, testInfo) => {
  const { mobile, payloads } = await sellerPage(page, testInfo, { sellerDisplayName: SAVED.sellerDisplayName, nameEditable: false, disclosure: SAVED }, ["abort"]);
  // PC: the left list of 設定; phones: the back link. Both are plain links, so the global leave guard answers.
  const away = mobile ? page.getByRole("link", { name: "設定へ戻る", exact: true }) : page.getByRole("navigation", { name: "設定の項目", exact: true }).getByRole("link", { name: "カレンダー連携", exact: true });
  const email = page.getByRole("region", { name: "メールアドレス", exact: true });

  // Nothing typed: it just goes.
  // Typed and not saved: ask, and keep the text when staying.
  await email.getByRole("button", { name: "メールアドレスを編集" }).click();
  const field = email.getByRole("textbox", { name: "メールアドレス" });
  await field.fill("typed@example.test");
  await away.click();
  const dirty = page.getByRole("dialog", { name: "保存していない変更があります", exact: true });
  await expect(dirty).toBeVisible();
  await dirty.getByRole("button", { name: "編集を続ける", exact: true }).click();
  await expect(field).toHaveValue("typed@example.test");

  // The save's answer is lost: ask about the unknown result, and the same body can still be re-sent.
  await email.getByRole("button", { name: "保存", exact: true }).click();
  await expect(email.getByRole("alert")).toContainText("保存できたか確認できませんでした");
  await away.click();
  const unknown = page.getByRole("dialog", { name: "保存結果を確認できていません", exact: true });
  await expect(unknown).toBeVisible();
  await unknown.getByRole("button", { name: "確認を続ける", exact: true }).click();
  await email.getByRole("button", { name: "もう一度送る" }).click();
  await expect(email).toContainText("typed@example.test");
  expect(payloads).toHaveLength(2);
  expect(payloads[1]).toBe(payloads[0]);

  // Saved: nothing to ask.
  await away.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).not.toHaveURL(/\/host\/seller/);
});

test("401・403 でも入力は消えず、保存されていないことと次の手を言う。必須の欄は文でも知らせる", async ({ page }, testInfo) => {
  await sellerPage(page, testInfo, { sellerDisplayName: SAVED.sellerDisplayName, nameEditable: false, disclosure: SAVED });
  const email = page.getByRole("region", { name: "メールアドレス", exact: true });
  await email.getByRole("button", { name: "メールアドレスを編集" }).click();
  const field = email.getByRole("textbox", { name: "メールアドレス" });
  // An empty required field is said in words, and points to the field, not only drawn in red.
  await field.fill("");
  await email.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "入力されていない項目があります：メールアドレス" })).toBeVisible();
  await expect(email.getByText("メールアドレスを入力してください。")).toBeVisible();
  await expect(field).toHaveAttribute("aria-invalid", "true");

  // The sign-in ended while typing: nothing is saved, what was typed stays, and signing in again opens in another tab.
  // A later route answers first.
  await page.route((url) => url.pathname === "/host/api/seller", (route) => route.fulfill({ status: 401, json: { error: "signed_out" } }));
  await field.fill("typed@example.test");
  await email.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "ログインの有効期限が切れました" })).toBeVisible();
  await expect(field).toHaveValue("typed@example.test");
  const login = page.getByRole("link", { name: "ログインし直す（新しいタブ）" });
  await expect(login).toHaveAttribute("href", "/host/auth/login?reauth=1");
  await expect(login).toHaveAttribute("target", "_blank");
});
