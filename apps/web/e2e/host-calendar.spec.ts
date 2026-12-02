import { expect, test, type Page, type Route } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { japaneseHeadingsOutsideW6, japaneseTextOutsideNihoSans, japaneseTextOutsideWeightScale } from "./support/japanese-type";
import type { AvailabilityReason } from "@niho-experience/experience-domain";

const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const addDays = (day: string, count: number) => new Date(Date.parse(`${day}T00:00:00.000Z`) + count * 86_400_000).toISOString().slice(0, 10);
const startOfWeek = (day: string) => addDays(day, -((new Date(`${day}T00:00:00.000Z`).getUTCDay() + 6) % 7));
const instant = (day: string, hour = 10) => `${day}T${String(hour - 9).padStart(2, "0")}:00:00.000Z`;

function occurrence(day = today(), status: "OPEN" | "CLOSED" = "OPEN", availabilityReason: AvailabilityReason = status === "OPEN" ? "AVAILABLE" : "MANUALLY_CLOSED") {
  return {
    id: `sample-rule@${today()}`, ruleId: "sample-rule", sourceLocalDate: today(), localDate: day, localStartTime: "10:00", timeZone: "Asia/Tokyo",
    startUtc: instant(day), endUtc: instant(day, 11), durationMinutes: 60, capacity: 4, bookingCutoffMinutes: 120,
    busyBufferBeforeMinutes: 0, busyBufferAfterMinutes: 0, status, rescheduled: day !== today(), experienceId: "sample-experience",
    experienceTitle: "合成の料理体験", availableSeats: status === "OPEN" ? 4 : 0,
    availabilityReason, confirmedSeats: 0, heldSeats: 0, canReschedule: true,
    ...(day === today() ? {} : { overrideVersion: 1 }), ...(status === "CLOSED" ? { salesStateVersion: 1 } : {}),
  } as const;
}

function calendarData(item = occurrence(), canEdit = true, preview = false) {
  return {
    scope: "MEMBER", preview, canEdit, experiences: [{ id: "sample-experience", title: "合成の料理体験" }], rules: [], occurrences: [item], busyIntervals: [],
    google: { connected: false, canManage: canEdit && !preview, blockingEnabled: false, syncStatus: "STALE" },
  };
}

const WEEK = "/host/calendar?view=week";
const isWide = (page: Page) => page.viewportSize()!.width >= 1024;
/** The occurrence's detail: the column beside the calendar from 1024px (#839), the bottom sheet below it. */
const detailOf = (page: Page) => isWide(page) ? page.locator("aside[data-host-side-panel]") : page.getByRole("dialog");
const viewSwitch = (page: Page) => page.getByRole("group", { name: "カレンダーの表示" });

async function signIn(page: Page) {
  await page.goto("/host/auth/mock-login");
  await page.waitForURL(/\/host\/bookings/);
}

async function stubCalendar(page: Page, handler: (route: Route) => Promise<void> | void) {
  await page.route("**/host/calendar/data**", handler);
}

async function stubChannels(page: Page, handler: (route: Route) => Promise<void> | void) {
  await page.route("**/host/calendar/channels**", handler);
}

test("the month is the default view; week, day and the add dialog work without overflow", async ({ page }, testInfo) => {
  await signIn(page);
  // A day that can still be added to (#866: not a past day), which on a Sunday is the next week's Monday.
  const onSunday = new Date(`${today()}T00:00:00.000Z`).getUTCDay() === 0;
  const selectedDay = addDays(today(), 1);
  const posts: Record<string, unknown>[] = [];
  await stubCalendar(page, async (route) => {
    if (route.request().method() === "POST") { posts.push(route.request().postDataJSON()); await route.fulfill({ status: 201, json: { id: "new", version: 1 } }); }
    else await route.fulfill({ status: 200, json: calendarData() });
  });
  await page.goto("/host/calendar");
  await expect(page.getByRole("heading", { name: "カレンダー" })).toBeVisible();
  await expect(page.getByRole("group", { name: "日付を選ぶ", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/[?&]view=month/);
  await expect(viewSwitch(page).getByRole("button", { name: "月", exact: true })).toHaveAttribute("aria-pressed", "true");
  const cells = await page.locator("[data-month-day]:visible").count();
  expect(cells % 7).toBe(0);
  expect(cells).toBeGreaterThanOrEqual(28);
  expect(cells).toBeLessThanOrEqual(42);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  if (testInfo.project.name === "calendar-desktop") {
    const monthAxe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(monthAxe.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`)).toEqual([]);
  }
  await testInfo.attach("calendar-month", { body: await page.screenshot({ path: testInfo.outputPath("calendar-month.png") }), contentType: "image/png" });

  await viewSwitch(page).getByRole("button", { name: "週", exact: true }).click();
  await expect(page).toHaveURL(/[?&]view=week/);
  await expect(page.getByRole("region", { name: "週カレンダー" })).toBeVisible();
  await expect(page.locator("[data-calendar-day]:visible")).toHaveCount(7);
  if (testInfo.project.name === "calendar-desktop") {
    const weeklyAxe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(weeklyAxe.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`)).toEqual([]);
  }
  await testInfo.attach("calendar", { body: await page.screenshot({ path: testInfo.outputPath("calendar.png") }), contentType: "image/png" });

  if (onSunday) await page.getByRole("button", { name: "次の週" }).click();
  await page.locator(`[data-calendar-day="${selectedDay}"]:visible`).click();
  await expect(page).toHaveURL(/[?&]view=day/);
  await expect(page.getByRole("group", { name: "日を選ぶ", exact: true })).toBeVisible();
  await expect(page.locator("[data-calendar-day]:visible")).toHaveCount(7);
  await expect(page.getByRole("region", { name: new RegExp(`${Number(selectedDay.slice(5, 7))}月${Number(selectedDay.slice(8))}日`) })).toBeVisible();
  const addButton = page.getByRole("button", { name: "開催日を追加", exact: true });
  await addButton.click();
  let dialog = page.getByRole("dialog", { name: "開催日を追加" });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(addButton).toBeFocused();
  await addButton.click();
  dialog = page.getByRole("dialog", { name: "開催日を追加" });
  await expect.poll(async () => {
    const dialogAction = await dialog.getByRole("button", { name: /に追加$/ }).boundingBox();
    return Boolean(dialogAction && dialogAction.height >= 44 && dialogAction.y + dialogAction.height <= page.viewportSize()!.height);
  }).toBe(true);
  await testInfo.attach("add-dialog", { body: await page.screenshot({ path: testInfo.outputPath("add-dialog.png") }), contentType: "image/png" });
  await expect(dialog.getByRole("radio", { name: "1回だけ" })).toBeChecked();
  await expect(dialog.getByLabel("終了日")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: /^日付/ })).toContainText(`${Number(selectedDay.slice(5, 7))}月${Number(selectedDay.slice(8))}日`);
  await dialog.locator("summary").filter({ hasText: "定員" }).click();
  await dialog.getByLabel("定員（人）", { exact: true }).fill("7");
  const cutoff = dialog.getByLabel("予約受付の締切（開始の何時間前）", { exact: true });
  await expect(cutoff).toHaveValue("2");
  // One hour: tomorrow morning is still open to booking at any hour today (a longer deadline can be past already, and the sheet then refuses, #866).
  await cutoff.fill("1");
  await dialog.getByRole("button", { name: /に追加$/ }).click();
  await expect(dialog).toHaveCount(0);
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ action: "createRule", experienceId: "sample-experience",
    rule: { startsOn: selectedDay, endsOn: selectedDay, capacity: 7, bookingCutoffMinutes: 60, recurrence: { kind: "WEEKLY" } } });
  expect(posts[0]?.commandId).toMatch(/^[0-9a-f-]{36}$/);
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`)).toEqual([]);

  await expect(page.getByRole("region", { name: new RegExp(`${Number(selectedDay.slice(5, 7))}月`) })).toBeVisible();
});

test("selected weekdays can be checked, unchecked and saved", async ({ page }) => {
  await signIn(page);
  const posts: Record<string, unknown>[] = [];
  await stubCalendar(page, async (route) => {
    if (route.request().method() === "POST") {
      posts.push(route.request().postDataJSON());
      await route.fulfill({ status: 201, json: { id: "new", version: 1 } });
    } else await route.fulfill({ status: 200, json: calendarData() });
  });
  await page.goto("/host/calendar");
  await page.getByRole("button", { name: "開催日を追加", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "開催日を追加" });
  await dialog.getByRole("radio", { name: "曜日を選ぶ", exact: true }).press("Space");
  const monday = dialog.getByRole("checkbox", { name: "月", exact: true });
  const saturday = dialog.getByRole("checkbox", { name: "土", exact: true });
  await monday.press("Space");
  await saturday.press("Space");
  await monday.press("Space");
  await expect(monday).not.toBeChecked();
  await expect(saturday).toBeChecked();
  await dialog.getByLabel("終了日").fill(addDays(today(), 14));
  await dialog.getByRole("button", { name: /に追加$/ }).click();
  await expect(dialog).toHaveCount(0);
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ rule: { recurrence: { kind: "SELECTED_WEEKDAYS", weekdays: ["SATURDAY"] } } });
});

test("weekend slots can be created without an end date", async ({ page }) => {
  await signIn(page);
  await stubCalendar(page, async (route) => {
    if (route.request().method() === "POST") await route.fulfill({ status: 201, json: { id: "new", version: 1 } });
    else await route.fulfill({ status: 200, json: calendarData() });
  });
  await page.goto("/host/calendar");
  await page.getByRole("button", { name: "開催日を追加", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "開催日を追加" });
  await dialog.getByRole("radio", { name: "土日", exact: true }).press("Space");
  const endDate = dialog.getByLabel("終了日（任意）");
  await expect(endDate).toHaveValue("");
  expect(await endDate.evaluate((input) => getComputedStyle(input).fontSize)).toBe("16px");
  const request = page.waitForRequest((candidate) => candidate.url().includes("/host/calendar/data") && candidate.method() === "POST");
  await dialog.getByRole("button", { name: /に追加$/ }).click();
  const { rule } = (await request).postDataJSON();
  expect(rule.recurrence).toEqual({ kind: "WEEKENDS" });
  expect(rule).not.toHaveProperty("endsOn");
  await expect(dialog).toHaveCount(0);
});

test("409 keeps input; successful save followed by GET failure is not resubmitted", async ({ page }) => {
  await signIn(page);
  const posts: Record<string, unknown>[] = [];
  let failReadAfterSave = false;
  await stubCalendar(page, async (route) => {
    if (route.request().method() === "POST") {
      posts.push(route.request().postDataJSON());
      if (posts.length === 1) await route.fulfill({ status: 409, json: { error: "conflict" } });
      else { failReadAfterSave = true; await route.fulfill({ status: 201, json: { id: "new", version: 1 } }); }
    } else if (failReadAfterSave) await route.fulfill({ status: 503, json: { error: "unavailable" } });
    else await route.fulfill({ status: 200, json: calendarData() });
  });
  await page.goto("/host/calendar");
  await page.getByRole("button", { name: "開催日を追加", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "開催日を追加" });
  await dialog.locator("summary").filter({ hasText: "定員" }).click();
  await dialog.getByLabel("定員（人）", { exact: true }).fill("9");
  await dialog.getByRole("button", { name: /に追加$/ }).click();
  await expect(dialog.getByRole("alert")).toContainText("入力は残っています");
  await expect(dialog.getByLabel("定員（人）", { exact: true })).toHaveValue("9");
  await dialog.getByRole("button", { name: "再読込" }).click();
  await expect(dialog.getByRole("button", { name: /に追加$/ })).toBeEnabled();
  await dialog.getByRole("button", { name: /に追加$/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "保存済み・表示を更新できません" })).toBeVisible();
  expect(posts).toHaveLength(2);
  expect(posts[1]?.commandId).not.toBe(posts[0]?.commandId);
  await expect.poll(() => posts.length).toBe(2);
});

test("an unknown create result retries the exact immutable command", async ({ page }) => {
  await signIn(page);
  const requests: Record<string, unknown>[] = [];
  await stubCalendar(page, async (route) => {
    if (route.request().method() === "GET") { await route.fulfill({ status: 200, json: calendarData() }); return; }
    requests.push(route.request().postDataJSON());
    if (requests.length === 1) await route.abort("connectionreset");
    else if (requests.length === 2) await route.fulfill({ status: 401, json: { error: "unauthenticated" } });
    else await route.fulfill({ status: 201, json: { id: "new", version: 1 } });
  });
  await page.goto("/host/calendar");
  await page.getByRole("button", { name: "開催日を追加", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "開催日を追加" });
  await dialog.locator("summary").filter({ hasText: "定員" }).click();
  await dialog.getByLabel("定員（人）", { exact: true }).fill("8");
  await dialog.getByRole("button", { name: /に追加$/ }).click();
  await expect(dialog.getByRole("alert")).toContainText("保存結果を確認できません");
  await expect(dialog.getByRole("button", { name: /に追加$/ })).toBeDisabled();
  await expect(dialog.getByLabel("定員（人）", { exact: true })).toBeDisabled();
  await dialog.getByRole("button", { name: "同じ内容で再送" }).click();
  await expect(dialog.getByRole("link", { name: "ログイン", exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: /に追加$/ })).toBeDisabled();
  await dialog.getByRole("button", { name: "同じ内容で再送" }).click();
  await expect(dialog).toHaveCount(0);
  expect(requests).toHaveLength(3);
  expect(requests[1]).toEqual(requests[0]);
  expect(requests[2]).toEqual(requests[0]);
});

test("OWNER resource Google settings stay compact and retry the exact unknown command", async ({ page }) => {
  await signIn(page);
  await stubCalendar(page, (route) => route.fulfill({ status: 200, json: {
    ...calendarData(), google: { connected: true, canManage: true, blockingEnabled: true, syncStatus: "FRESH", resourceSettingsEnabled: true, resourceBlockingEnabled: true },
  } }));
  const writes: Record<string, unknown>[] = [];
  await page.route("**/host/calendar/resource-google**", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ status: 200, json: { connectionGeneration: 4, inventoryFetchedAtUtc: new Date().toISOString(), calendars: [
        { id: "room-private", name: "会場用", primary: false }, { id: "teacher-private", name: "講師用", primary: false },
      ], resources: [{ resourceId: "room-a", resourceName: "茶室", resourceKind: "VENUE", enabled: false, version: null, syncStatus: "STALE" }] } });
      return;
    }
    writes.push(route.request().postDataJSON());
    if (writes.length === 1) await route.abort("connectionreset");
    else if (writes.length === 2) await route.fulfill({ status: 401, json: { error: "unauthenticated" } });
    else await route.fulfill({ status: 201, json: { resourceId: "room-a", version: 1 } });
  });
  await page.goto("/host/calendar");
  await page.route("**/host/calendar/google/busy-calendar**", (route) => route.fulfill({ status: 200, json: { selectedCalendarId: "own", calendars: [{ id: "own", name: "自分", primary: true }] } }));
  await page.getByRole("button", { name: /^Google カレンダー、/ }).click();
  await expect(page.getByText("会場・茶室", { exact: true })).toBeVisible();
  const resourceAxe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(resourceAxe.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`)).toEqual([]);
  // No calendar is chosen until the host chooses one, and 保存 waits for a change (#866).
  await expect(page.getByLabel("茶室のカレンダー")).toHaveValue("");
  await expect(page.getByRole("button", { name: "保存", exact: true })).toBeDisabled();
  await page.getByRole("checkbox", { name: "使わない" }).check();
  await expect(page.getByRole("button", { name: "保存", exact: true })).toBeDisabled();
  await page.getByLabel("茶室のカレンダー").selectOption("room-private");
  await page.getByRole("button", { name: "保存", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status")).toContainText("保存結果が不明");
  await expect(page.getByLabel("茶室のカレンダー")).toBeDisabled();
  await page.getByRole("button", { name: "同じ内容で再送" }).click();
  await expect(page.getByRole("status")).toContainText("ログイン後に同じ内容を再送");
  await expect(page.getByRole("link", { name: "ログイン", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "ログイン", exact: true })).toHaveAttribute("target", "_blank");
  await page.getByRole("button", { name: "同じ内容で再送" }).click();
  await expect(page.getByRole("status")).toContainText("保存しました");
  expect(writes).toHaveLength(3);
  expect(writes[1]).toEqual(writes[0]);
  expect(writes[2]).toEqual(writes[0]);
  expect(Object.keys(writes[0]!).sort()).toEqual(["calendarId", "commandId", "enabled", "expectedVersion", "providerId", "resourceId"]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test("resource Google load retry and 409 reread keep fields fixed until current data arrives", async ({ page }) => {
  await signIn(page);
  await stubCalendar(page, (route) => route.fulfill({ status: 200, json: {
    ...calendarData(), google: { connected: true, canManage: true, blockingEnabled: true, syncStatus: "FRESH", resourceSettingsEnabled: true, resourceBlockingEnabled: true },
  } }));
  let reads = 0;
  let writes = 0;
  await page.route("**/host/calendar/resource-google**", async (route) => {
    if (route.request().method() === "GET") {
      reads += 1;
      if (reads === 1) { await route.fulfill({ status: 503, json: { error: "unavailable" } }); return; }
      await route.fulfill({ status: 200, json: {
        connectionGeneration: 4, inventoryFetchedAtUtc: new Date().toISOString(),
        calendars: [{ id: "room-private", name: "会場用", primary: false }],
        resources: [{ resourceId: "room-a", resourceName: "茶室", resourceKind: "VENUE", enabled: reads >= 3, opaqueCalendarId: "room-private", version: reads >= 3 ? 2 : 1, syncStatus: "STALE" }],
      } });
      return;
    }
    writes += 1;
    await route.fulfill({ status: 409, json: { error: "conflict" } });
  });
  await page.goto("/host/calendar");
  await page.route("**/host/calendar/google/busy-calendar**", (route) => route.fulfill({ status: 200, json: { selectedCalendarId: "own", calendars: [{ id: "own", name: "自分", primary: true }] } }));
  await page.getByRole("button", { name: /^Google カレンダー、/ }).click();
  await expect(page.getByRole("status")).toContainText("設定を読み込めませんでした");
  await page.getByRole("button", { name: "再読込" }).click();
  await expect(page.getByText("会場・茶室", { exact: true })).toBeVisible();
  await page.getByRole("checkbox", { name: "使わない" }).check();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("別の変更があります");
  await expect(page.getByLabel("茶室のカレンダー")).toBeDisabled();
  await expect(page.getByRole("button", { name: "保存", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "再読込" }).click();
  await expect(page.getByLabel("茶室のカレンダー")).toBeEnabled();
  await expect(page.getByRole("checkbox", { name: "使う" })).toBeChecked();
  expect(writes).toBe(1);
});

test("an OWNER can disable cached resource blocking after disconnect", async ({ page }) => {
  await signIn(page);
  let connected = true;
  await stubCalendar(page, (route) => route.fulfill({ status: 200, json: {
    ...calendarData(), google: { connected, canManage: true, blockingEnabled: connected, syncStatus: connected ? "FRESH" : "STALE", resourceSettingsEnabled: true, resourceBlockingEnabled: true },
  } }));
  await page.route("**/host/calendar/google", async (route) => {
    connected = false;
    await route.fulfill({ status: 200, json: { disconnected: true } });
  });
  const writes: Record<string, unknown>[] = [];
  await page.route("**/host/calendar/resource-google**", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ status: 200, json: {
        connectionGeneration: connected ? 4 : null, inventoryFetchedAtUtc: new Date().toISOString(),
        calendars: [{ id: "room-private", name: "会場用", primary: false }],
        resources: [{ resourceId: "room-a", resourceName: "茶室", resourceKind: "VENUE", enabled: true, opaqueCalendarId: "room-private", version: 1, syncStatus: connected ? "FRESH" : "STALE" }],
      } });
      return;
    }
    writes.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, json: { resourceId: "room-a", version: 2 } });
  });
  await page.goto("/host/calendar");
  await page.route("**/host/calendar/google/busy-calendar**", (route) => route.fulfill({ status: 200, json: { selectedCalendarId: "own", calendars: [{ id: "own", name: "自分", primary: true }] } }));
  await page.getByRole("button", { name: /^Google カレンダー、/ }).click();
  await page.getByRole("button", { name: "接続を切る" }).click();
  const dialog = page.getByRole("dialog", { name: "接続を切りますか？" });
  await expect(dialog).toContainText("つなぎ直すか「使わない」に変えるまで、新しい予約を止めます");
  await expect(dialog).toContainText("Google に予定がある時間にも予約が入るようになります");
  await dialog.getByRole("button", { name: "接続を切る" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Google カレンダー", exact: true }).getByRole("status").filter({ hasText: /^保存しました$/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "Google でつなぐ" })).toBeVisible();
  await page.getByRole("checkbox", { name: "使う" }).uncheck();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  // The disconnect's 保存しました may still be on screen: wait for this save's own status.
  await expect(page.getByRole("status").filter({ hasText: /^保存しました。反映を確認中です。$/ })).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ resourceId: "room-a", enabled: false, expectedVersion: 1 });
  expect(writes[0]?.providerId).toEqual(expect.any(String));
});

