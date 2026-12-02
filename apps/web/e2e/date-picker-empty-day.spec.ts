import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { build } from "vite";

// 開催の無い日の需要 (#965, docs/host-analytics.md): the experience page's date picker on a synthetic experience. A day with
// nothing on can be pressed (within the days the availability read speaks for): it stays grey, says so and offers the nearest
// open days, cannot be booked, and is counted as a date pick with nothing on. The days are one Tab stop with arrow keys.
// No server, account or live API: the routes below answer.
const SITE = "https://experience.example.test";
// 2 Dec 2026, noon in Tokyo.
const NOW = new Date("2026-12-02T03:00:00.000Z");

let bundle: string;
test.beforeAll(async () => {
  const result = await build({
    configFile: false, envDir: false, logLevel: "error",
    root: fileURLToPath(new URL("..", import.meta.url)),
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
    define: { "process.env.NODE_ENV": JSON.stringify("development") },
    build: {
      lib: { entry: fileURLToPath(new URL("./fixtures/date-picker-client.tsx", import.meta.url)), name: "DatePickerTest", formats: ["iife"] },
      write: false, minify: false,
    },
  });
  const outputs = Array.isArray(result) ? result : "output" in result ? [result] : [];
  const chunk = outputs.flatMap((output) => output.output).find((output) => output.type === "chunk");
  if (!chunk) throw new Error("Synthetic date picker client was not built");
  bundle = chunk.code;
});

const occurrence = (date: string, bookable: boolean, seatsLeft: number) => ({
  offerId: "synthetic-offer", date, bookable, seatsLeft, reason: bookable ? null : "FULL",
  startAt: `${date}T09:00:00Z`, endAt: `${date}T11:00:00Z`, bookingClosesAt: null,
});

type Sent = { readonly e: string; readonly x: string; readonly lg: string; readonly d?: string; readonly g?: number };

const OCCURRENCES = [occurrence("2026-12-05", true, 6), occurrence("2026-12-12", false, 0), occurrence("2026-12-19", true, 4), occurrence("2027-01-09", true, 2), occurrence("2027-03-01", true, 3)];

