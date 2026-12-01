import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";

// メッセージ (#106) on synthetic data. Runs against the second server
// (HOST_CONSOLE_ENABLED=true, mock mode; see playwright.config.ts). 英語にする asks the server
// action for the preview's English; 承認 and 送る change this screen only, and nothing is sent.

const EMMA_JA = "ご質問ありがとうございます。お子さまも大歓迎です。子ども料金（¥12,000）があり、苦手な食材を前日までに教えていただければ、別の料理をご用意します。";
const EMMA_EN = "Thank you for asking! Children are very welcome. There is a child price (¥12,000), and if you tell us by the day before what she doesn't eat, we will make something else for her.";
const PREVIEW_EN = "[Preview] NIHO's English draft of your message appears here.";
const STALE = "日本語が変わりました";
const DRAFT_FAILED = "英語にできませんでした。作り直すか、英語を直接書いてください";

const isDesktop = (projectName: string) => projectName === "host-desktop";
const menu = (page: Page) => page.getByRole("navigation", { name: "ホストのメニュー" });
const list = (page: Page) => page.getByRole("region", { name: "メッセージの一覧" });
const row = (page: Page, guest: string) => list(page).getByRole("link", { name: guest });
const thread = (page: Page, heading: string) => page.getByRole("region", { name: heading, exact: true });
const messages = (view: Locator) => view.getByRole("list", { name: "やりとり" }).locator("[data-message]");
/** 「詳細」ボタンは、右の列が常設になる幅（1280px 以上）では出ない。そのときは何もしない。 */
async function openDetails(view: Locator) {
  const button = view.getByRole("button", { name: "詳細", exact: true });
  if (await button.isVisible()) await button.click();
}
const overflowX = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function signIn(page: Page, query = "") {
  await page.goto(`/host/auth/mock-login${query}`);
  await page.waitForURL(/\/host\/(bookings|experiences|calendar|menu)(\?|$)/);
}

async function audit(page: Page, label: string) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), label).toEqual([]);
}

/** What leaves the browser besides page loads (the server actions are POSTs). */
function recordSent(page: Page): string[] {
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET") sent.push(`${request.method()} ${request.url()} ${request.postData() ?? ""}`);
  });
  return sent;
}

test("メッセージ opens the Experience conversation without a legacy approval task", async ({ page }) => {
  await signIn(page);
  await page.goto("/host/messages");
  const rows = list(page).getByRole("link");
  await expect(rows).toHaveCount(4);
  await expect(page.getByRole("button", { name: "承認する" })).toHaveCount(0);
  await expect(rows.nth(0)).toContainText("Jiwoo Han");
  await expect(rows.nth(1)).toContainText("Hannah Kim");
  await expect(rows.nth(2)).toHaveAttribute("href", /thread=th-3012/);
  await rows.nth(1).click();
  await expect(thread(page, "Hannah Kim さんとの連絡")).toBeVisible();
});

test("一覧は状態を先に示し、見出しの影はやりとりがスクロールしたときだけ出る", async ({ page }, testInfo) => {
  await signIn(page);
  await page.goto("/host/messages");
  const hannah = row(page, "Hannah Kim");
  const rowText = await hannah.innerText();
  // 名前・最後の1文・種別の順で、返信待ちは読み上げの文にも出る。
  expect(rowText).toMatch(/Hannah Kim[\s\S]*スーツケース[\s\S]*Kamakura Community Dinner with Locals[\s\S]*返信待ち/);
  await hannah.click();
  const conversation = thread(page, "Hannah Kim さんとの連絡");
  if (isDesktop(testInfo.project.name)) {
    await expect(hannah).toHaveCSS("background-color", "rgb(245, 245, 242)");
    await expect(hannah).toHaveCSS("border-top-left-radius", "20px");
    // The workspace fills the window under the 72px header: the page itself does not scroll (#837, --host-top).
    expect(await page.getByRole("banner").boundingBox()).toMatchObject({ y: 0, height: 72 });
    const workspace = (await page.locator("[data-host-messages-workspace]").boundingBox())!;
    expect(workspace.y).toBe(72);
    expect(workspace.height).toBe(page.viewportSize()!.height - 72);
  }
  const header = conversation.locator(":scope > header");
  const feed = conversation.getByRole("list", { name: "やりとり" }).locator("../..");
  await feed.evaluate((element) => {
    element.firstElementChild?.setAttribute("style", "min-height: 1600px");
    element.scrollTop = 0;
  });
  await expect(header).toHaveCSS("border-bottom-width", "0px");
  await expect(header).toHaveCSS("box-shadow", "none");
  await feed.evaluate((element) => { element.scrollTop = 200; });
  await expect(header).not.toHaveCSS("box-shadow", "none");
  await feed.evaluate((element) => { element.scrollTop = 0; });
  await expect(header).toHaveCSS("box-shadow", "none");

  const bubbles = messages(conversation).locator("p[lang]");
  await expect(bubbles.nth(0)).toHaveCSS("background-color", "rgb(34, 34, 34)");
  await expect(bubbles.nth(1)).toHaveCSS("background-color", "rgb(245, 245, 242)");
});