test("channel labels never turn old observations into a successful reflection", async ({ page }) => {
  await signIn(page);
  let paused = false;
  await stubCalendar(page, async (route) => {
    if (route.request().method() === "POST") {
      paused = true;
      await route.fulfill({ status: 200, json: { occurrenceId: occurrence().id, version: 1 } });
    } else await route.fulfill({ status: 200, json: calendarData(occurrence(today(), paused ? "CLOSED" : "OPEN")) });
  });
  await stubChannels(page, (route) => route.fulfill({ status: 200, json: { channels: [{ occurrenceId: occurrence().id, site: "Synthetic OTA", desired: "CLOSED", observed: "CLOSED", label: "PENDING", lastVerifiedAtUtc: "2099-01-01T00:00:00.000Z" }] } }));
  await page.goto(WEEK);
  await page.getByRole("button", { name: /合成の料理体験/ }).click();
  const dialog = detailOf(page);
  await expect(dialog.getByRole("button", { name: /^掲載先/ }).getByText("反映待ち", { exact: true })).toBeVisible();
  await expect(dialog.getByText("反映済み", { exact: true })).toHaveCount(0);
  await dialog.getByText("掲載先", { exact: true }).click();
  await expect(dialog.getByText("Synthetic OTA", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "詳細へ戻る" }).click();
  await dialog.getByRole("switch", { name: "予約受付" }).click();
  await expect(dialog.getByRole("status")).toContainText("受付を休止しました");
  await expect(dialog.getByRole("switch", { name: "予約受付" })).not.toBeChecked();
  await expect(dialog.getByRole("button", { name: /^掲載先/ }).getByText("反映待ち", { exact: true })).toBeVisible();
});

test("Airbnb propagation shows checking until the exact occurrence is synced", async ({ page }) => {
  await signIn(page);
  let label = "CHECKING";
  await stubCalendar(page, (route) => route.fulfill({ status: 200, json: calendarData(occurrence()) }));
  await stubChannels(page, (route) => route.fulfill({ status: 200, json: { channels: [
    { occurrenceId: occurrence().id, site: "Airbnb", desired: "OPEN", label },
  ] } }));
  await page.goto(WEEK);
  await page.getByRole("button", { name: /合成の料理体験/ }).click();
  const dialog = detailOf(page);
  await expect(dialog.getByRole("button", { name: /^掲載先/ }).getByText("確認中", { exact: true })).toBeVisible();
  await expect(dialog.getByText("反映済み", { exact: true })).toHaveCount(0);
  await dialog.getByText("掲載先", { exact: true }).click();
  await expect(dialog.getByText("Airbnb", { exact: true })).toBeVisible();
  label = "SYNCED";
  await page.reload();
  await page.getByRole("button", { name: /合成の料理体験/ }).click();
  await expect(dialog.getByRole("button", { name: /^掲載先/ }).getByText("反映済み", { exact: true })).toBeVisible();
});

test("Airbnb setup does not claim settings are unchanged when a write result is unknown", async ({ page }) => {
  await signIn(page);
  await stubCalendar(page, (route) => route.fulfill({ status: 200, json: calendarWith([occurrence()], {
    google: { connected: true, canManage: true, blockingEnabled: false, syncStatus: "FRESH" },
  }) }));
  await page.route("**/host/calendar/google-output/options**", (route) => route.fulfill({ status: 200, json: {
    connected: true,
    candidates: [{ listingId: "airbnb-listing", accountDisplayName: "合成アカウント", mappingVersion: 1, localDate: today() }],
  } }));
  await page.route("**/host/calendar/google-output", (route) => route.abort("connectionreset"));
  await page.goto(WEEK);
  await page.getByRole("button", { name: /合成の料理体験/ }).click();
  const detail = detailOf(page);
  await detail.getByRole("button", { name: "Airbnb連携", exact: true }).click();
  await detail.getByRole("button", { name: "カレンダーを準備", exact: true }).click();
  const unknown = detail.getByRole("alert");
  await expect(unknown).toContainText("操作の結果を確認できていません");
  await expect(unknown).toContainText("連携設定が変わったかは分かりません");
  await expect(unknown).not.toContainText("変わっていません");
  await expect(detail.getByRole("button", { name: "状態を確認", exact: true })).toBeVisible();
});

