import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { build } from "vite";

// 開催の無い日の需要 (#965, docs/host-analytics.md): the experience page's date picker on a synthetic experience. A day with
// nothing on can be pressed (from today, Japan time): it stays grey, says so and offers the nearest open days, cannot be
// booked, and is counted as a date pick with nothing on. No server, account or live API: the routes below answer.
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

async function openPage(page: Page, locale: "en" | "ja", options: { date?: string } = {}) {
  const sent: Sent[] = [];
  await page.clock.setFixedTime(NOW);
  await page.route(`${SITE}/experiences/synthetic-dinner`, (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html><html lang="${locale}"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><div data-niho-traveler-metrics="on" hidden></div><div id="root"></div>` }));
  await page.route(`${SITE}/api/public/experiences/synthetic-dinner/availability**`, (route) => route.fulfill({ json: {
    occurrences: [occurrence("2026-12-05", true, 6), occurrence("2026-12-12", false, 0), occurrence("2026-12-19", true, 4), occurrence("2027-01-09", true, 2)],
  } }));
  await page.route(`${SITE}/api/public/metrics`, async (route) => {
    sent.push(...((route.request().postDataJSON() as { events: Sent[] }).events));
    await route.fulfill({ status: 204 });
  });
  await page.goto(`${SITE}/experiences/synthetic-dinner`);
  await page.evaluate(() => Object.defineProperty(globalThis, "process", { value: { env: { NODE_ENV: "development" } } }));
  await page.addScriptTag({ content: bundle });
  await page.evaluate(([mountLocale, mount]) => window.mountDatePicker(mountLocale, mount), [locale, options] as const);
  return { sent, picks: () => sent.filter((event) => event.e === "date_pick").map((event) => [event.d, event.g]) };
}

test("a day with nothing on can be pressed from today: it says so, offers the nearest open days, cannot be booked, and is counted", async ({ page }) => {
  const { sent, picks } = await openPage(page, "en");
  await page.getByRole("link", { name: "Choose a date" }).click();
  const dialog = page.getByRole("dialog", { name: "When, and how many?" });
  // The days before today stay shut; a full day stays shut; today and later days with nothing on can be pressed.
  await expect(dialog.getByRole("button", { name: "Tue 1 Dec, not offered" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Sat 12 Dec, unavailable" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Wed 2 Dec, not offered" })).toBeEnabled();

  const sunday = dialog.getByRole("button", { name: "Sun 6 Dec, not offered" });
  await sunday.click();
  await expect(sunday).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByText("Not running on Sun 6 Dec.", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Nearby dates", { exact: true })).toBeVisible();
  // At most three, nearest first and then in date order.
  for (const day of ["Sat 5 Dec", "Sat 19 Dec", "Sat 9 Jan"]) await expect(dialog.getByRole("button", { name: day, exact: true })).toBeVisible();
  // Nothing to book on that day.
  await expect(dialog.getByRole("link", { name: "Next" })).toHaveCount(0);
  await expect.poll(picks).toEqual([["2026-12-06:none", 1]]);
  expect(sent.find((event) => event.e === "date_pick")).toMatchObject({ x: "synthetic-dinner", lg: "en" });

  // A nearby date chooses it, as pressing it in the calendar does.
  await dialog.getByRole("button", { name: "Sat 5 Dec", exact: true }).click();
  await expect(dialog.getByText("Not running on Sun 6 Dec.", { exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Sat 5 Dec, 6 places left" })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByRole("link", { name: "Next" })).toHaveAttribute("href", /date=2026-12-05/);
  await expect.poll(picks).toEqual([["2026-12-06:none", 1], ["2026-12-05:open", 1]]);
});

test("in Japanese, the same, in words for Japanese readers", async ({ page }) => {
  const { picks } = await openPage(page, "ja");
  await page.getByRole("link", { name: "日にちを選ぶ" }).click();
  const dialog = page.getByRole("dialog", { name: "日にちと人数を選ぶ" });
  await dialog.getByRole("button", { name: "12月6日(日)、開催なし" }).click();
  await expect(dialog.getByText("12月6日(日)は開催がありません。", { exact: true })).toBeVisible();
  await expect(dialog.getByText("近い開催日", { exact: true })).toBeVisible();
  for (const day of ["12月5日(土)", "12月19日(土)", "1月9日(土)"]) await expect(dialog.getByRole("button", { name: day, exact: true })).toBeVisible();
  await expect(dialog.getByRole("link", { name: "次へ" })).toHaveCount(0);
  await expect.poll(picks).toEqual([["2026-12-06:none", 1]]);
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
  const { sent, picks } = await openPage(page, "en", { date: "2026-12-06" });
  await page.getByRole("link", { name: "Choose a date" }).click();
  const dialog = page.getByRole("dialog", { name: "When, and how many?" });
  await expect(dialog.getByText("Not running on Sun 6 Dec.", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Sun 6 Dec, not offered" })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByRole("button", { name: "Sat 5 Dec", exact: true })).toBeVisible();
  // Not "the date you chose is full": it never had anything on.
  await expect(dialog.getByText("The date you chose is full. Please choose another.")).toHaveCount(0);
  await expect.poll(() => sent.some((event) => event.e === "dates_open")).toBe(true);
  await page.waitForTimeout(2_000);
  expect(picks()).toEqual([]);
});