/** 一覧を見せる。会話が開いていて一覧が隠れる幅（スマホ）では、「メッセージへ戻る」で一覧へ戻る。 */
async function showList(page: Page) {
  if (!(await list(page).isVisible())) await page.getByRole("link", { name: "メッセージへ戻る" }).click();
  await expect(list(page)).toBeVisible();
}
async function openRow(page: Page, guest: string) {
  await showList(page);
  await row(page, guest).click();
}

const LEAVE_TITLE = "保存していない変更があります";
const leaveDialog = (page: Page) => page.getByRole("dialog", { name: LEAVE_TITLE });

test("PCでは先頭の会話を自動で開かず、選んだ会話だけを開く（開くと既読になるため）", async ({ page }, testInfo) => {
  await signIn(page);
  await page.goto("/host/messages");
  await expect(list(page).getByRole("link")).toHaveCount(4);
  // 何も選んでいない間は、どの会話も開かない。URL も変わらない。
  await expect(page.locator("[data-message]")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: /へ返信|日本語で書く/ })).toHaveCount(0);
  await expect(page).toHaveURL(/\/host\/messages$/);
  if (isDesktop(testInfo.project.name)) await expect(page.getByText("会話を選んでください")).toBeVisible();
  await row(page, "Emma Wilson").click();
  await expect(thread(page, "Emma Wilson さんの質問")).toBeVisible();
  await expect(page).toHaveURL(/\/host\/messages\?thread=th-3012$/);
  // URL で会話が決まっていれば、その会話を開く。
  await page.goto("/host/messages?thread=th-3004");
  await expect(thread(page, "Hannah Kim さんとの連絡")).toBeVisible();
});

test("書きかけは会話を移っても残り、一覧に「下書き」と出て、送ると消える。メモリだけに持つ", async ({ page }) => {
  const drafted = "駅から歩いて2分です。食べられないものを教えてください。";
  await signIn(page);
  await page.goto("/host/messages?thread=th-3012");
  const emma = thread(page, "Emma Wilson さんの質問");
  const japanese = emma.getByRole("textbox", { name: "日本語で書く" });
  await japanese.fill(drafted);
  await emma.getByRole("button", { name: "英語にする" }).click();
  await expect(emma.getByText(PREVIEW_EN)).toBeVisible();

  // 別の会話へ移っても確認は出ず、そちらの欄は空。URL に書きかけは出ない。
  await openRow(page, "Hannah Kim");
  const hannah = thread(page, "Hannah Kim さんとの連絡");
  await expect(hannah).toBeVisible();
  await expect(leaveDialog(page)).toHaveCount(0);
  await expect(hannah.getByRole("textbox", { name: "日本語で書く" })).toHaveValue("");
  expect(page.url()).not.toContain(encodeURIComponent(drafted));

  // 戻ると、日本語も、NIHO が作った英語も残っている。
  await openRow(page, "Emma Wilson");
  await expect(emma.getByRole("textbox", { name: "日本語で書く" })).toHaveValue(drafted);
  await expect(emma.getByText("Emma Wilson さんに届く英語")).toBeVisible();
  await expect(emma.getByText(PREVIEW_EN)).toBeVisible();
  await expect(emma.getByRole("button", { name: "送る" })).toBeEnabled();

  // 書きかけがある会話の行にだけ「下書き」。
  await showList(page);
  await expect(row(page, "Emma Wilson")).toContainText("下書き");
  await expect(row(page, "Hannah Kim")).not.toContainText("下書き");

  // localStorage・sessionStorage には書かない。
  const stored = await page.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]));
  expect(stored).not.toContain("駅から歩いて");

  // 送ると消える。移って戻っても空のまま。
  await openRow(page, "Emma Wilson");
  await emma.getByRole("button", { name: "送る" }).click();
  await expect(emma.getByRole("status").filter({ hasText: "送りました" })).toBeVisible();
  await openRow(page, "Hannah Kim");
  await openRow(page, "Emma Wilson");
  await expect(emma.getByRole("textbox", { name: "日本語で書く" })).toHaveValue("");
  await showList(page);
  await expect(row(page, "Emma Wilson")).not.toContainText("下書き");
});