test("saving invalidates a previously synced channel until the new read finishes", async ({ page }) => {
  await signIn(page);
  let paused = false;
  let readsAfterSave = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await stubCalendar(page, async (route) => {
    if (route.request().method() === "POST") {
      paused = true;
      await route.fulfill({ status: 200, json: { version: 1 } });
    } else await route.fulfill({ status: 200, json: calendarData(occurrence(today(), paused ? "CLOSED" : "OPEN")) });
  });
  await stubChannels(page, async (route) => {
    if (paused) { readsAfterSave += 1; await gate; }
    await route.fulfill({ status: 200, json: { channels: [{ occurrenceId: occurrence().id, site: "Synthetic OTA", desired: paused ? "CLOSED" : "OPEN", label: paused ? "PENDING" : "SYNCED" }] } });
  });
  await page.goto(WEEK);
  await page.getByRole("button", { name: /合成の料理体験/ }).click();
  const dialog = detailOf(page);
  await expect(dialog.getByRole("button", { name: /^掲載先/ }).getByText("反映済み", { exact: true })).toBeVisible();
  await dialog.getByRole("switch", { name: "予約受付" }).click();
  await expect(dialog.getByRole("status")).toContainText("受付を休止しました");
  await expect(dialog.getByRole("switch", { name: "予約受付" })).not.toBeChecked();
  await expect.poll(() => readsAfterSave).toBeGreaterThan(0);
  await expect(dialog.getByText("反映済み", { exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: /^掲載先/ }).getByText("確認中", { exact: true })).toBeVisible();
  release();
  await expect(dialog.getByRole("button", { name: /^掲載先/ }).getByText("反映待ち", { exact: true })).toBeVisible();
});

test("channel read failures are a check-needed state, not an empty success", async ({ page }) => {
  await signIn(page);
  await stubCalendar(page, (route) => route.fulfill({ status: 200, json: calendarData() }));
  await stubChannels(page, (route) => route.fulfill({ status: 503, json: { error: "runtime_unavailable" } }));
  await page.goto(WEEK);
  await expect(page.getByRole("status").filter({ hasText: "掲載先の状態を読めませんでした。この回の受付には影響しません。読み直してください。" })).toHaveCount(1);
  await page.getByRole("button", { name: /合成の料理体験/ }).click();
  const dialog = detailOf(page);
  await expect(dialog.getByText("要確認", { exact: true })).toBeVisible();
  await expect(dialog.getByText("反映済み", { exact: true })).toHaveCount(0);
});

test("each channel state says what is happening and what to do, and a state that cannot be read has 読み直す (#866)", async ({ page }) => {
  await signIn(page);
  let label = "PENDING";
  let failing = false;
  let reads = 0;
  await stubCalendar(page, (route) => route.fulfill({ status: 200, json: calendarData() }));
  await stubChannels(page, (route) => {
    reads += 1;
    if (failing) return route.fulfill({ status: 503, json: { error: "runtime_unavailable" } });
    return route.fulfill({ status: 200, json: { channels: [{ occurrenceId: occurrence().id, site: "Synthetic OTA", desired: "OPEN", label }] } });
  });
  const openPane = async () => {
    await page.goto(WEEK);
    await page.getByRole("button", { name: /合成の料理体験/ }).click();
    await detailOf(page).getByRole("button", { name: /^掲載先/ }).click();
  };
  // Waiting for the site: nothing to do, and no button to read again.
  await openPane();
  const detail = detailOf(page);
  await expect(detail.getByText("この回の変更を掲載先へ送る順番を待っています。しばらくすると反映されます。することはありません。")).toBeVisible();
  await expect(detail.getByRole("button", { name: "読み直す" })).toHaveCount(0);
  // Something that does not apply: what happened, whom to ask, and the way to read again.
  label = "ERROR";
  await openPane();
  await expect(detail.getByText("掲載先に反映できていません。読み直しても変わらないときは、お問い合わせください。")).toBeVisible();
  await expect(detail.getByRole("link", { name: "NIHO に問い合わせ" }).or(detail.getByRole("link", { name: "NIHOに問い合わせ" }))).toBeVisible();
  await expect(detail.getByRole("button", { name: "読み直す" })).toBeVisible();
  // The channels could not be read at all: the notice above the calendar says it does not touch the booking, and reads again on request.
  failing = true;
  await page.goto(WEEK);
  const notice = page.getByRole("status").filter({ hasText: "掲載先の状態を読めませんでした。この回の受付には影響しません。読み直してください。" });
  await expect(notice).toBeVisible();
  const before = reads;
  failing = false;
  await notice.getByRole("button", { name: "読み直す" }).click();
  await expect.poll(() => reads).toBeGreaterThan(before);
  await expect(notice).toHaveCount(0);
});

test("a day with four or more occurrences says the switch goes on sideways, and shows the chosen one (#866)", async ({ page }) => {
  await signIn(page);
  await page.clock.install({ time: FIXED_NOW });
  const items = [9, 11, 13, 15, 17, 19].map((hour) => occurrenceOn("2026-12-05", hour, { id: `o-${hour}`, sourceLocalDate: "2026-12-05", experienceTitle: `合成の体験${hour}` }));
  await stubCalendar(page, (route) => route.fulfill({ status: 200, json: calendarWith(items, { rules: [repeating] }) }));
  await page.goto("/host/calendar");
  await monthCell(page, "2026-12-05").click();
  if (isPhone(page)) await page.locator('section[aria-label$="の開催"] li button').first().click();
  const detail = detailOf(page);
  const hint = detail.getByText("この日の開催は6件あります。横にすべらせると、続きが見えます。");
  const group = detail.getByRole("group", { name: /の開催$/ });
  await expect(group).toBeVisible();
  await expect(hint).toBeVisible();
  await expect(detail.locator('[data-scroll-more="right"]')).toBeVisible();
  // Choosing the last one brings it into view; the fade on the right is then gone.
  await group.evaluate((element) => { element.scrollLeft = element.scrollWidth; });
  await expect(detail.locator('[data-scroll-more="right"]')).toHaveCount(0);
  await expect(detail.locator('[data-scroll-more="left"]')).toBeVisible();
  await group.getByRole("button", { name: "19:00" }).click();
  await expect(group.getByRole("button", { name: "19:00" })).toHaveAttribute("aria-pressed", "true");
  await expect(group.getByRole("button", { name: "19:00" })).toBeInViewport({ ratio: 0.9 });
});

test("preview and VIEWER cannot mutate", async ({ page }) => {
  await signIn(page);
  let posts = 0;
  await stubCalendar(page, async (route) => {
    if (route.request().method() === "POST") { posts += 1; await route.fulfill({ status: 403 }); }
    else await route.fulfill({ status: 200, json: calendarData(occurrence(), false, true) });
  });
  await page.goto(WEEK);
  await expect(page.getByRole("button", { name: "開催日を追加", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: /合成の料理体験/ }).click();
  const dialog = detailOf(page);
  await expect(dialog).toContainText("このカレンダーは変更できません");
  await expect(dialog.getByRole("button", { name: /休止|再開|日時を変更/ })).toHaveCount(0);
  expect(posts).toBe(0);
});

test("a failed week read never exposes the previous range for editing", async ({ page }) => {
  await signIn(page);
  let failRead: "not_configured" | "unavailable" | null = null;
  await stubCalendar(page, async (route) => {
    if (failRead) await route.fulfill({ status: 503, json: { error: failRead === "not_configured" ? "calendar_not_configured" : "calendar_unavailable" } });
    else await route.fulfill({ status: 200, json: calendarData() });
  });
  await page.goto(WEEK);
  await expect(page.getByRole("button", { name: /合成の料理体験/ })).toBeVisible();
  failRead = "not_configured";
  await page.getByRole("button", { name: "次の週" }).press("Enter");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("準備しています");
  // Not set up yet is told apart from a fault that is only here for now (#866).
  failRead = "unavailable";
  await page.getByRole("button", { name: "再読込" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("いまカレンダーを読み込めません");
  await expect(page.getByText("合成の料理体験", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "開催日を追加", exact: true })).toBeDisabled();
  failRead = null;
  await page.getByRole("button", { name: "再読込" }).click();
  if (page.viewportSize()!.width >= 1024) await expect(page.getByRole("region", { name: "週カレンダー" })).toBeVisible();
  else await expect(page.getByRole("group", { name: "日を選ぶ" })).toBeVisible();
});

test("an aborted old week response cannot replace the current week", async ({ page }) => {
  await signIn(page);
  const nextWeek = addDays(startOfWeek(today()), 7);
  let nextRequested = false;
  let delayedFinished = false;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await stubCalendar(page, async (route) => {
    const fromDate = new URL(route.request().url()).searchParams.get("fromDate");
    const data = calendarData();
    if (fromDate === nextWeek) {
      nextRequested = true;
      await gate;
      try {
        await route.fulfill({ status: 200, json: { ...data, experiences: [{ id: "sample-experience", title: "古い週の体験" }], occurrences: data.occurrences.map((item) => ({ ...item, experienceTitle: "古い週の体験" })) } });
      } catch { /* The AbortController may have already ended this request. */ }
      delayedFinished = true;
      return;
    }
    await route.fulfill({ status: 200, json: { ...data, experiences: [{ id: "sample-experience", title: "現在の週の体験" }], occurrences: data.occurrences.map((item) => ({ ...item, experienceTitle: "現在の週の体験" })) } });
  });
  await page.goto(WEEK);
  await expect(page.getByRole("button", { name: /現在の週の体験/ })).toBeVisible();
  await page.getByRole("button", { name: "次の週" }).press("Enter");
  await expect.poll(() => nextRequested).toBe(true);
  await page.getByRole("button", { name: "前の週" }).press("Enter");
  await expect(page.getByRole("button", { name: /現在の週の体験/ })).toBeVisible();
  release();
  await expect.poll(() => delayedFinished).toBe(true);
  await expect(page.getByText("古い週の体験", { exact: true })).toHaveCount(0);
});

test("Google busy continuing into the selected JST day is clipped", async ({ page }) => {
  await signIn(page);
  await stubCalendar(page, async (route) => {
    const data = calendarData();
    await route.fulfill({ status: 200, json: { ...data, busyIntervals: [{ startUtc: `${addDays(today(), -1)}T14:00:00.000Z`, endUtc: `${today()}T02:00:00.000Z` }] } });
  });
  await page.goto(WEEK);
  await expect(page.getByRole("note", { name: /00:00–11:00 予定あり/ })).toBeVisible();
});

test("a moved occurrence keeps its time through pause and reopen", async ({ page }) => {
  await signIn(page);
  const movedDay = addDays(today(), 1);
  let item = occurrence();
  const actions: string[] = [];
  await stubCalendar(page, async (route) => {
    if (route.request().method() === "GET") { await route.fulfill({ status: 200, json: calendarData(item) }); return; }
    const body = route.request().postDataJSON() as Record<string, unknown>;
    actions.push(String(body.action));
    if (body.action === "rescheduleOccurrence") item = occurrence(String(body.localDate));
    if (body.action === "setSalesState") item = occurrence(movedDay, body.desiredState === "CLOSED" ? "CLOSED" : "OPEN");
    await route.fulfill({ status: 200, json: { occurrenceId: item.id, version: 1 } });
  });
  await page.goto(WEEK);
  await page.getByRole("button", { name: /合成の料理体験/ }).click();
  const dialog = detailOf(page);
  await dialog.getByRole("button", { name: /^日時/ }).click();
  await dialog.getByLabel("日付").fill(movedDay);
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("button", { name: /合成の料理体験/ }).click();
  await expect(dialog).toContainText("10:00–11:00");
  await dialog.getByRole("switch", { name: "予約受付" }).click();
  await expect(dialog.getByRole("switch", { name: "予約受付" })).not.toBeChecked();
  await expect(dialog).toContainText("10:00–11:00");
  await dialog.getByRole("switch", { name: "予約受付" }).click();
  await expect(dialog.getByRole("switch", { name: "予約受付" })).toBeChecked();
  if (!isWide(page)) await dialog.getByRole("button", { name: "閉じる" }).click();
  await expect(page.getByRole("button", { name: /合成の料理体験.*受付中/ })).toBeVisible();
  expect(actions).toEqual(["rescheduleOccurrence", "setSalesState", "setSalesState"]);
});

test("provider route switching unmounts the old dialog and product", async ({ page }) => {
  await signIn(page);
  await stubCalendar(page, async (route) => {
    const providerId = new URL(route.request().url()).searchParams.get("providerId");
    const next = calendarData();
    const title = providerId === "sample-provider-studio" ? "合成の工房体験" : "合成の料理体験";
    await route.fulfill({ status: 200, json: { ...next, experiences: [{ id: "sample-experience", title }], occurrences: next.occurrences.map((item) => ({ ...item, experienceTitle: title })) } });
  });
  await page.goto("/host/calendar?providerId=sample-provider-kitchen&view=week");
  await page.getByRole("button", { name: /合成の料理体験/ }).click();
  await expect(detailOf(page)).toContainText("合成の料理体験");
  await page.goto("/host/calendar?providerId=sample-provider-studio&view=week");
  // The old link's host is kept chosen (#964); the address keeps only the view.
  await expect(page).toHaveURL(/\/host\/calendar\?view=week$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /合成の工房体験/ })).toBeVisible();
  await expect(page.getByText("合成の料理体験", { exact: true })).toHaveCount(0);
});