async function openPage(page: Page, locale: "en" | "ja", options: { date?: string; occurrences?: readonly ReturnType<typeof occurrence>[] } = {}) {
  const sent: Sent[] = [];
  let sends = 0;
  await page.clock.setFixedTime(NOW);
  await page.route(`${SITE}/experiences/synthetic-dinner`, (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html><html lang="${locale}"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><div data-niho-traveler-metrics="on" hidden></div><div id="root"></div>` }));
  // The read speaks for 2 Dec 2026 to 1 Mar 2027 (90 days from the Tokyo day it was counted).
  await page.route(`${SITE}/api/public/experiences/synthetic-dinner/availability**`, (route) => route.fulfill({ json: {
    generatedAt: NOW.toISOString(), timeZone: "Asia/Tokyo", windowDays: 90,
    occurrences: options.occurrences ?? OCCURRENCES,
  } }));
  await page.route(`${SITE}/api/public/metrics`, async (route) => {
    sends += 1;
    sent.push(...((route.request().postDataJSON() as { events: Sent[] }).events));
    await route.fulfill({ status: 204 });
  });
  await page.goto(`${SITE}/experiences/synthetic-dinner`);
  await page.evaluate(() => Object.defineProperty(globalThis, "process", { value: { env: { NODE_ENV: "development" } } }));
  await page.addScriptTag({ content: bundle });
  await page.evaluate(([mountLocale, mount]) => window.mountDatePicker(mountLocale, mount), [locale, { date: options.date }] as const);
  return { sent, sends: () => sends, picks: () => sent.filter((event) => event.e === "date_pick").map((event) => [event.d, event.g]) };
}

test("a day with nothing on can be pressed within the days read: it says so, offers the nearest open days, cannot be booked, and is counted", async ({ page }) => {
  const { sent, picks } = await openPage(page, "en");
  await page.getByRole("link", { name: "Choose a date" }).click();
  const dialog = page.getByRole("dialog", { name: "When, and how many?" });
  // The days before the read's first day and a full day stay shut; the read's days with nothing on can be pressed.
  await expect(dialog.getByRole("button", { name: "Tue 1 Dec, not offered" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Sat 12 Dec, unavailable" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Wed 2 Dec, not offered" })).toBeEnabled();
  await expect(dialog.getByText("Tap a day with nothing on to see the nearest dates")).toBeVisible();

  const sunday = dialog.getByRole("button", { name: "Sun 6 Dec, not offered" });
  await expect(sunday).toHaveAccessibleDescription("Tap a day with nothing on to see the nearest dates");
  await sunday.click();
  await expect(sunday).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByText("Not running on Sun 6 Dec.", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Nearby dates", { exact: true })).toBeVisible();
  // At most three, nearest first and then in date order.
  for (const day of ["Sat 5 Dec", "Sat 19 Dec", "Sat 9 Jan"]) await expect(dialog.getByRole("button", { name: day, exact: true })).toBeVisible();
  // Nothing to book on that day.
  await expect(dialog.getByRole("link", { name: "Next" })).toHaveCount(0);
  // No party size with it: the party is chosen after the day, so it would only be the starting 1.
  await expect.poll(picks).toEqual([["2026-12-06:none", undefined]]);
  expect(sent.find((event) => event.e === "date_pick")).toMatchObject({ x: "synthetic-dinner", lg: "en" });

  // A nearby date chooses it, as pressing it in the calendar does, and the focus goes to its day.
  await dialog.getByRole("button", { name: "Sat 5 Dec", exact: true }).click();
  await expect(dialog.getByText("Not running on Sun 6 Dec.", { exact: true })).toHaveCount(0);
  const saturday = dialog.getByRole("button", { name: "Sat 5 Dec, 6 places left" });
  await expect(saturday).toHaveAttribute("aria-pressed", "true");
  await expect(saturday).toBeFocused();
  await expect(dialog.getByRole("link", { name: "Next" })).toHaveAttribute("href", /date=2026-12-05/);
  await expect.poll(picks).toEqual([["2026-12-06:none", undefined], ["2026-12-05:open", 1]]);
});

test("past the days the read speaks for, a day with nothing on stays shut: it is not known to have nothing", async ({ page }) => {
  await openPage(page, "en");
  await page.getByRole("link", { name: "Choose a date" }).click();
  const dialog = page.getByRole("dialog", { name: "When, and how many?" });
  for (let step = 0; step < 3; step += 1) await dialog.getByRole("button", { name: "Next month" }).click();
  await expect(dialog.getByText("March 2027")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Mon 1 Mar, 3 places left" })).toBeEnabled();
  await expect(dialog.getByRole("button", { name: "Tue 2 Mar, not offered" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Sun 28 Feb, not offered" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Previous month" }).click();
  await expect(dialog.getByRole("button", { name: "Sun 28 Feb, not offered" })).toBeEnabled();
});

test("every month of the days read can be opened, even with one open day: a month with nothing on is pressed and counted too", async ({ page }) => {
  const { picks } = await openPage(page, "en", { occurrences: [occurrence("2026-12-05", true, 6)] });
  await page.getByRole("link", { name: "Choose a date" }).click();
  const dialog = page.getByRole("dialog", { name: "When, and how many?" });
  const next = dialog.getByRole("button", { name: "Next month" });
  await expect(dialog.getByText("December 2026")).toBeVisible();
  for (const month of ["January 2027", "February 2027", "March 2027"]) {
    await next.click();
    await expect(dialog.getByText(month)).toBeVisible();
  }
  // The read ends on 1 Mar: no month after it, and its later days stay shut.
  await expect(next).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Mon 1 Mar, not offered" })).toBeEnabled();
  await expect(dialog.getByRole("button", { name: "Tue 2 Mar, not offered" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Previous month" }).click();
  await dialog.getByRole("button", { name: "Mon 15 Feb, not offered" }).click();
  await expect(dialog.getByText("Not running on Mon 15 Feb.", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Sat 5 Dec", exact: true })).toBeVisible();
  await expect.poll(picks).toEqual([["2027-02-15:none", undefined]]);
});

for (const [locale, words] of [
  ["en", { open: "Choose a date", dialog: "When, and how many?", none: "No dates are scheduled yet.", day: "Sun 6 Dec, not offered", said: "Not running on Sun 6 Dec.", nearby: "Nearby dates", hint: "Tap a day with nothing on to see the nearest dates" }],
  ["ja", { open: "日にちを選ぶ", dialog: "日にちと人数を選ぶ", none: "この期間の開催日は、まだありません。", day: "12月6日(日)、開催なし", said: "12月6日(日)は開催がありません。", nearby: "前後の開催日", hint: "開催の無い日を押すと、前後の開催日を案内します" }],
] as const) {
  test(`with no dates at all, the calendar is still there and says so (${locale}); a day pressed is counted, with nothing nearby to offer`, async ({ page }) => {
    const { picks } = await openPage(page, locale, { occurrences: [] });
    await page.getByRole("link", { name: words.open }).click();
    const dialog = page.getByRole("dialog", { name: words.dialog });
    await expect(dialog.getByText(words.none, { exact: true })).toBeVisible();
    await expect(dialog.getByText(words.hint)).toHaveCount(0);
    const day = dialog.getByRole("button", { name: words.day });
    await day.click();
    await expect(day).toHaveAttribute("aria-pressed", "true");
    // Only the sentence: nothing nearby to offer (the same words are also read out).
    await expect(dialog.locator("[data-calendar-empty-day]")).toHaveText(words.said);
    await expect(dialog.getByText(words.nearby, { exact: true })).toHaveCount(0);
    await expect.poll(picks).toEqual([["2026-12-06:none", undefined]]);
  });
}

test("the days are one Tab stop; the arrow keys, Page Down and Enter work them, and a nearby date takes the focus to its month", async ({ page }) => {
  await openPage(page, "en");
  await page.getByRole("link", { name: "Choose a date" }).click();
  const dialog = page.getByRole("dialog", { name: "When, and how many?" });
  const day = (name: string) => dialog.getByRole("button", { name });
  // One day holds the Tab stop: the first open day until another is chosen.
  await expect(dialog.locator('button[tabindex="0"]')).toHaveCount(1);
  await expect(day("Sat 5 Dec, 6 places left")).toHaveAttribute("tabindex", "0");
  await day("Sat 5 Dec, 6 places left").focus();
  await page.keyboard.press("ArrowRight");
  await expect(day("Sun 6 Dec, not offered")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(day("Sun 13 Dec, not offered")).toBeFocused();
  // A day that cannot be pressed still takes the focus, and says so.
  await page.keyboard.press("ArrowLeft");
  await expect(day("Sat 12 Dec, unavailable")).toBeFocused();
  await expect(day("Sat 12 Dec, unavailable")).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Enter");
  await expect(dialog.getByText(/Not running on/)).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(dialog.getByText("Not running on Sun 13 Dec.", { exact: true })).toBeVisible();
  await expect(dialog.locator('button[tabindex="0"]')).toHaveCount(1);
  // Page Down opens the next month on the same day.
  await page.keyboard.press("PageDown");
  await expect(dialog.getByText("January 2027")).toBeVisible();
  await expect(day("Wed 13 Jan, not offered")).toBeFocused();
  await page.keyboard.press("PageUp");
  await expect(day("Sun 13 Dec, not offered")).toBeFocused();
  // A nearby date in another month: its month opens and its day takes the focus.
  await dialog.getByRole("button", { name: "Sat 9 Jan", exact: true }).click();
  await expect(dialog.getByText("January 2027")).toBeVisible();
  await expect(day("Sat 9 Jan, 2 places left")).toBeFocused();
  await expect(day("Sat 9 Jan, 2 places left")).toHaveAttribute("aria-pressed", "true");
});

test("in Japanese, the same, in words for Japanese readers", async ({ page }) => {
  const { picks } = await openPage(page, "ja");
  await page.getByRole("link", { name: "日にちを選ぶ" }).click();
  const dialog = page.getByRole("dialog", { name: "日にちと人数を選ぶ" });
  await expect(dialog.getByRole("group", { name: "日にち" })).toBeVisible();
  await expect(dialog.getByText("開催の無い日を押すと、前後の開催日を案内します")).toBeVisible();
  await dialog.getByRole("button", { name: "12月6日(日)、開催なし" }).click();
  await expect(dialog.getByText("12月6日(日)は開催がありません。", { exact: true })).toBeVisible();
  await expect(dialog.getByText("前後の開催日", { exact: true })).toBeVisible();
  for (const day of ["12月5日(土)", "12月19日(土)", "1月9日(土)"]) await expect(dialog.getByRole("button", { name: day, exact: true })).toBeVisible();
  await expect(dialog.getByRole("link", { name: "次へ" })).toHaveCount(0);
  await expect.poll(picks).toEqual([["2026-12-06:none", undefined]]);
});

test("pressing a day with nothing on lets go of the date chosen before: nothing is left to book", async ({ page }) => {
  await openPage(page, "en");
  await page.getByRole("link", { name: "Choose a date" }).click();
  const dialog = page.getByRole("dialog", { name: "When, and how many?" });
  await dialog.getByRole("button", { name: "Sat 5 Dec, 6 places left" }).click();
  await expect(dialog.getByRole("link", { name: "Next" })).toBeVisible();
  await dialog.getByRole("button", { name: "Sun 6 Dec, not offered" }).click();
  await expect(dialog.getByRole("link", { name: "Next" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Sat 5 Dec, 6 places left" })).toHaveAttribute("aria-pressed", "false");
  await expect(dialog.getByText("Not running on Sun 6 Dec.", { exact: true })).toBeVisible();
});

test("coming from the list with a day that has nothing on: the calendar says so and offers the nearest days, and the list's date is not counted as a pick", async ({ page }) => {
  const { sent, sends, picks } = await openPage(page, "en", { date: "2026-12-06" });
  await page.getByRole("link", { name: "Choose a date" }).click();
  const dialog = page.getByRole("dialog", { name: "When, and how many?" });
  await expect(dialog.getByText("Not running on Sun 6 Dec.", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Sun 6 Dec, not offered" })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByRole("button", { name: "Sat 5 Dec", exact: true })).toBeVisible();
  // Not "the date you chose is full": it never had anything on.
  await expect(dialog.getByText("The date you chose is full. Please choose another.")).toHaveCount(0);
  // Leaving the page sends what is waiting at once: everything the opening did is in that one send.
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await expect.poll(sends).toBe(1);
  expect(sent.map((event) => event.e)).toEqual(["dates_open"]);
  expect(picks()).toEqual([]);
});