test("書きかけがあるまま画面を離れるときは確認し、無いときは確認しない", async ({ page }) => {
  await signIn(page);
  await page.goto("/host/messages?thread=th-3012");
  const emma = thread(page, "Emma Wilson さんの質問");
  // スマホは会話を開いている間ドックが無いので、一覧へ戻ってから移る（一覧へ戻るのは画面の中の移動で、確認は出ない）。
  const toBookings = async () => {
    await showList(page);
    await menu(page).getByRole("link", { name: "予約" }).click();
  };

  // 書きかけが無ければ、そのまま移る。
  await toBookings();
  await page.waitForURL(/\/host\/bookings(\?|$)/);

  await page.goto("/host/messages?thread=th-3012");
  await emma.getByRole("textbox", { name: "日本語で書く" }).fill("途中の返信です。");
  await toBookings();
  await expect(leaveDialog(page)).toBeVisible();
  await expect(page).toHaveURL(/\/host\/messages/);
  await page.getByRole("button", { name: "編集を続ける" }).click();
  await expect(leaveDialog(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/host\/messages/);
  await openRow(page, "Emma Wilson");
  await expect(emma.getByRole("textbox", { name: "日本語で書く" })).toHaveValue("途中の返信です。");

  await toBookings();
  await leaveDialog(page).getByRole("button", { name: "保存せずに移動" }).click();
  await page.waitForURL(/\/host\/bookings(\?|$)/);
});

test("返信する opens the thread; the English is made, checked and only then sent", async ({ page }, testInfo) => {
  await signIn(page);
  await page.goto("/host/messages?thread=th-3012");
  await expect(page).toHaveURL(/\/host\/messages\?thread=th-3012$/);
  const emma = thread(page, "Emma Wilson さんの質問");
  await expect(emma).toBeVisible();
  if (isDesktop(testInfo.project.name)) {
    // The list on the left and the thread on the right; メッセージ is the active section.
    const listBox = (await list(page).boundingBox())!;
    const threadBox = (await emma.boundingBox())!;
    expect(threadBox.x).toBeGreaterThan(listBox.x + listBox.width);
    await expect(row(page, "Emma Wilson")).toHaveAttribute("aria-current", "page");
    await expect(menu(page).getByRole("link", { name: "メッセージ" })).toHaveAttribute("aria-current", "page");
  } else {
    // "‹ メッセージ" instead of the brand header, and no bottom tabs.
    await expect(list(page)).toBeHidden();
    await expect(menu(page)).toHaveCount(0);
    await expect(page.getByRole("banner")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "メッセージへ戻る" })).toBeInViewport();
  }
  for (const text of ["Kamakura Community Dinner with Locals", "予約前の質問 · 子ども"]) await expect(emma).toContainText(text);
  await expect(emma.getByRole("link", { name: "予約を見る" })).toHaveCount(0);

  // The guest's words in Japanese, with the original under it.
  const question = messages(emma);
  await expect(question).toHaveCount(1);
  await expect(question.first()).toContainText("こんにちは！ 9 歳の娘と一緒にディナーに参加できますか？");
  for (const text of ["英語から翻訳", "13:24"]) await expect(question.first()).toContainText(text);
  await question.first().getByRole("button", { name: "原文を見る" }).click();
  await expect(question.first().locator('[lang="en"]')).toHaveText(/Hi! Can I bring my 9-year-old daughter to the dinner\?/);
  await question.first().getByRole("button", { name: "訳を見る" }).click();

  const japanese = emma.getByRole("textbox", { name: "日本語で書く" });
  const send = emma.getByRole("button", { name: "送る" });
  await expect(emma).toContainText("Emma Wilson さんにはメールで届きます");
  await expect(emma.getByRole("button", { name: "英語にする" })).toBeDisabled();
  await expect(send).toHaveCount(0);
  await japanese.fill(EMMA_JA);
  await emma.getByRole("button", { name: "英語にする" }).click();
  await expect(emma).toContainText("Emma Wilson さんに届く英語");
  await expect(emma.getByText(EMMA_EN)).toBeVisible();
  await expect(send).toBeEnabled();

  // Opening the editor preserves the link to the Japanese until the English is edited.
  await emma.getByRole("button", { name: "直す", exact: true }).click();
  await japanese.fill(`${EMMA_JA}当日お会いできるのを楽しみにしています。`);
  await expect(emma.getByRole("status").filter({ hasText: STALE })).toBeVisible();
  await expect(send).toHaveCount(0);
  await emma.getByRole("button", { name: "英語にする" }).click();
  await expect(emma.getByText(PREVIEW_EN)).toBeVisible();
  await expect(emma.getByText(STALE)).toHaveCount(0);
  await expect(send).toBeEnabled();

  // 英語を直す makes the English the host's own: changing the Japanese then does not stop it.
  await emma.getByRole("button", { name: "直す", exact: true }).click();
  const english = emma.getByRole("textbox", { name: "Emma Wilson さんに届く英語" });
  await expect(english).toBeFocused();
  await expect(english).toHaveValue(PREVIEW_EN);
  await english.fill(`${EMMA_EN} We look forward to meeting you both.`);
  await japanese.fill(`${EMMA_JA}お二人にお会いできるのを楽しみにしています。`);
  await expect(emma.getByText(STALE)).toHaveCount(0);
  await expect(send).toBeEnabled();

  const sent = recordSent(page);
  await send.click();
  await expect(emma.getByRole("status").filter({ hasText: "送りました" })).toBeVisible();
  await expect(japanese).toHaveValue("");
  await expect(japanese).toBeFocused();
  await expect(english).toHaveCount(0);
  await expect(send).toHaveCount(0);
  await expect(question).toHaveCount(2);
  const reply = question.last();
  await expect(reply).toContainText("お二人にお会いできるのを楽しみにしています。");
  await expect(reply).toContainText("メールで送信済み");
  await expect(reply.getByText(/We look forward to meeting you both\./)).toBeHidden();
  await reply.getByRole("button", { name: "送った英語を見る" }).click();
  await expect(reply.getByText(/We look forward to meeting you both\./)).toBeVisible();
  // The preview keeps the reply on this screen: nothing was sent.
  expect(sent).toEqual([]);

  // The thread no longer waits.
  if (!isDesktop(testInfo.project.name)) {
    await page.getByRole("link", { name: "メッセージへ戻る" }).click();
    await expect(page).toHaveURL(/\/host\/messages$/);
    await expect(row(page, "Emma Wilson")).toBeFocused();
  }
  await expect(row(page, "Emma Wilson")).not.toContainText("返信待ち");
  await expect(row(page, "Emma Wilson")).toContainText("お二人にお会いできるのを楽しみにしています。");
  await expect(row(page, "Jiwoo Han")).toContainText("返信待ち");
});