test("operator calendar omits private counts and Google controls while keeping availability actions", async ({ page }, testInfo) => {
  await signIn(page);
  let paused = false;
  const actions: Record<string, unknown>[] = [];
  await stubCalendar(page, async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON(); actions.push(body); paused = body.desiredState === "CLOSED";
      await route.fulfill({ status: 200, json: { occurrenceId: occurrence().id, version: 1 } }); return;
    }
    const own = { ...occurrence(today(), paused ? "CLOSED" : "OPEN"), availableSeats: undefined, confirmedSeats: undefined, heldSeats: undefined };
    await route.fulfill({ status: 200, json: { ...calendarData(), scope: "OPERATOR",
      occurrences: [{ ...own, canReschedule: false }], google: { connected: false, canManage: false, blockingEnabled: false, syncStatus: "STALE" } } });
  });
  await page.goto(WEEK);
  await expect(page.getByRole("button", { name: /合成の料理体験/ })).toBeVisible();
  await expect(page.getByText("Google カレンダー", { exact: true })).toHaveCount(0);
  await expect(page.getByText("予約あり", { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await testInfo.attach("operator-calendar-synthetic", { body: await page.screenshot({ path: testInfo.outputPath("operator-calendar.png") }), contentType: "image/png" });
  await page.getByRole("button", { name: /合成の料理体験/ }).click();
  const dialog = detailOf(page);
  await expect(dialog.getByRole("button", { name: "日時を変更" })).toHaveCount(0);
  await expect(dialog.getByText(/定員|名|人/)).toHaveCount(0);
  const toggle = dialog.getByRole("switch", { name: "予約受付" });
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  expect(actions.map((item) => item.desiredState)).toEqual(["CLOSED", "OPEN"]);
});

test("invitation clears the secret from the URL and shows a readable invalid state", async ({ page }, testInfo) => {
  const id = "00000000-0000-4000-8000-000000000001";
  const secret = "Z".repeat(43);
  await page.route(`**/host/invitations/${id}/prepare`, (route) => route.fulfill({ status: 403, json: { error: "invalid_invitation" } }));
  await page.goto(`/host/invitations/${id}#${secret}`);
  await expect(page.getByRole("heading", { name: "体験への招待" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("期限");
  expect(page.url()).not.toContain(secret);
  expect(page.url()).not.toContain("#");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await testInfo.attach("invitation-invalid-synthetic", { body: await page.screenshot({ path: testInfo.outputPath("invitation-invalid.png") }), contentType: "image/png" });
});


test("short adjacent slots keep separate clickable lanes", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "calendar-desktop", "Desktop time grid only");
  await signIn(page);
  await stubCalendar(page, async (route) => {
    const item = occurrence();
    const start = Date.parse(item.startUtc);
    await route.fulfill({ status: 200, json: { ...calendarData(), occurrences: [
      { ...item, id: "short-a", experienceTitle: "短い枠A", durationMinutes: 30, endUtc: new Date(start + 30 * 60_000).toISOString() },
      { ...item, id: "short-b", experienceTitle: "短い枠B", durationMinutes: 30, startUtc: new Date(start + 30 * 60_000).toISOString() },
    ] } });
  });
  await page.goto(WEEK);
  const a = page.getByRole("button", { name: /短い枠A/ });
  const b = page.getByRole("button", { name: /短い枠B/ });
  await expect(a).toBeVisible();
  await expect(b).toBeVisible();
  const boxA = (await a.boundingBox())!;
  const boxB = (await b.boundingBox())!;
  expect(boxA.height).toBeGreaterThanOrEqual(44);
  expect(boxB.height).toBeGreaterThanOrEqual(44);
  expect(boxA.x + boxA.width <= boxB.x || boxB.x + boxB.width <= boxA.x || boxA.y + boxA.height <= boxB.y || boxB.y + boxB.height <= boxA.y).toBe(true);
  await a.click();
  await expect(detailOf(page)).toContainText("短い枠A");
});

test("the current week fits on a phone, groups overlaps, and opens add from a free time", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "calendar-mobile-360", "Runs at 390×844 on the touch project");
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const own = occurrence();
  const second = { ...own, id: "second-occurrence", experienceId: "second", experienceTitle: "合成のお茶体験" };
  const experiences = [...calendarData().experiences, { id: "second", title: second.experienceTitle }, { id: "third", title: "合成の工芸体験" }];
  const futureDay = addDays(today(), 7);
  await stubCalendar(page, async (route) => {
    const request = route.request();
    if (request.method() === "POST") { await route.fulfill({ status: 201, json: { id: "new", version: 1 } }); return; }
    const from = new URL(request.url()).searchParams.get("fromDate");
    await route.fulfill({ status: 200, json: { ...calendarData(), experiences, occurrences: from === startOfWeek(today()) ? [own, second] : [] } });
  });
  await page.goto(WEEK);
  await expect(page.getByRole("button", { name: /2件の日表示/ })).toBeVisible();
  const scroll = page.locator("[data-calendar-scroll]");
  await expect.poll(() => scroll.evaluate((element) => element.scrollHeight - element.clientHeight)).toBe(0);
  await page.getByRole("button", { name: /2件の日表示/ }).click();
  await expect(page.getByRole("button", { name: /合成の料理体験/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /合成のお茶体験/ })).toBeVisible();
  await page.getByRole("button", { name: "週", exact: true }).click();
  await page.getByRole("button", { name: "次の週", exact: true }).press("Enter");
  const cell = page.locator(`[data-calendar-cell="${futureDay}T18:00"]`);
  await cell.tap();
  await expect(cell).toContainText("18:00");
  await cell.tap();
  const dialog = page.getByRole("dialog", { name: "開催日を追加" });
  await expect(dialog.getByLabel("開始", { exact: true })).toHaveValue("18:00");
  const post = page.waitForRequest((request) => request.method() === "POST" && request.url().includes("/host/calendar/data"));
  await dialog.getByRole("button", { name: /に追加$/ }).click();
  expect((await post).postDataJSON().rule).toMatchObject({ startsOn: futureDay, localStartTime: "18:00" });
  await expect(page.getByText("追加しました", { exact: true })).toBeVisible();
});

test("short mobile week states fit inside compact slots and keep their full accessible label", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "calendar-mobile-360", "Runs at 390×844 on the touch project");
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const item = occurrence(today(), "OPEN", "EXTERNAL_RESERVATION_READ_UNAVAILABLE");
  await stubCalendar(page, (route) => route.fulfill({ status: 200, json: calendarData(item) }));
  await page.goto(WEEK);
  const slot = page.getByRole("button", { name: /合成の料理体験/ });
  const compactState = slot.locator("span.md\\:hidden");
  await expect(compactState).toHaveText("確認");
  await expect(slot).toHaveAccessibleName(/確認待ち/);
  expect(await compactState.evaluate((element) => getComputedStyle(element).fontSize)).toBe("14px");
  const slotBox = (await slot.boundingBox())!;
  const stateBox = (await compactState.boundingBox())!;
  expect(slotBox.height).toBeGreaterThanOrEqual(44);
  expect(slotBox.height).toBeLessThan(60);
  expect(stateBox.x).toBeGreaterThanOrEqual(slotBox.x);
  expect(stateBox.x + stateBox.width).toBeLessThanOrEqual(slotBox.x + slotBox.width);
  expect(await slot.evaluate((element) => element.scrollHeight)).toBeLessThanOrEqual(await slot.evaluate((element) => element.clientHeight));
});

test("month dates are read separately and narrow or wide toolbars fit three experiences", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "calendar-desktop", "Exercises all requested CSS widths in one project");
  await signIn(page);
  const dates: number[] = [];
  const experiences = [...calendarData().experiences, { id: "second", title: "合成の茶会体験" }, { id: "third", title: "合成の工芸体験" }];
  await stubCalendar(page, async (route) => {
    const params = new URL(route.request().url()).searchParams;
    dates.push(Math.round((Date.parse(params.get("toDate")!) - Date.parse(params.get("fromDate")!)) / 86_400_000));
    await route.fulfill({ status: 200, json: { ...calendarData(), experiences } });
  });
  await page.goto("/host/calendar?providerId=sample-provider-kitchen&experience=sample-experience&view=week");
  const filter = page.getByRole("button", { name: "絞り込み中" });
  await expect(filter).toBeVisible();
  for (const width of [320, 360, 390, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    const add = await page.getByRole("button", { name: "開催日を追加", exact: true }).boundingBox();
    const link = await page.getByRole("button", { name: /^Google カレンダー、/ }).boundingBox();
    expect(add!.x + add!.width).toBeLessThanOrEqual(width);
    expect(Math.abs(add!.y + add!.height / 2 - (link!.y + link!.height / 2))).toBeLessThanOrEqual(2);
  }
  expect(dates).toContain(6);
  expect(dates.every((span) => span === 6)).toBe(true);
  const weeklyReads = dates.length;
  const month = page.getByRole("button", { name: /^\d{1,2}月$/ });
  await month.click();
  const picker = page.getByRole("dialog", { name: "月のカレンダー" });
  await expect(picker.locator("[data-month-day]")).toHaveCount(42);
  await expect(picker.locator(`[data-month-day="${today()}"]`)).toHaveAccessibleName(/開催あり/);
  expect(dates.slice(weeklyReads)).toContain(41);
  expect(dates.slice(weeklyReads).every((span) => span === 41)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(month).toBeFocused();
});

test("sales changes keep the current switch until accepted and undo uses the reread version", async ({ page }) => {
  await signIn(page);
  let paused = false;
  let allow!: () => void;
  const firstWrite = new Promise<void>((resolve) => { allow = resolve; });
  const writes: Record<string, unknown>[] = [];
  await stubCalendar(page, async (route) => {
    if (route.request().method() === "GET") {
      const item = occurrence(today(), paused ? "CLOSED" : "OPEN");
      await route.fulfill({ status: 200, json: calendarData({ ...item, ...(paused ? { salesStateVersion: 1 as const } : {}) }) });
      return;
    }
    const body = route.request().postDataJSON();
    writes.push(body);
    if (writes.length === 1) {
      await firstWrite;
      await route.fulfill({ status: 400, json: { error: "invalid_input" } });
      return;
    }
    paused = body.desiredState === "CLOSED";
    await route.fulfill({ status: 200, json: { occurrenceId: occurrence().id, version: 77 } });
  });
  await page.goto(WEEK);
  const slot = page.getByRole("button", { name: /合成の料理体験/ });
  await slot.press("Enter");
  const dialog = detailOf(page);
  const toggle = dialog.getByRole("switch", { name: "予約受付" });
  await toggle.press("Space");
  await expect(toggle).toBeChecked();
  await expect(toggle).toBeDisabled();
  allow();
  await expect(dialog.getByRole("alert")).toContainText("入力を確認してください");
  await expect(toggle).toBeChecked();
  await toggle.press("Space");
  await expect(toggle).not.toBeChecked();
  const undo = dialog.getByRole("button", { name: "元に戻す" });
  await expect(undo).toBeEnabled();
  await undo.press("Enter");
  await expect(toggle).toBeChecked();
  expect(writes.map(({ desiredState, expectedVersion }) => ({ desiredState, expectedVersion }))).toEqual([
    { desiredState: "CLOSED", expectedVersion: null },
    { desiredState: "CLOSED", expectedVersion: null },
    { desiredState: "OPEN", expectedVersion: 1 },
  ]);
  if (!isWide(page)) {
    await page.keyboard.press("Escape");
    await expect(slot).toBeFocused();
  }
});

test("a late Google read is read again by the screen itself: 確認しています first, the button and whom to ask only after it did not help (#860)", async ({ page }) => {
  await signIn(page);
  let reads = 0;
  let google: Record<string, unknown> = { connected: true, canManage: true, blockingEnabled: true, syncStatus: "STALE" };
  await page.clock.install();
  await stubCalendar(page, (route) => { reads += 1; return route.fulfill({ status: 200, json: { ...calendarData(), google } }); });
  await page.goto("/host/calendar");
  const line = page.getByRole("status").filter({ hasText: /^Google の予定を確認しています$/ });
  await expect(line).toBeVisible();
  // Waiting is not the attention colour, offers nothing to press, and never says 要確認.
  await expect(page.getByRole("button", { name: "Google カレンダー、確認中" })).toBeVisible();
  await expect(page.getByRole("button", { name: "いま確認する" })).toHaveCount(0);
  await expect(page.getByText("要確認")).toHaveCount(0);
  expect(await page.locator("[data-host-notice]").first().evaluate((element) => getComputedStyle(element).color)).not.toBe("");
  const first = reads;
  // It reads again by itself (quietly: the calendar stays as it is, nothing locks) and the line goes once the read is current.
  google = { ...google, syncStatus: "FRESH" };
  await page.clock.runFor(8_500);
  await expect.poll(() => reads).toBeGreaterThan(first);
  await expect(line).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Google カレンダー、接続中" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "カレンダー" })).toBeVisible();
});