test("詳細から返信待ちを対応済みにし、一覧と絞り込みだけを更新する", async ({ page }) => {
  await signIn(page);
  await page.goto("/host/messages");
  const waiting = page.getByRole("button", { name: /返信待ち/ });
  await waiting.click();
  await expect(waiting).toContainText("3");
  await row(page, "Emma Wilson").click();
  await expect(page).toHaveURL(/\/host\/messages\?thread=th-3012$/);

  const emma = thread(page, "Emma Wilson さんの質問");
  await openDetails(emma);
  // 原文で表示・NIHOに問い合わせは、対応済みにするのと同じ所に残る。
  await expect(page.getByRole("switch", { name: "原文で表示" }).filter({ visible: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "NIHOに問い合わせ" }).filter({ visible: true })).toBeVisible();
  const sent = recordSent(page);
  await page.getByRole("button", { name: "対応済みにする" }).click();
  // 押す前に確認する（#869）。返信せず閉じることと、新しいメッセージで返信待ちに戻ることを言い、既定のフォーカスは「やめる」。
  const confirm = page.getByRole("dialog", { name: "この会話を対応済みにしますか？" });
  await expect(confirm).toContainText("新しいメッセージが届くと自動で返信待ちに戻ります");
  await expect(confirm.getByRole("button", { name: "やめる" })).toBeFocused();
  await confirm.getByRole("button", { name: "対応済みにする" }).click();
  const resolved = page.getByRole("status", { name: "" }).filter({ hasText: "対応済みにしました" });
  await expect(resolved).toBeVisible();
  await expect(resolved).toBeFocused();
  await expect(page.getByRole("button", { name: "対応済みにする" })).toHaveCount(0);
  await expect(page).toHaveURL(/\/host\/messages\?thread=th-3012$/);
  expect(sent).toEqual([]);

  const close = page.getByRole("button", { name: "詳細を閉じる" });
  if (await close.isVisible()) await close.click();
  await expect(emma.getByRole("textbox", { name: "日本語で書く" })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/host\/messages$/);
  await expect(waiting).toHaveAttribute("aria-pressed", "true");
  await expect(waiting).toContainText("2");
  await expect(row(page, "Emma Wilson")).toHaveCount(0);

  await page.getByRole("button", { name: "すべて" }).click();
  await expect(row(page, "Emma Wilson")).toBeVisible();
  await expect(row(page, "Emma Wilson")).not.toContainText("返信待ち");
  // 対応済みだけを探せる（#869）。行にも「対応済み」と文字で出る。
  await expect(row(page, "Emma Wilson")).toContainText("対応済み");
  await page.getByRole("button", { name: "対応済み", exact: true }).click();
  await expect(row(page, "Emma Wilson")).toBeVisible();
  await expect(row(page, "Jiwoo Han")).toHaveCount(0);
});

test("an email answer and an untranslated question read as they are, and 予約 opens the same thread", async ({ page }) => {
  await signIn(page);
  await page.goto("/host/bookings?booking=00000000-0000-4000-8000-00000000b101");
  await page.getByRole("region", { name: "Hannah Kim", exact: true }).getByRole("link", { name: "メッセージを開く" }).click();
  await expect(page).toHaveURL(/\/host\/messages\?booking=00000000-0000-4000-8000-00000000b101$/);
  const sofia = thread(page, "Hannah Kim さんとの連絡");
  for (const text of ["Kamakura Community Dinner with Locals", "10/24（土）18:00 · 2名"]) await expect(sofia).toContainText(text);
  const details = sofia.getByRole("button", { name: "詳細", exact: true });
  if (await details.isVisible()) {
    await details.focus();
    await page.keyboard.press("Enter");
  }
  // 1280px 以上は右の列に、予約の要約（日時・人数・予約）と「予約を見る」が常に出る。予約は予約の画面の区分と同じ言葉（これから／過去／終了）。
  const summary = page.getByRole("region", { name: "予約の内容" }).filter({ visible: true });
  for (const text of ["10/24（土）18:00", "2名"]) await expect(summary).toContainText(text);
  await expect(summary).toContainText(/これから|過去/);
  await expect(summary).not.toContainText("予約あり");
  await expect(page.getByRole("link", { name: "予約を見る" })).toHaveAttribute("href", "/host/bookings?booking=00000000-0000-4000-8000-00000000b101");
  if (await details.isVisible()) {
    await page.keyboard.press("Escape");
    await expect(details).toBeFocused();
  }
  const items = messages(sofia);
  await expect(items).toHaveCount(2);
  // The host's note before the dinner (moved from the booking), and Sofia's answer by email.
  for (const text of ["ご予約ありがとうございます！", "メールで送信済み", "09:20"]) await expect(items.nth(0)).toContainText(text);
  for (const text of ["スーツケースを置いておける場所はありますか？", "英語から翻訳", "メールで返信", "11:05"]) await expect(items.nth(1)).toContainText(text);
  await items.nth(1).getByRole("button", { name: "原文を見る" }).click();
  await expect(items.nth(1)).toContainText("Is there somewhere we can leave our suitcases");
  await expect(page.locator("main")).not.toContainText("@");

  await page.goto("/host/messages?thread=th-3010");
  const jiwoo = thread(page, "Jiwoo Han さんの質問");
  const question = messages(jiwoo).first();
  await expect(question.locator('[lang="ko"]')).toHaveText("안녕하세요. 휠체어로도 참가할 수 있을까요? 엘리베이터가 있는지 궁금합니다.");
  await expect(question).toContainText("翻訳できませんでした");
  await expect(jiwoo).toContainText("予約前");
  // It can still be answered.
  await jiwoo.getByRole("textbox", { name: "日本語で書く" }).fill("お問い合わせありがとうございます。会場は 2 階で、エレベーターがありません。ご不便をおかけして申し訳ありません。");
  await jiwoo.getByRole("button", { name: "英語にする" }).click();
  await expect(jiwoo.getByText("The kitchen is on the second floor and there is no elevator.", { exact: false })).toBeVisible();
  await expect(jiwoo.getByRole("button", { name: "送る" })).toBeEnabled();
});

test("英語にする keeps the Japanese when it fails, and the English can be written directly", async ({ page }) => {
  await signIn(page);
  await page.goto("/host/messages?thread=th-3012");
  const emma = thread(page, "Emma Wilson さんの質問");
  const japanese = emma.getByRole("textbox", { name: "日本語で書く" });
  await japanese.fill(EMMA_JA);
  // The server action's POST fails on its way.
  await page.route("**/host/messages**", (route) => (route.request().method() === "POST" ? route.abort("failed") : route.continue()));
  await emma.getByRole("button", { name: "英語にする" }).click();
  await expect(emma.getByRole("alert")).toHaveText(DRAFT_FAILED);
  await expect(japanese).toHaveValue(EMMA_JA);
  await expect(emma.getByRole("button", { name: "英語にする" })).toBeEnabled();
  await expect(emma.getByRole("button", { name: "送る" })).toHaveCount(0);
  await page.unroute("**/host/messages**");

  await emma.getByRole("button", { name: "英語で書く" }).click();
  await emma.getByRole("button", { name: "日本語で書く" }).click();
  await expect(japanese).toHaveValue(EMMA_JA);
  await expect(emma.getByRole("button", { name: "英語にする" })).toBeEnabled();

  await emma.getByRole("button", { name: "英語で書く" }).click();
  const english = emma.getByRole("textbox", { name: "Emma Wilson さんに届く英語" });
  await expect(english).toBeFocused();
  await english.fill(EMMA_EN);
  await expect(emma.getByRole("button", { name: "送る" })).toBeEnabled();
  // Trying again works and replaces the English with NIHO's.
  await emma.getByRole("button", { name: "日本語で書く" }).click();
  await emma.getByRole("button", { name: "作り直す" }).click();
  await expect(emma.getByRole("alert")).toHaveCount(0);
  await expect(emma.getByText(EMMA_EN, { exact: true })).toBeVisible();
  await expect(english).toHaveCount(0);
});