test("a Google read that stays late after the screen read again says so, offers 「いま確認する」 to the OWNER and tells the others whom to ask (#860)", async ({ page }) => {
  await signIn(page);
  let reads = 0;
  let google: Record<string, unknown> = { connected: true, canManage: true, blockingEnabled: true, syncStatus: "STALE" };
  await page.clock.install();
  await stubCalendar(page, (route) => { reads += 1; return route.fulfill({ status: 200, json: { ...calendarData(), google } }); });
  await page.goto("/host/calendar");
  await expect(page.getByRole("status").filter({ hasText: /^Google の予定を確認しています$/ })).toBeVisible();
  /** The three quiet reads, one after the other: each timer is set only once the last read is back. */
  const readAgainThreeTimes = async () => {
    for (let round = 1; round <= 3; round += 1) {
      const before = reads;
      // The timer is set after the last read is drawn, which can be after this point: keep the clock moving until the next read goes out.
      await expect.poll(async () => { if (reads === before) await page.clock.runFor(1_000); return reads; }, { intervals: [50], timeout: 10_000 }).toBeGreaterThan(before);
    }
  };
  await readAgainThreeTimes();
  const quiet = page.locator('[data-host-notice="quiet"]').filter({ hasText: "Google の予定をまだ確認できていません。確認できるまで、新しい予約を止めています" });
  await expect(quiet).toBeVisible();
  await expect(quiet.getByRole("button", { name: "いま確認する" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Google カレンダー、未確認" })).toBeVisible();
  // It stops reading after three: no more requests however long it waits.
  const settled = reads;
  await page.clock.runFor(60_000);
  expect(reads).toBe(settled);
  google = { ...google, canManage: false };
  await page.reload();
  await expect(page.getByRole("status").filter({ hasText: /^Google の予定を確認しています$/ })).toBeVisible();
  await readAgainThreeTimes();
  await expect(page.getByText("オーナーに確認を頼んでください")).toBeVisible();
  await expect(page.getByRole("button", { name: "いま確認する" })).toHaveCount(0);
});

// ── 月（#839）: 月が既定、右の列（スマホは下のシート）、保存中は別の日・回へ移れない ─────────────────────────────────────────────

const WEEKDAY_NAMES = "月火水木金土日";
const dayName = (day: string) => `${Number(day.slice(5, 7))}月${Number(day.slice(8))}日（${WEEKDAY_NAMES[(new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7]}）`;
/** The days of this week are always in the month grid, whatever today's date is. */
const weekDay = (index: number) => addDays(startOfWeek(today()), index);
const occurrenceOn = (day: string, hour: number, over: Record<string, unknown> = {}) => ({
  ...occurrence(day), id: `occurrence-${day}-${hour}`, localStartTime: `${hour}:00`, startUtc: instant(day, hour), endUtc: instant(day, hour + 1), ...over,
});
const calendarWith = (items: readonly Record<string, unknown>[], extras: Record<string, unknown> = {}) => ({ ...calendarData(), occurrences: items, ...extras });
const monthCell = (page: Page, day: string) => page.locator(`[data-month-day="${day}"]:visible`);
const isPhone = (page: Page) => page.viewportSize()!.width < 768;
/** Choose a day (and, on a phone, its first row) so that its detail is in front: the column beside the calendar, or the sheet. */
async function openDay(page: Page, day: string) {
  await monthCell(page, day).click();
  if (isPhone(page)) await page.locator('section[aria-label$="の開催"] li button').first().click();
  await expect(detailOf(page)).toBeVisible();
}

test("the view is in the address and remembered: the address wins, the last one used is the next default, back returns", async ({ page }) => {
  await signIn(page);
  await stubCalendar(page, (route) => route.fulfill({ status: 200, json: calendarData() }));
  await page.goto("/host/calendar?view=day");
  await expect(page.getByRole("region", { name: /日カレンダー/ })).toBeVisible();
  await viewSwitch(page).getByRole("button", { name: "週", exact: true }).click();
  await expect(page).toHaveURL(/[?&]view=week/);
  await expect(page.getByRole("region", { name: "週カレンダー" })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/[?&]view=day/);
  await expect(page.getByRole("region", { name: /日カレンダー/ })).toBeVisible();
  // No view in the address: the last one used. Something that is not a view: the same.
  await page.goto("/host/calendar");
  await expect(page.getByRole("region", { name: "週カレンダー" })).toBeVisible();
  await expect(page).toHaveURL(/[?&]view=week/);
  await page.goto("/host/calendar?view=year");
  await expect(page.getByRole("region", { name: "週カレンダー" })).toBeVisible();
  await expect(viewSwitch(page).getByRole("button", { name: "週", exact: true })).toHaveAttribute("aria-pressed", "true");
  // An old link's host is kept chosen and leaves the address (#964); its view stays, and switching keeps the address free of it.
  await page.goto("/host/calendar?view=month&providerId=sample-provider-kitchen");
  await expect(page).toHaveURL(/\/host\/calendar\?view=month$/);
  await expect(page.getByRole("group", { name: "日付を選ぶ", exact: true })).toBeVisible();
  await viewSwitch(page).getByRole("button", { name: "日", exact: true }).click();
  await expect(page).toHaveURL(/[?&]view=day/);
  expect(new URL(page.url()).searchParams.get("providerId")).toBeNull();
});

test("the month shows what each day holds, and the chosen day is in front without a second tap on a wide screen", async ({ page }) => {
  await signIn(page);
  const [mon, tue, wed, thu, fri] = [0, 1, 2, 3, 4].map(weekDay) as [string, string, string, string, string];
  await stubCalendar(page, (route) => route.fulfill({ status: 200, json: calendarWith([
    ...[10, 12, 14, 16, 18].map((hour) => occurrenceOn(mon, hour)),
    occurrenceOn(wed, 18, { availabilityReason: "INSUFFICIENT_CAPACITY", availableSeats: 0, confirmedSeats: 4 }),
    occurrenceOn(thu, 18, { status: "CLOSED", availabilityReason: "MANUALLY_CLOSED", availableSeats: 0, salesStateVersion: 1 }),
  ], { busyIntervals: [{ startUtc: instant(tue, 10), endUtc: instant(tue, 12) }] }) }));
  await page.goto("/host/calendar");
  // A PC day is named by its own text (the figures seen, then what they lack); a phone's day, which shows only a number, by its whole label.
  if (isPhone(page)) await expect(monthCell(page, mon)).toHaveAccessibleName(/10:00 合成の料理体験 0 \/ 4人、12:00 合成の料理体験 0 \/ 4人.*18:00 合成の料理体験 0 \/ 4人/);
  else await expect(monthCell(page, mon)).toHaveAccessibleName(/10:00 0 \/ 4人.*12:00 0 \/ 4人.*14:00 0 \/ 4人.*合成の料理体験.*ほかの回 16:00 0 \/ 4人、18:00 0 \/ 4人/);
  await expect(monthCell(page, tue)).toHaveAccessibleName(/Google の予定あり/);
  await expect(monthCell(page, wed)).toHaveAccessibleName(/満席/);
  await expect(monthCell(page, thu)).toHaveAccessibleName(/休止/);
  await expect(monthCell(page, fri)).toHaveAccessibleName(/開催なし/);
  if (isPhone(page)) {
    await expect(monthCell(page, mon)).toHaveAccessibleName(/、受付中$/);
    await expect(monthCell(page, wed)).toHaveAccessibleName(/、受付していません$/);
    await monthCell(page, wed).click();
    await expect(page.getByRole("heading", { name: dayName(wed) })).toBeVisible();
    await monthCell(page, fri).click();
    await expect(page.getByText("開催はありません", { exact: true }).locator("visible=true")).toBeVisible();
  } else {
    const more = page.getByRole("button", { name: /^ほか2件\s*、日表示で見る$/ });
    await expect(more).toBeVisible();
    expect((await more.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(monthCell(page, tue)).toContainText("予定あり");
    await expect(monthCell(page, wed)).toContainText("満席");
    await expect(monthCell(page, thu)).toContainText("休止");
    await monthCell(page, wed).click();
    await expect(monthCell(page, wed)).toHaveAttribute("aria-pressed", "true");
    await expect(detailOf(page).getByRole("heading", { name: dayName(wed) })).toBeVisible();
    await expect(detailOf(page)).toContainText("18:00–19:00");
    // Arrow keys move the focus; Enter chooses.
    await monthCell(page, wed).focus();
    await page.keyboard.press("ArrowRight");
    await expect(monthCell(page, thu)).toBeFocused();
    await expect(monthCell(page, thu)).toHaveAttribute("aria-pressed", "false");
    await page.keyboard.press("ArrowDown");
    await expect(monthCell(page, addDays(thu, 7))).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await expect(detailOf(page).getByRole("heading", { name: dayName(thu) })).toBeVisible();
    await expect(detailOf(page)).toContainText("受付を休止中");
    // A day with several occurrences: the switch between them is the shared segmented control; the first one is shown.
    await monthCell(page, mon).click();
    const picker = detailOf(page).getByRole("group", { name: /の開催$/ });
    await expect(picker.getByRole("button")).toHaveCount(5);
    await expect(picker.getByRole("button", { name: "10:00" })).toHaveAttribute("aria-pressed", "true");
    await picker.getByRole("button", { name: "16:00" }).click();
    await expect(picker.getByRole("button", { name: "16:00" })).toHaveAttribute("aria-pressed", "true");
    await expect(detailOf(page)).toContainText("16:00–17:00");
    // An empty day says so, with the one add action that starts on that day.
    // (A past day has no such action, #866: the empty day shown here is one in the grid that can still be added to.)
    const grid = await page.locator("[data-month-day]:visible").evaluateAll((cells) => cells.map((cell) => cell.getAttribute("data-month-day") ?? ""));
    const open = grid.find((day) => day > addDays(today(), 1) && ![mon, tue, wed, thu].includes(day)) ?? fri;
    await monthCell(page, open).click();
    await expect(detailOf(page).getByText("開催はありません", { exact: true })).toBeVisible();
    await detailOf(page).getByRole("button", { name: "この日に開催を追加" }).click();
    await expect(page.getByRole("dialog", { name: "開催日を追加" }).getByRole("button", { name: /^日付/ })).toContainText(`${Number(open.slice(5, 7))}月${Number(open.slice(8))}日`);
    await page.keyboard.press("Escape");
    // 「ほか N件」 goes to that day's own view, where all five are.
    await more.click();
    await expect(page).toHaveURL(/[?&]view=day/);
    await expect(page.getByRole("region", { name: new RegExp(`${Number(mon.slice(5, 7))}月${Number(mon.slice(8))}日.*の日カレンダー`) })).toBeVisible();
    await expect(page.getByRole("button", { name: /合成の料理体験/ })).toHaveCount(5);
  }
});

test("at 1403×671 the month's head and four weeks are in view, and the column of the day scrolls by itself", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "calendar-desktop", "The owner's own window; the other widths are checked by their projects");
  await page.setViewportSize({ width: 1403, height: 671 });
  await signIn(page);
  const items = [occurrenceOn(weekDay(2), 18)];
  await stubCalendar(page, (route) => route.fulfill({ status: 200, json: calendarWith(items) }));
  await page.goto("/host/calendar?view=month");
  await expect(page.getByRole("heading", { name: "カレンダー" })).toBeVisible();
  await expect(page.getByRole("button", { name: "開催日を追加", exact: true })).toBeInViewport({ ratio: 1 });
  const first = addDays(startOfWeek(`${today().slice(0, 7)}-01`), 0);
  // Every day of the first four weeks is fully in the window.
  for (const offset of [0, 6, 7, 13, 14, 20, 21, 27]) await expect(monthCell(page, addDays(first, offset)), `day ${offset}`).toBeInViewport({ ratio: 1 });
  const panel = page.locator("aside[data-host-side-panel]");
  await expect(panel).toBeVisible();
  const scrolls = await panel.evaluate((element) => ({ overflowY: getComputedStyle(element).overflowY, top: element.getBoundingClientRect().top, height: element.getBoundingClientRect().height }));
  expect(scrolls.overflowY).toBe("auto");
  expect(scrolls.top).toBeLessThanOrEqual(72);
  expect(scrolls.height).toBeLessThanOrEqual(671 - 72 + 1);
});

test("a day is never called empty while its data is still on the way", async ({ page }) => {
  await signIn(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await stubCalendar(page, async (route) => { await gate; await route.fulfill({ status: 200, json: calendarWith([]) }); });
  await page.goto("/host/calendar");
  await expect(page.getByRole("heading", { name: "カレンダー" })).toBeVisible();
  await expect(page.getByText("読み込んでいます…").first()).toBeVisible();
  await expect(page.getByText("開催はありません")).toHaveCount(0);
  await expect(monthCell(page, today())).not.toHaveAccessibleName(/開催なし/);
  release();
  await expect(page.getByText("開催はありません", { exact: true }).locator("visible=true")).toBeVisible();
  await expect(monthCell(page, today())).toHaveAccessibleName(/開催なし/);
});

test("while a save runs, nothing moves to another day, occurrence, period or view; the next day opens once it is done", async ({ page }) => {
  await signIn(page);
  const [mon, tue] = [weekDay(0), weekDay(1)] as [string, string];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let closed = false;
  const writes: Record<string, unknown>[] = [];
  await stubCalendar(page, async (route) => {
    if (route.request().method() === "POST") {
      writes.push(route.request().postDataJSON());
      await gate;
      closed = true;
      await route.fulfill({ status: 200, json: { occurrenceId: occurrenceOn(mon, 18).id, version: 1 } });
      return;
    }
    await route.fulfill({ status: 200, json: calendarWith([
      occurrenceOn(mon, 18, closed ? { status: "CLOSED", availabilityReason: "MANUALLY_CLOSED", availableSeats: 0, salesStateVersion: 1 } : {}), occurrenceOn(tue, 18),
    ]) });
  });
  await page.goto("/host/calendar");
  await openDay(page, mon);
  await detailOf(page).getByRole("switch", { name: "予約受付" }).click();
  await expect.poll(() => writes.length).toBe(1);
  await expect(page.getByText("保存しています。終わるまで、ほかの日や回へは移れません。")).toBeVisible();
  if (isPhone(page)) {
    // The sheet stays: it cannot be closed (button, Escape), and what is behind it does not move.
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByRole("button", { name: "閉じる" })).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeVisible();
  } else {
    await expect(page.getByRole("button", { name: "次の月" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "前の月" })).toBeDisabled();
    await expect(viewSwitch(page).locator("..")).toHaveAttribute("inert", "");
    // The cell says it is disabled (aria-disabled), so a real press is forced through: it must still change nothing.
    await monthCell(page, tue).click({ force: true });
    await expect(detailOf(page).getByRole("heading", { name: dayName(mon) })).toBeVisible();
    await expect(monthCell(page, tue)).toHaveAttribute("aria-pressed", "false");
    await expect(page).toHaveURL(/[?&]view=month/);
  }
  release();
  await expect(detailOf(page).getByRole("status").filter({ hasText: "受付を休止しました" })).toBeVisible();
  await expect(detailOf(page).getByRole("switch", { name: "予約受付" })).not.toBeChecked();
  if (isPhone(page)) {
    await page.getByRole("dialog").getByRole("button", { name: "閉じる" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await monthCell(page, tue).click();
    await expect(page.getByRole("heading", { name: dayName(tue) })).toBeVisible();
  } else {
    await monthCell(page, tue).click();
    await expect(detailOf(page).getByRole("heading", { name: dayName(tue) })).toBeVisible();
    await expect(page.getByRole("button", { name: "次の月" })).toBeEnabled();
  }
  expect(writes).toHaveLength(1);
});

test("while the result of a save is unknown, nothing moves or opens either (Google, add, filter included), until the same command is sent again", async ({ page }) => {
  await signIn(page);
  const [mon, tue] = [weekDay(0), weekDay(1)] as [string, string];
  const writes: Record<string, unknown>[] = [];
  const experiences = [{ id: "sample-experience", title: "合成の料理体験" }, { id: "second", title: "合成の茶会体験" }];
  await stubCalendar(page, async (route) => {
    if (route.request().method() === "POST") {
      writes.push(route.request().postDataJSON());
      if (writes.length === 1) await route.abort("connectionreset");
      else await route.fulfill({ status: 200, json: { occurrenceId: occurrenceOn(mon, 18).id, version: 1 } });
      return;
    }
    await route.fulfill({ status: 200, json: calendarWith([occurrenceOn(mon, 18), occurrenceOn(tue, 18)], { experiences, google: { connected: true, canManage: true, blockingEnabled: false, syncStatus: "FRESH" } }) });
  });
  await page.goto("/host/calendar");
  await openDay(page, mon);
  await detailOf(page).getByRole("switch", { name: "予約受付" }).click();
  const unknown = detailOf(page).getByRole("alert").filter({ hasText: "保存結果を確認できません" });
  await expect(unknown).toBeVisible();
  await expect(page.getByText("同じ内容で再送するまで、ほかの日や回へは移れません。")).toBeVisible();
  // Every entrance that used to clear this message is stopped, so 「同じ内容で再送」 stays where it is.
  await expect(page.getByRole("button", { name: /^Google カレンダー、/ })).toBeDisabled();
  await expect(page.getByRole("button", { name: "開催日を追加", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "絞り込み", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "次の月", exact: true })).toBeDisabled();
  // The line under the day is another way into the Google sheet (#860): it stops with the rest.
  const googleLine = detailOf(page).getByRole("button", { name: "Google カレンダーと接続中", exact: true });
  await expect(googleLine).toBeDisabled();
  if (isPhone(page)) {
    await expect(page.getByRole("dialog").getByRole("button", { name: "閉じる" })).toBeDisabled();
  } else {
    await googleLine.click({ force: true });
    await page.getByRole("button", { name: /^Google カレンダー、/ }).click({ force: true });
    await page.getByRole("button", { name: "開催日を追加", exact: true }).click({ force: true });
    await monthCell(page, tue).click({ force: true });
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(detailOf(page).getByRole("heading", { name: dayName(mon) })).toBeVisible();
    await expect(page.getByRole("button", { name: "次の月" })).toBeDisabled();
    // The rows inside the detail do not open either; the unsent change is still the only thing that can happen.
    await expect(detailOf(page).getByRole("button", { name: /^繰り返し/ })).toHaveCount(0);
  }
  await expect(unknown).toBeVisible();
  await expect(detailOf(page).getByRole("button", { name: "同じ内容で再送" })).toBeEnabled();
  await detailOf(page).getByRole("button", { name: "同じ内容で再送" }).click();
  await expect(detailOf(page).getByRole("status").filter({ hasText: "受付を休止しました" })).toBeVisible();
  expect(writes).toHaveLength(2);
  expect(writes[1]).toEqual(writes[0]);
  await expect(page.getByRole("button", { name: /^Google カレンダー、/ })).toBeEnabled();
  await expect(googleLine).toBeEnabled();
  await expect(page.getByRole("button", { name: "絞り込み", exact: true })).toBeEnabled();
  if (isPhone(page)) await page.getByRole("dialog").getByRole("button", { name: "閉じる" }).click();
  await monthCell(page, tue).click();
  // A wide screen shows the day in its column; a phone, under the dots, in the list of the day.
  await expect(isPhone(page) ? page.getByRole("heading", { name: dayName(tue) }) : detailOf(page).getByRole("heading", { name: dayName(tue) })).toBeVisible();
});

for (const change of ["reschedule", "sales"] as const) {
  test(`a quiet re-read while Google is late never moves the version a ${change === "sales" ? "受付のスイッチ" : "日時の変更"} is saved against: what another screen saved meanwhile is refused as a conflict (#860)`, async ({ page }) => {
    await signIn(page);
    await page.clock.install();
    let serverVersion = 1;
    let reads = 0;
    const posts: Record<string, unknown>[] = [];
    const row = () => ({ ...occurrence(), overrideVersion: serverVersion, salesStateVersion: serverVersion });
    await stubCalendar(page, async (route) => {
      if (route.request().method() === "GET") {
        reads += 1;
        await route.fulfill({ status: 200, json: { ...calendarData(row()), google: { connected: true, canManage: true, blockingEnabled: true, syncStatus: serverVersion === 1 ? "STALE" : "FRESH" } } });
        return;
      }
      const body = route.request().postDataJSON() as Record<string, unknown>;
      posts.push(body);
      if (body.expectedVersion !== serverVersion) { await route.fulfill({ status: 409, json: { error: "conflict" } }); return; }
      await route.fulfill({ status: 200, json: { occurrenceId: row().id, version: serverVersion + 1 } });
    });
    await page.goto(WEEK);
    await page.getByRole("button", { name: /合成の料理体験/ }).click();
    const detail = detailOf(page);
    const late = page.getByRole("status").filter({ hasText: /^Google の予定を確認しています$/ });
    await expect(late).toBeVisible();
    if (change === "reschedule") {
      await detail.getByRole("button", { name: /^日時/ }).click();
      await detail.getByLabel("日付").fill(addDays(today(), 1));
    }
    // Another screen saves while this one is open (and Google's read becomes current): the quiet re-read comes back with the newer version.
    serverVersion = 2;
    const before = reads;
    await page.clock.runFor(8_500);
    await expect.poll(() => reads).toBeGreaterThan(before);
    await expect(late).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Google カレンダー、接続中" })).toBeVisible();
    if (change === "reschedule") {
      // The input is still there and still the one that was started.
      await expect(detail.getByLabel("日付")).toHaveValue(addDays(today(), 1));
      await detail.getByRole("button", { name: "保存", exact: true }).click();
    } else await detail.getByRole("switch", { name: "予約受付" }).click();
    await expect.poll(() => posts.length).toBe(1);
    // Saved against the version it was opened on, so the server refuses it; nothing was overwritten.
    expect(posts[0]).toMatchObject({ action: change === "sales" ? "setSalesState" : "rescheduleOccurrence", expectedVersion: 1 });
    await expect(page.getByText("別の変更が保存されました")).toBeVisible();
    expect(posts).toHaveLength(1);
  });
}

test("the six Google states say what is happening, what it does to bookings and what to do, the same in the button, the line under the day, the band and the sheet (#860)", async ({ page }) => {
  await signIn(page);
  const base = { connected: true, canManage: true, blockingEnabled: true, syncStatus: "FRESH" };
  let google: Record<string, unknown> = { ...base };
  let items: Record<string, unknown>[] = [];
  await stubCalendar(page, (route) => route.fulfill({ status: 200, json: { ...calendarWith(items), google } }));
  const states = async (state: Record<string, unknown>) => { google = { ...base, ...state }; await page.goto("/host/calendar"); await expect(page.getByRole("heading", { name: "カレンダー" })).toBeVisible(); await expect(page.getByText("読み込んでいます…")).toHaveCount(0); };
  // The line under the day lives in the column beside the calendar (from 1024px); below that the day's sheet holds it and opens on an occurrence, so the button is the way in.
  const footer = (name: string) => detailOf(page).getByRole("button", { name, exact: true });
  const wide = isWide(page);
  const openSheet = async (name: string) => { if (wide) await footer(name).click(); else await page.getByRole("button", { name: /^Google カレンダー、/ }).click(); };

  // 1. 接続中: no band; the line under the day and the button agree; it opens the sheet with the time of the last read.
  await states({ lastCheckedAt: new Date(Date.now() - 5 * 60_000).toISOString() });
  await expect(page.locator("[data-host-notice]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Google カレンダー、接続中" })).toBeVisible();
  if (wide) {
    await expect(footer("Google カレンダーと接続中")).toBeVisible();
    expect((await footer("Google カレンダーと接続中").boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await openSheet("Google カレンダーと接続中");
  const sheet = page.getByRole("dialog", { name: "Google カレンダー" });
  await expect(sheet.getByText("接続中", { exact: true })).toBeVisible();
  await expect(sheet.getByText(/^最後に確かめた時刻 \d+月\d+日 \d\d:\d\d$/)).toBeVisible();
  await expect(sheet.getByText("要確認")).toHaveCount(0);
  await page.keyboard.press("Escape");

  // 3. 読めない（FAILED）: a band that is announced, saying bookings are stopped, with both ways out in place.
  await states({ syncStatus: "FAILED" });
  const failed = page.getByRole("alert").filter({ hasText: "Google の予定を読めないため、新しい予約を止めています" });
  await expect(failed).toBeVisible();
  await expect(failed.getByRole("button", { name: "いま確認する" })).toBeVisible();
  await expect(failed.getByRole("link", { name: "つなぎ直す" })).toHaveAttribute("href", /\/host\/calendar\/google\/connect/);
  await expect(page.getByRole("button", { name: "Google カレンダー、読めません" })).toBeVisible();
  if (wide) await expect(footer("Google の予定を読めないため、新しい予約を止めています")).toBeVisible();
  // ...and for anyone but the OWNER, whom to ask instead of buttons.
  await states({ syncStatus: "FAILED", canManage: false });
  await expect(page.getByRole("alert").filter({ hasText: /新しい予約を止めています。オーナーに確認を頼んでください/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "いま確認する" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "つなぎ直す" })).toHaveCount(0);

  // 4. 接続が切れた: what happened, what it does to bookings, and the one way out. Even though the row says the read is current.
  await states({ needsReconnect: true });
  const lost = page.getByRole("alert").filter({ hasText: "Google との接続が切れました。新しい予約を止めています。いまの予約はそのままです" });
  await expect(lost).toBeVisible();
  await expect(lost.getByRole("link", { name: "つなぎ直す" })).toBeVisible();
  await expect(lost.getByRole("button", { name: "いま確認する" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Google カレンダー、接続が切れています" })).toBeVisible();

  // 5. 一部だけ: only a line, and only the day the read reaches; not an alarm.
  await states({ coveredThrough: "2027-12-02" });
  const partial = page.locator('[data-host-notice="quiet"]').filter({ hasText: "2027年12月2日より先は、Google の予定をまだ読んでいません" });
  await expect(partial).toBeVisible();
  await expect(partial.getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Google カレンダー、接続中" })).toBeVisible();
  // The same words as a band once an occurrence in view is really closed by it (確認待ち).
  items = [occurrenceOn(weekDay(2), 18, { availabilityReason: "GOOGLE_SYNC_UNAVAILABLE", availableSeats: 0 })];
  await states({ coveredThrough: "2027-12-02" });
  await expect(page.locator('[data-host-notice="warn"]').filter({ hasText: "より先は、Google の予定をまだ読んでいません" })).toBeVisible();
  items = [];

  // 6. 未接続: nothing to wait for; the OWNER is told how to connect, in the line and in the sheet; others are told whom to ask.
  await states({ connected: false, blockingEnabled: false, syncStatus: "STALE" });
  await expect(page.locator("[data-host-notice]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Google カレンダー、未接続" })).toBeVisible();
  await openSheet("Google カレンダーとつなぐ");
  await expect(page.getByRole("dialog", { name: "Google カレンダー" }).getByRole("link", { name: "Google でつなぐ" })).toBeVisible();
  await page.keyboard.press("Escape");
  await states({ connected: false, blockingEnabled: false, syncStatus: "STALE", canManage: false });
  await openSheet("Google カレンダーは未接続です");
  await expect(page.getByRole("dialog", { name: "Google カレンダー" }).getByText("つなげるのはオーナーです")).toBeVisible();
  await page.keyboard.press("Escape");

  // Never the old word, in any of them.
  await states({ syncStatus: "STALE" });
  await expect(page.getByText("要確認")).toHaveCount(0);
});

test("every view keeps its Japanese text in the role faces and weights, and no text under 14px", async ({ page }) => {
  await signIn(page);
  const [mon, tue] = [weekDay(0), weekDay(1)] as [string, string];
  await stubCalendar(page, (route) => route.fulfill({ status: 200, json: calendarWith([
    occurrenceOn(mon, 18), occurrenceOn(mon, 11, { availabilityReason: "INSUFFICIENT_CAPACITY", confirmedSeats: 4, availableSeats: 0 }), occurrenceOn(tue, 18, { status: "CLOSED", availabilityReason: "MANUALLY_CLOSED", salesStateVersion: 1 }),
  ], { busyIntervals: [{ startUtc: instant(tue, 9), endUtc: instant(tue, 11) }] }) }));
  for (const view of ["month", "week", "day"]) {
    await page.goto(`/host/calendar?view=${view}`);
    await expect(page.getByRole("heading", { name: "カレンダー" })).toBeVisible();
    await expect(page.getByText("読み込んでいます…")).toHaveCount(0);
    if (view === "month") await openDay(page, mon);
    expect(await japaneseTextOutsideNihoSans(page), view).toEqual([]);
    expect(await japaneseHeadingsOutsideW6(page), view).toEqual([]);
    expect(await japaneseTextOutsideWeightScale(page), view).toEqual([]);
    const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("main *")]
      .filter((element) => element.childNodes.length > 0 && [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim()) && element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden" && !element.closest("[hidden]"))
      .filter((element) => parseFloat(getComputedStyle(element).fontSize) < 14)
      .map((element) => `${element.tagName.toLowerCase()}.${element.className.toString().slice(0, 40)}: ${element.textContent?.trim().slice(0, 20)}`));
    expect(small, view).toEqual([]);
  }
});

// ── 追加・日時の変更：過ぎた日時・締切後・重なりを押す前に止め、断られた理由を伝える（#866）──────────────────────────────────────
// The browser's clock is fixed at 2026-12-01 18:00 in Japan, so "past", "after the deadline" and "free" do not depend on when this runs.
const FIXED_NOW = new Date("2026-12-01T09:00:00.000Z");
const fixedRule = { id: "rule", experienceId: "sample-experience", startsOn: "2026-11-01", recurrence: { kind: "WEEKLY" }, timeZone: "Asia/Tokyo", localStartTime: "10:00", durationMinutes: 60, capacity: 4, bookingCutoffMinutes: 120, busyBufferBeforeMinutes: 0, busyBufferAfterMinutes: 0, version: 1 };
const longOn = (day: string, hour: number, over: Record<string, unknown> = {}) => occurrenceOn(day, hour, { endUtc: instant(day, hour + 2), durationMinutes: 120, ...over });

test("the add sheet starts at the next time still open to booking, stops a past, closed or overlapping time before 追加, and says why the server refused (#866)", async ({ page }) => {
  await signIn(page);
  await page.clock.install({ time: FIXED_NOW });
  const posts: Record<string, unknown>[] = [];
  await stubCalendar(page, async (route) => {
    if (route.request().method() === "POST") {
      posts.push(route.request().postDataJSON());
      await route.fulfill({ status: 409, json: { error: "conflict", reason: "OVERLAP", with: { localDate: "2026-12-03", localStartTime: "18:00", durationMinutes: 120, sameRule: false } } });
      return;
    }
    // Today 21:00–22:00 is already an open occurrence of the experience.
    await route.fulfill({ status: 200, json: calendarWith([occurrenceOn("2026-12-01", 21)], { rules: [fixedRule] }) });
  });
  await page.goto("/host/calendar?view=week");
  await expect(page.getByRole("heading", { name: "カレンダー" })).toBeVisible();
  await page.getByRole("button", { name: "開催日を追加", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "開催日を追加" });
  // 10:00 has begun; 20:30 is the first start whose 2h deadline is ahead, but it runs into the 21:00 one; 22:00 is the next free start.
  const start = dialog.locator('input[name="localStartTime"]');
  await expect(start).toHaveValue("22:00");
  await expect(dialog.getByText("受付の締切に間に合い、ほかの開催と重ならない、次の日時にしました")).toBeVisible();
  const add = dialog.getByRole("button", { name: /に追加$/ });
  await expect(add).toBeEnabled();

  await start.fill("10:00");
  await expect(dialog.getByRole("alert").filter({ hasText: "この日時は過ぎています。いまより後の日時にしてください。" })).toBeVisible();
  await expect(add).toBeDisabled();
  await start.fill("19:00");
  await expect(dialog.getByRole("alert").filter({ hasText: "この日時は受付が終わっています（開始の2時間前までの受付です）" })).toBeVisible();
  await expect(add).toBeDisabled();
  await start.fill("21:00");
  await expect(dialog.getByRole("alert").filter({ hasText: "21:00–22:00 の開催と重なっています。時刻か日付を変えてください。" })).toBeVisible();
  await expect(add).toBeDisabled();
  // A past day cannot be picked.
  await dialog.getByRole("button", { name: /^日付/ }).click();
  await expect(dialog.locator('[data-month-day="2026-11-30"]')).toBeDisabled();
  await expect(dialog.locator('[data-month-day="2026-12-02"]')).toBeEnabled();
  await dialog.getByRole("button", { name: /^日付/ }).click();

  // What the server then refuses is said as it is: which opening is in the way, and what to change; the input stays and nothing reads again.
  await start.fill("22:30");
  await expect(add).toBeEnabled();
  await add.click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toMatchObject({ action: "createRule", rule: { startsOn: "2026-12-01", localStartTime: "22:30" } });
  await expect(dialog.getByRole("alert").filter({ hasText: "12月3日(木) 18:00–20:00 の開催と重なっています。時刻か日付を変えてください。" })).toBeVisible();
  await expect(start).toHaveValue("22:30");
  await expect(dialog.getByRole("button", { name: "再読込" })).toHaveCount(0);
});

test("a past day has no 「この日に開催を追加」, and says so; an open day still has it (#866)", async ({ page }) => {
  await signIn(page);
  await page.clock.install({ time: FIXED_NOW });
  await stubCalendar(page, (route) => route.fulfill({ status: 200, json: calendarWith([], { rules: [fixedRule] }) }));
  await page.goto("/host/calendar");
  await expect(page.getByRole("heading", { name: "カレンダー" })).toBeVisible();
  await expect(page.getByText("読み込んでいます…")).toHaveCount(0);
  await monthCell(page, "2026-11-30").click();
  await expect(page.getByText("過ぎた日には開催日を追加できません").locator("visible=true")).toBeVisible();
  await expect(page.getByRole("button", { name: "この日に開催を追加" }).locator("visible=true")).toHaveCount(0);
  await monthCell(page, "2026-12-03").click();
  await expect(page.getByRole("button", { name: "この日に開催を追加" }).locator("visible=true")).toBeVisible();
});

test("the detail says when booking ends, and 日時 refuses a past, closed or overlapping new time before 保存 (#866)", async ({ page }) => {
  await signIn(page);
  await page.clock.install({ time: FIXED_NOW });
  const posts: Record<string, unknown>[] = [];
  await stubCalendar(page, async (route) => {
    if (route.request().method() === "POST") { posts.push(route.request().postDataJSON()); await route.fulfill({ status: 200, json: { occurrenceId: "x", version: 2 } }); return; }
    await route.fulfill({ status: 200, json: calendarWith([longOn("2026-12-05", 18, { canReschedule: true }), longOn("2026-12-06", 18)], { rules: [fixedRule] }) });
  });
  await page.goto("/host/calendar");
  await openDay(page, "2026-12-05");
  const detail = detailOf(page);
  await expect(detail.getByText("受付は 12/5 16:00 まで")).toBeVisible();
  await detail.getByRole("button", { name: /^日時/ }).click();
  const save = detail.getByRole("button", { name: "保存", exact: true });
  await detail.getByLabel("日付").fill("2026-11-30");
  await expect(detail.getByRole("alert").filter({ hasText: "この日時は過ぎています。いまより後の日時にしてください。" })).toBeVisible();
  await expect(save).toBeDisabled();
  await detail.getByLabel("日付").fill("2026-12-01");
  await detail.getByLabel("開始").fill("19:00");
  await expect(detail.getByRole("alert").filter({ hasText: "この日時は受付が終わっています（開始の2時間前までの受付です）" })).toBeVisible();
  await expect(save).toBeDisabled();
  await detail.getByLabel("日付").fill("2026-12-06");
  await detail.getByLabel("開始").fill("19:00");
  await expect(detail.getByRole("alert").filter({ hasText: "12月6日(日)" }).or(detail.getByRole("alert").filter({ hasText: "18:00–20:00 の開催と重なっています。日時を変えてください。" }))).toBeVisible();
  await expect(save).toBeDisabled();
  await detail.getByLabel("開始").fill("21:00");
  await expect(save).toBeEnabled();
  await save.click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toMatchObject({ action: "rescheduleOccurrence", localDate: "2026-12-06", localStartTime: "21:00" });
});

test("switching experience in the add sheet starts again from that experience's own usual time unless the host chose a time; a repeat is judged by its own first occurrence (#866)", async ({ page }) => {
  await signIn(page);
  await page.clock.install({ time: FIXED_NOW });
  const posts: Record<string, unknown>[] = [];
  const tea = { ...fixedRule, id: "tea-rule", experienceId: "second", localStartTime: "14:00", durationMinutes: 90, bookingCutoffMinutes: 60 };
  await stubCalendar(page, async (route) => {
    if (route.request().method() === "POST") { posts.push(route.request().postDataJSON()); await route.fulfill({ status: 201, json: { id: "new", version: 1 } }); return; }
    // The first experience has an open occurrence on the Tuesday the sheet is opened from.
    await route.fulfill({ status: 200, json: calendarWith([occurrenceOn("2026-12-01", 21)], { experiences: [{ id: "sample-experience", title: "合成の料理体験" }, { id: "second", title: "合成の茶会体験" }], rules: [fixedRule, tea] }) });
  });
  await page.goto("/host/calendar?view=week");
  await expect(page.getByRole("heading", { name: "カレンダー" })).toBeVisible();
  await page.getByRole("button", { name: "開催日を追加", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "開催日を追加" });
  const start = dialog.locator('input[name="localStartTime"]');
  // Tonight the first experience's next free start is 22:00 (20:30 and 21:00 run into the 21:00 one), with a 2h deadline.
  await expect(start).toHaveValue("22:00");
  // The second one has a 1h deadline and 90 minutes: 19:30 is its next start, and it says it moved.
  await dialog.locator("label").filter({ hasText: "合成の茶会体験" }).click();
  await expect(start).toHaveValue("19:30");
  await expect(dialog.getByText("受付の締切に間に合い、ほかの開催と重ならない、次の日時にしました")).toBeVisible();
  // Back to the first: its own again, not the second's time.
  await dialog.locator("label").filter({ hasText: "合成の料理体験" }).click();
  await expect(start).toHaveValue("22:00");
  // A time the host chose stays through a switch.
  await start.fill("23:00");
  await dialog.locator("label").filter({ hasText: "合成の茶会体験" }).click();
  await expect(start).toHaveValue("23:00");
  await expect(dialog.getByText("次の日時にしました")).toHaveCount(0);

  // A repeat is judged by the days it will have: weekends added on a Tuesday evening start on Saturday, and Wed/Thu are not blocked by Tuesday's occurrence.
  await dialog.locator("label").filter({ hasText: "合成の料理体験" }).click();
  await start.fill("21:00");
  await expect(dialog.getByRole("alert").filter({ hasText: "21:00–22:00 の開催と重なっています" })).toBeVisible();
  await dialog.getByRole("radio", { name: "土日", exact: true }).press("Space");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  const add = dialog.getByRole("button", { name: /に追加$/ });
  await expect(add).toBeEnabled();
  await dialog.getByRole("radio", { name: "曜日を選ぶ", exact: true }).press("Space");
  await dialog.getByRole("checkbox", { name: "水", exact: true }).press("Space");
  await dialog.getByRole("checkbox", { name: "木", exact: true }).press("Space");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await add.click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toMatchObject({ action: "createRule", rule: { startsOn: "2026-12-01", localStartTime: "21:00", recurrence: { kind: "SELECTED_WEEKDAYS", weekdays: ["WEDNESDAY", "THURSDAY"] } } });
});

// ── 繰り返しを「この日で終わりにする」・結果不明から抜ける・追加の入力を捨てる前の確認（#866 の2本目）─────────────────────────────────
const repeating = { ...fixedRule, id: "sample-rule" };

test("a repeat can be ended on a day after a confirmation; a booking after it refuses and names the day; this-occurrence-only words are on the 日時 and the switch (#866)", async ({ page }) => {
  await signIn(page);
  await page.clock.install({ time: FIXED_NOW });
  let rule: Record<string, unknown> = { ...repeating };
  const posts: Record<string, unknown>[] = [];
  await stubCalendar(page, async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      posts.push(body);
      if (posts.length === 1) { await route.fulfill({ status: 409, json: { error: "conflict", reason: "HAS_RESERVATIONS", scope: "AFTER_END", firstLocalDate: "2026-12-12" } }); return; }
      rule = { ...rule, endsOn: body.endsOn, version: 4 };
      await route.fulfill({ status: 200, json: { id: "sample-rule", version: 4 } });
      return;
    }
    await route.fulfill({ status: 200, json: calendarWith([longOn("2026-12-05", 18, { canReschedule: true, sourceLocalDate: "2026-12-05" })], { rules: [rule] }) });
  });
  await page.goto("/host/calendar");
  await openDay(page, "2026-12-05");
  const detail = detailOf(page);
  await expect(detail.getByText("この回だけの設定です")).toBeVisible();
  await detail.getByRole("button", { name: /^日時/ }).click();
  await expect(detail.getByText("この回だけ変わります。繰り返しの設定と、ほかの回はそのままです。")).toBeVisible();
  await detail.getByRole("button", { name: "詳細へ戻る" }).click();
  await detail.getByRole("button", { name: /^繰り返し/ }).click();
  const end = detail.getByRole("button", { name: "この日で終わりにする" });
  await expect(end).toBeVisible();
  await expect(detail.getByText("12月5日(土) までで終わり、それより後の開催はなくなります。")).toBeVisible();

  // Nothing is sent until it is confirmed, and 「やめる」 sends nothing.
  await end.click();
  const confirm = page.getByRole("dialog", { name: "12月5日(土) で終わりにしますか？" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "やめる" }).click();
  await expect(confirm).toHaveCount(0);
  expect(posts).toHaveLength(0);
  await end.click();
  await page.getByRole("dialog", { name: "12月5日(土) で終わりにしますか？" }).getByRole("button", { name: "この日で終わりにする" }).click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toMatchObject({ action: "setRuleEnd", ruleId: "sample-rule", experienceId: "sample-experience", expectedVersion: 1, endsOn: "2026-12-05" });
  // A booking on 12/12 stands in the way: the day is named, and the offer is still there.
  await expect(detail.getByRole("alert").filter({ hasText: "12月12日(土) に予約があるため、この日で終わりにできません。" })).toBeVisible();
  await expect(end).toBeVisible();

  // Once nothing stands in the way, it ends there and the offer goes.
  await end.click();
  await page.getByRole("dialog", { name: "12月5日(土) で終わりにしますか？" }).getByRole("button", { name: "この日で終わりにする" }).click();
  await expect.poll(() => posts.length).toBe(2);
  if (isPhone(page)) {
    // A saved change to the repeat ends the sheet's task (the phone's sheet closes); the column beside the calendar stays on a wide screen.
    await expect(page.getByRole("dialog")).toHaveCount(0);
  } else {
    await expect(detail.getByText("終了日 12月5日(土)")).toBeVisible();
    await expect(end).toHaveCount(0);
  }
});

test("a resend that the server answers with a refusal lets the screen go and says why; 最新の状態を読み直す lets go of an unknown result (#866)", async ({ page }) => {
  await signIn(page);
  await page.clock.install({ time: FIXED_NOW });
  let gets = 0;
  let post = 0;
  await stubCalendar(page, async (route) => {
    if (route.request().method() === "GET") { gets += 1; await route.fulfill({ status: 200, json: calendarWith([], { rules: [fixedRule] }) }); return; }
    post += 1;
    if (post === 1) await route.abort("connectionreset");
    else if (post === 2) await route.fulfill({ status: 409, json: { error: "conflict", reason: "OVERLAP", with: { localDate: "2026-12-03", localStartTime: "18:00", durationMinutes: 120, sameRule: false } } });
    else await route.abort("connectionreset");
  });
  await page.goto("/host/calendar?view=week");
  await expect(page.getByRole("heading", { name: "カレンダー" })).toBeVisible();
  await page.getByRole("button", { name: "開催日を追加", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "開催日を追加" });
  await dialog.locator('input[name="localStartTime"]').fill("23:00");
  await dialog.getByRole("button", { name: /に追加$/ }).click();
  await expect(dialog.getByRole("alert").filter({ hasText: "保存結果を確認できません" })).toBeVisible();
  // The resend is answered with a refusal for what was asked (an overlap): the screen is let go, the reason is said, the input stays.
  await dialog.getByRole("button", { name: "同じ内容で再送" }).click();
  await expect(dialog.getByRole("alert").filter({ hasText: "12月3日(木) 18:00–20:00 の開催と重なっています。時刻か日付を変えてください。" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "同じ内容で再送" })).toHaveCount(0);
  await expect(dialog.locator('input[name="localStartTime"]')).toHaveValue("23:00");
  await expect(dialog.getByRole("button", { name: /に追加$/ })).toBeEnabled();
  // Another unknown result: 最新の状態を読み直す lets go of it, reads what the server holds, and the screen is free again.
  await dialog.getByRole("button", { name: /に追加$/ }).click();
  await expect(dialog.getByRole("button", { name: "最新の状態を読み直す" })).toBeVisible();
  const before = gets;
  await dialog.getByRole("button", { name: "最新の状態を読み直す" }).click();
  await expect.poll(() => gets).toBeGreaterThan(before);
  await expect(dialog.getByRole("button", { name: "同じ内容で再送" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: /に追加$/ })).toBeEnabled();
});

test("the add sheet asks before it throws away what was typed, and closes straight away when nothing was changed (#866)", async ({ page }) => {
  await signIn(page);
  await page.clock.install({ time: FIXED_NOW });
  await stubCalendar(page, (route) => route.fulfill({ status: 200, json: calendarWith([], { rules: [fixedRule] }) }));
  await page.goto("/host/calendar?view=week");
  await expect(page.getByRole("heading", { name: "カレンダー" })).toBeVisible();
  const add = page.getByRole("button", { name: "開催日を追加", exact: true });
  await add.click();
  const dialog = page.getByRole("dialog", { name: "開催日を追加" });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await add.click();
  await dialog.locator('input[name="localStartTime"]').fill("23:00");
  await page.keyboard.press("Escape");
  const ask = page.getByRole("dialog", { name: "入力を捨てますか？" });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "やめる" }).click();
  await expect(dialog.locator('input[name="localStartTime"]')).toHaveValue("23:00");
  await dialog.getByRole("button", { name: "閉じる" }).click();
  await page.getByRole("dialog", { name: "入力を捨てますか？" }).getByRole("button", { name: "入力を捨てる" }).click();
  await expect(dialog).toHaveCount(0);
});

test("leaving the calendar while a save's result is unknown asks first, and staying keeps the screen as it was (#866)", async ({ page }) => {
  // On a phone the sheet is modal and the tab bar is behind it; the guard's history path is the same code (HostLeaveGuard's own tests).
  test.skip(page.viewportSize()!.width < 768, "the link to leave through is behind the modal sheet on a phone");
  await signIn(page);
  await page.clock.install({ time: FIXED_NOW });
  await stubCalendar(page, async (route) => {
    if (route.request().method() === "POST") { await route.abort("connectionreset"); return; }
    await route.fulfill({ status: 200, json: calendarWith([longOn("2026-12-05", 18, { sourceLocalDate: "2026-12-05" })], { rules: [repeating] }) });
  });
  await page.goto("/host/calendar");
  await openDay(page, "2026-12-05");
  const detail = detailOf(page);
  await detail.getByRole("switch", { name: "予約受付" }).click();
  await expect(detail.getByRole("alert").filter({ hasText: "保存結果を確認できません" })).toBeVisible();
  await page.getByRole("link", { name: "予約", exact: true }).first().click();
  const ask = page.getByRole("dialog", { name: "保存結果を確認できていません" });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "確認を続ける" }).click();
  await expect(page).toHaveURL(/\/host\/calendar/);
  await expect(detail.getByRole("button", { name: "同じ内容で再送" })).toBeVisible();
});

test("saving one row preserves other drafts with their original version, so concurrent edits conflict (#866)", async ({ page }) => {
  await signIn(page);
  await stubCalendar(page, (route) => route.fulfill({ status: 200, json: {
    ...calendarData(), google: { connected: true, canManage: true, blockingEnabled: true, syncStatus: "FRESH", resourceSettingsEnabled: true, resourceBlockingEnabled: true },
  } }));
  const calendars = [{ id: "room-private", name: "会場用", primary: false }, { id: "teacher-private", name: "講師用", primary: false }];
  let roomA: Record<string, unknown> = { resourceId: "room-a", resourceName: "茶室", resourceKind: "VENUE", enabled: false, version: null, syncStatus: "STALE" };
  let roomB: Record<string, unknown> = { resourceId: "room-b", resourceName: "稽古場", resourceKind: "VENUE", enabled: true, opaqueCalendarId: "room-private", version: 1, syncStatus: "FRESH" };
  const writes: Record<string, unknown>[] = [];
  await page.route("**/host/calendar/resource-google**", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ status: 200, json: { connectionGeneration: 4, inventoryFetchedAtUtc: new Date().toISOString(), calendars, resources: [roomA, roomB] } });
      return;
    }
    const body = route.request().postDataJSON() as Record<string, unknown>;
    writes.push(body);
    if (body.resourceId === "room-a") {
      roomA = { ...roomA, enabled: body.enabled, opaqueCalendarId: body.calendarId, version: 1 };
      // Another owner changes row B while row A saves; the next GET exposes version 2.
      roomB = { ...roomB, enabled: false, version: 2 };
      await route.fulfill({ status: 201, json: { resourceId: "room-a", version: 1 } });
      return;
    }
    if (body.expectedVersion !== roomB.version) {
      await route.fulfill({ status: 409, json: { error: "VERSION_CONFLICT" } });
      return;
    }
    roomB = { ...roomB, enabled: body.enabled, opaqueCalendarId: body.calendarId, version: 3 };
    await route.fulfill({ status: 201, json: { resourceId: "room-b", version: 3 } });
  });
  await page.goto("/host/calendar");
  await page.route("**/host/calendar/google/busy-calendar**", (route) => route.fulfill({ status: 200, json: { selectedCalendarId: "own", calendars: [{ id: "own", name: "自分", primary: true }] } }));
  await page.getByRole("button", { name: /^Google カレンダー、/ }).click();
  const a = page.getByRole("group", { name: "茶室" });
  const b = page.getByRole("group", { name: "稽古場" });
  await expect(a).toBeVisible();
  // Nothing is chosen for a row that has no calendar yet, and nothing can be saved on a row that has not changed.
  await expect(a.getByLabel("茶室のカレンダー")).toHaveValue("");
  await expect(a.getByRole("button", { name: "保存", exact: true })).toBeDisabled();
  await expect(b.getByRole("button", { name: "保存", exact: true })).toBeDisabled();
  // Type into the second row without saving it, then save the first.
  await b.getByLabel("稽古場のカレンダー").selectOption("teacher-private");
  await expect(b.getByRole("button", { name: "保存", exact: true })).toBeEnabled();
  await a.getByLabel("茶室のカレンダー").selectOption("room-private");
  await a.getByRole("checkbox").check();
  await a.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "保存しました。反映を確認中です。" })).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ resourceId: "room-a", calendarId: "room-private", enabled: true });
  // The saved row is clean. The other row keeps its draft and version from when editing began, so a concurrent change conflicts.
  await expect(a.getByLabel("茶室のカレンダー")).toHaveValue("room-private");
  await expect(a.getByRole("button", { name: "保存", exact: true })).toBeDisabled();
  await expect(b.getByLabel("稽古場のカレンダー")).toHaveValue("teacher-private");
  await expect(b.getByRole("button", { name: "保存", exact: true })).toBeEnabled();
  await b.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "別の変更があります。再読込してください。" })).toBeVisible();
  expect(writes).toHaveLength(2);
  expect(writes[1]).toMatchObject({ resourceId: "room-b", calendarId: "teacher-private", enabled: true, expectedVersion: 1 });
  expect(roomB).toMatchObject({ enabled: false, version: 2 });
  await expect(b.getByRole("button", { name: "保存", exact: true })).toBeDisabled();
});