test("メッセージを送る starts a booking's thread; threads that are not the provider's do not open", async ({ page }) => {
  await signIn(page);
  await page.goto("/host/bookings?booking=00000000-0000-4000-8000-00000000b103");
  await page.getByRole("region", { name: "Noah Park", exact: true }).getByRole("link", { name: "メッセージを開く" }).click();
  await expect(page).toHaveURL(/\/host\/messages\?booking=00000000-0000-4000-8000-00000000b103$/);
  const noah = thread(page, "Noah Park さんとの連絡");
  await expect(noah).toContainText("10/27（火）18:00 · 2名");
  await expect(noah).toContainText("Noah Park さんに、はじめのひとことを送りましょう");
  await noah.getByRole("button", { name: "英語で書く" }).click();
  await noah.getByRole("textbox", { name: "Noah Park さんに届く英語" }).fill("See you on Saturday at 18:00!");
  await noah.getByRole("button", { name: "送る" }).click();
  await expect(noah.getByRole("status").filter({ hasText: "送りました" })).toBeVisible();
  await expect(messages(noah)).toHaveCount(1);
  await expect(messages(noah).first().locator('[lang="en"]')).toHaveText("See you on Saturday at 18:00!");
  await expect(page).toHaveURL(/\?booking=00000000-0000-4000-8000-00000000b103$/);

  // A request that ended has nothing to start; another provider's thread is not this one's.
  expect((await page.goto("/host/messages?booking=bk-2026"))?.status()).toBe(404);
  expect((await page.goto("/host/messages?thread=no-such-thread"))?.status()).toBe(404);
  expect((await page.goto("/host/messages?providerId=sample-provider-studio&thread=th-3012"))?.status()).toBe(404);
});

test("日本語でそのまま返信し、終了した予約は詳細で理由を確認する", async ({ page }) => {
  await signIn(page);
  await page.goto("/host/messages?booking=00000000-0000-4000-8000-00000000b107");
  const priya = thread(page, "Priya Nair さんとの連絡");
  const input = priya.getByRole("textbox", { name: "Priya Nair さんへ返信" });
  const send = priya.getByRole("button", { name: "送る" });
  await expect(priya.getByText("メールで届きます")).toHaveCount(0);
  await input.fill("ご参加ありがとうございました。");
  await input.press("Enter");
  await expect(priya.getByText("メールで届きます")).toBeVisible();
  await expect(messages(priya)).toHaveCount(0);
  await send.click();
  await expect(priya.getByRole("status")).toContainText("送りました");
  await expect(messages(priya).first()).toContainText("ご参加ありがとうございました。");
  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();

  await page.goto("/host/messages?booking=00000000-0000-4000-8000-00000000b102");
  const closed = thread(page, "Kenji Sato さんとの連絡");
  await expect(closed.getByRole("textbox")).toHaveCount(0);
  await expect(closed).toContainText("この予約の会話は終了しました。");
  const reason = closed.getByRole("button", { name: "詳細を見る" });
  if (await reason.isVisible()) await reason.click();
  await expect(page.getByText("この予約にはメッセージを送れません", { exact: false }).filter({ visible: true })).toBeVisible();
});

test("メッセージ is a top-level section, lists waiting threads first, and handles a provider without messages", async ({ page }, testInfo) => {
  await signIn(page, "?providerId=sample-provider-kitchen");
  await page.goto("/host/messages?providerId=sample-provider-kitchen");
  await expect(page.getByRole("heading", { level: 1, name: "メッセージ" })).toBeVisible();
  const rows = list(page).getByRole("link");
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText("Jiwoo Han");
  await expect(rows.nth(1)).toContainText("Hannah Kim");
  await expect(rows.nth(2)).toContainText("Emma Wilson");
  await expect(rows.nth(3)).toContainText("Daniel Fischer");
  for (const index of [0, 1, 2]) await expect(rows.nth(index)).toContainText("返信待ち");
  await expect(rows.nth(3)).not.toContainText("返信待ち");
  for (const text of ["Kamakura Community Dinner with Locals · 10/24（土）予約", "11:05"]) await expect(rows.nth(1)).toContainText(text);
  for (const text of ["予約前の質問", "Kamakura Community Dinner with Locals", "10/20", "はい、ご用意できます。"]) await expect(rows.nth(3)).toContainText(text);
  await expect(rows.nth(2)).toHaveAttribute("href", "/host/messages?providerId=sample-provider-kitchen&thread=th-3012");

  if (isDesktop(testInfo.project.name)) {
    // 開くと既読になるので、選ぶまでどの会話も開かない（#842）。
    await expect(thread(page, "Jiwoo Han さんの質問")).toHaveCount(0);
    await expect(page.getByText("会話を選んでください")).toBeVisible();
    await expect(menu(page).getByRole("link", { name: "メッセージ" })).toHaveAttribute("aria-current", "page");
  } else {
    // The provider header and tabs stay on the list; an individual thread replaces them.
    await expect(thread(page, "Jiwoo Han さんの質問")).toBeHidden();
    await expect(menu(page).getByRole("link", { name: "メッセージ" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("link", { name: "ホームへ戻る" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "サンプルの台所（ホストを切り替える）" })).toBeVisible();
    await rows.nth(3).click();
    await expect(page).toHaveURL(/\?providerId=sample-provider-kitchen&thread=th-3007$/);
    await expect(thread(page, "Daniel Fischer さんの質問").getByRole("heading", { level: 2 })).toBeFocused();
    await page.goBack();
    await expect(list(page)).toBeVisible();
    await menu(page).getByRole("link", { name: "予約" }).click();
    await page.waitForURL(/\/host\/bookings\?providerId=sample-provider-kitchen$/);
    await expect(page.getByRole("heading", { level: 1, name: "予約" })).toBeVisible();
  }

  expect((await page.goto("/host/messages?providerId=sample-provider-studio"))?.status()).toBe(404);
  await page.goto("/host/home?providerId=sample-provider-studio");
  await expect(page).toHaveURL(/\/host\/experiences\?providerId=sample-provider-studio$/);
  await expect(menu(page).getByRole("link", { name: "メッセージ" })).toHaveCount(0);
});

test("予約 and メッセージ have no WCAG 2.2 AA violations", async ({ page }) => {
  await signIn(page);
  await audit(page, "bookings");

  for (const path of ["/host/messages", "/host/messages?thread=th-3004", "/host/messages?thread=th-3010", "/host/messages?booking=00000000-0000-4000-8000-00000000b103"]) {
    await page.goto(path);
    await expect(page.locator("main").getByRole("heading").first()).toBeVisible();
    await audit(page, path);
  }
  await page.goto("/host/messages?thread=th-3004");
  const sofia = thread(page, "Hannah Kim さんとの連絡");
  await sofia.getByRole("button", { name: "送った英語を見る" }).click();
  const japanese = sofia.getByRole("textbox", { name: "日本語で書く" });
  await japanese.fill("はい、入口の横にスーツケースを置ける場所があります。17:40 ごろでしたら、そのままお越しください。");
  await sofia.getByRole("button", { name: "英語にする" }).click();
  await expect(sofia.getByText("Yes, there is room for suitcases", { exact: false })).toBeVisible();
  await audit(page, "thread: English made");
  await japanese.fill("はい。");
  await expect(sofia.getByText(STALE)).toBeVisible();
  await audit(page, "thread: English stale");
  await sofia.getByRole("button", { name: "直す", exact: true }).click();
  await sofia.getByRole("textbox", { name: "Hannah Kim さんに届く英語" }).fill("Yes, please come at 17:40.");
  await audit(page, "thread: English corrected");
  await page.route("**/host/messages**", (route) => (route.request().method() === "POST" ? route.abort("failed") : route.continue()));
  await sofia.getByRole("button", { name: "作り直す" }).click();
  await expect(sofia.getByRole("alert")).toBeVisible();
  await audit(page, "thread: draft failed");
});

test.describe("320px narrow phone", () => {
  test.use({ viewport: { width: 320, height: 640 } });
  test.beforeEach(({}, testInfo) => test.skip(testInfo.project.name !== "host-mobile-360"));

  test("the list, a thread and its reply fit", async ({ page }) => {
    const inside = async (locator: Locator, label: string) => {
      await locator.scrollIntoViewIfNeeded();
      await expect(locator, label).toBeInViewport();
      const box = await locator.boundingBox();
      expect(box && box.x >= 0 && box.x + box.width <= 320, label).toBe(true);
    };
    await signIn(page);
    for (const path of ["/host/messages", "/host/messages?thread=th-3012", "/host/messages?thread=th-3004", "/host/messages?thread=th-3010", "/host/messages?booking=00000000-0000-4000-8000-00000000b103"]) {
      await page.goto(path);
      await expect(page.locator("main").getByRole("heading").first()).toBeVisible();
      expect(await overflowX(page), path).toBeLessThanOrEqual(0);
    }
    await page.goto("/host/messages");
    await inside(row(page, "Emma Wilson"), "messages: Emma Wilson");

    await page.goto("/host/messages?thread=th-3004");
    const sofia = thread(page, "Hannah Kim さんとの連絡");
    // The reply stays at the bottom of the screen.
    await expect(sofia.getByRole("button", { name: "英語にする" })).toBeInViewport();
    await inside(page.getByRole("link", { name: "メッセージへ戻る" }), "‹ メッセージ");
    await inside(sofia.getByRole("button", { name: "詳細" }), "詳細");
    await sofia.getByRole("textbox", { name: "日本語で書く" }).fill("はい、入口の横にスーツケースを置ける場所があります。17:40 ごろでしたら、そのままお越しください。");
    await sofia.getByRole("button", { name: "英語にする" }).click();
    await expect(sofia.getByText("Yes, there is room for suitcases", { exact: false })).toBeVisible();
    for (const name of ["作り直す", "直す", "送る"]) await inside(sofia.getByRole("button", { name, exact: true }), name);
    expect(await overflowX(page), "English made").toBeLessThanOrEqual(0);
  });
});

test("会話と詳細がスマホからPCまでの表示幅に収まる", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "host-desktop");
  await signIn(page);
  for (const width of [320, 360, 390, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 720 });
    await page.goto("/host/messages");
    await expect(row(page, "Emma Wilson")).toBeInViewport();
    expect(await overflowX(page), `list: ${width}px`).toBeLessThanOrEqual(0);
    await row(page, "Emma Wilson").click();

    const emma = thread(page, "Emma Wilson さんの質問");
    await expect(emma).toBeInViewport();
    const wide = width >= 1280;
    const details = emma.getByRole("button", { name: "詳細", exact: true });
    if (width === 320) {
      await emma.getByRole("heading", { level: 2 }).evaluate((heading) => {
        heading.textContent = "長いお名前".repeat(20);
      });
    }
    if (width < 1024) await expect(emma.getByRole("link", { name: "メッセージへ戻る" })).toBeInViewport();
    await expect(emma.getByRole("button", { name: "英語にする" })).toBeInViewport();
    expect(await overflowX(page), `conversation: ${width}px`).toBeLessThanOrEqual(0);

    if (wide) {
      // 右の列が常設：「詳細」は無く、対応済みにする・原文で表示・NIHOに問い合わせが出ている。
      await expect(details).toBeHidden();
      await expect(page.getByRole("switch", { name: "原文で表示" })).toBeInViewport();
      await expect(page.getByRole("link", { name: "NIHOに問い合わせ" })).toBeInViewport();
      continue;
    }
    await expect(details).toBeInViewport();
    await details.click();
    await expect(page.getByRole("button", { name: "詳細を閉じる" })).toBeInViewport();
    expect(await overflowX(page), `details: ${width}px`).toBeLessThanOrEqual(0);
    await page.keyboard.press("Escape");
    await expect(details).toBeFocused();
  }
});

test("縮んだ表示領域でも見出しと入力欄が画面内にある", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "host-mobile-360");
  await signIn(page);
  await page.goto("/host/messages?thread=th-3012");
  const emma = thread(page, "Emma Wilson さんの質問");
  const input = emma.getByRole("textbox", { name: "日本語で書く" });
  await input.fill("入力欄を確認します。");
  await expect.poll(() => emma.evaluate((element) => (element as HTMLElement).style.getPropertyValue("--message-viewport-height"))).not.toBe("");
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "height", { configurable: true, value: 410 });
    viewport.dispatchEvent(new Event("resize"));
  });
  await expect.poll(async () => {
    const bounds = await input.boundingBox();
    return bounds ? bounds.y + bounds.height : Number.POSITIVE_INFINITY;
  }).toBeLessThan(410);
  const heading = await emma.getByRole("heading", { level: 2 }).boundingBox();
  expect(heading?.y).toBeGreaterThanOrEqual(0);
  expect(heading?.y).toBeLessThan(100);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});
