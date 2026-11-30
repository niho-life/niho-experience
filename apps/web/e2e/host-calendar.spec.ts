import { expect, test, type Page, type Route } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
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

test("week, day and add dialog work without overflow", async ({ page }, testInfo) => {
  await signIn(page);
  const selectedDay = addDays(today(), new Date(`${today()}T00:00:00.000Z`).getUTCDay() === 0 ? -1 : 1);
  const posts: Record<string, unknown>[] = [];
  await stubCalendar(page, async (route) => {
    if (route.request().method() === "POST") { posts.push(route.request().postDataJSON()); await route.fulfill({ status: 201, json: { id: "new", version: 1 } }); }
    else await route.fulfill({ status: 200, json: calendarData() });
  });
  await page.goto("/host/calendar");
  await expect(page.getByRole("heading", { name: "カレンダー" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await expect(page.getByRole("region", { name: "週カレンダー" })).toBeVisible();
  await expect(page.locator("[data-calendar-day]:visible")).toHaveCount(7);
  if (testInfo.project.name === "calendar-desktop") {
    await expect(page.getByRole("region", { name: "週カレンダー" })).toBeVisible();
    const weeklyAxe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(weeklyAxe.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`)).toEqual([]);
  }
  await testInfo.attach("calendar", { body: await page.screenshot({ path: testInfo.outputPath("calendar.png") }), contentType: "image/png" });

  await page.locator(`[data-calendar-day="${selectedDay}"]:visible`).click();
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
  await cutoff.fill("48");
  await dialog.getByRole("button", { name: /に追加$/ }).click();
  await expect(dialog).toHaveCount(0);
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ action: "createRule", experienceId: "sample-experience",
    rule: { startsOn: selectedDay, endsOn: selectedDay, capacity: 7, bookingCutoffMinutes: 2880, recurrence: { kind: "WEEKLY" } } });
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
  await dialog.getByRole("radio", { name: "曜日", exact: true }).press("Space");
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
  await expect(page.getByRole("status")).toContainText("保存済み・表示を更新できません");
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
  await page.getByRole("checkbox", { name: "使わない" }).check();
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
  await expect(dialog).toContainText("再接続または「使わない」");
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
  await page.goto("/host/calendar");
  await page.getByRole("button", { name: /合成の料理体験/ }).click();
  const dialog = page.getByRole("dialog");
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
  await page.goto("/host/calendar");
  await page.getByRole("button", { name: /合成の料理体験/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: /^掲載先/ }).getByText("確認中", { exact: true })).toBeVisible();
  await expect(dialog.getByText("反映済み", { exact: true })).toHaveCount(0);
  await dialog.getByText("掲載先", { exact: true }).click();
  await expect(dialog.getByText("Airbnb", { exact: true })).toBeVisible();
  label = "SYNCED";
  await page.reload();
  await page.getByRole("button", { name: /合成の料理体験/ }).click();
  await expect(dialog.getByRole("button", { name: /^掲載先/ }).getByText("反映済み", { exact: true })).toBeVisible();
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
  await page.goto("/host/calendar");
  await page.getByRole("button", { name: /合成の料理体験/ }).click();
  const dialog = page.getByRole("dialog");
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
  await page.goto("/host/calendar");
  await expect(page.getByRole("alert").filter({ hasText: "掲載先を確認できません" })).toHaveCount(1);
  await page.getByRole("button", { name: /合成の料理体験/ }).click();
  const dialog = page.getByRole("dialog", { name: "合成の料理体験" });
  await expect(dialog.getByText("要確認", { exact: true })).toBeVisible();
  await expect(dialog.getByText("反映済み", { exact: true })).toHaveCount(0);
});

test("preview and VIEWER cannot mutate", async ({ page }) => {
  await signIn(page);
  let posts = 0;
  await stubCalendar(page, async (route) => {
    if (route.request().method() === "POST") { posts += 1; await route.fulfill({ status: 403 }); }
    else await route.fulfill({ status: 200, json: calendarData(occurrence(), false, true) });
  });
  await page.goto("/host/calendar");
  await expect(page.getByRole("button", { name: "開催日を追加", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: /合成の料理体験/ }).click();
  const dialog = page.getByRole("dialog", { name: "合成の料理体験" });
  await expect(dialog).toContainText("このカレンダーは変更できません");
  await expect(dialog.getByRole("button", { name: /休止|再開|日時を変更/ })).toHaveCount(0);
  expect(posts).toBe(0);
});

test("a failed week read never exposes the previous range for editing", async ({ page }) => {
  await signIn(page);
  let failRead = false;
  await stubCalendar(page, async (route) => {
    if (failRead) await route.fulfill({ status: 503, json: { error: "unavailable" } });
    else await route.fulfill({ status: 200, json: calendarData() });
  });
  await page.goto("/host/calendar");
  await expect(page.getByRole("button", { name: /合成の料理体験/ })).toBeVisible();
  failRead = true;
  await page.getByRole("button", { name: "次の週" }).press("Enter");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("準備しています");
  await expect(page.getByText("合成の料理体験", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "開催日を追加", exact: true })).toBeDisabled();
  failRead = false;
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
  await page.goto("/host/calendar");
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
  await page.goto("/host/calendar");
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
  await page.goto("/host/calendar");
  await page.getByRole("button", { name: /合成の料理体験/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "日時を変更" }).click();
  await dialog.getByLabel("日付").fill(movedDay);
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByRole("button", { name: /合成の料理体験/ }).click();
  await expect(dialog).toContainText("10:00–11:00");
  await dialog.getByRole("switch", { name: "予約受付" }).click();
  await expect(dialog.getByRole("switch", { name: "予約受付" })).not.toBeChecked();
  await expect(dialog).toContainText("10:00–11:00");
  await dialog.getByRole("switch", { name: "予約受付" }).click();
  await expect(dialog.getByRole("switch", { name: "予約受付" })).toBeChecked();
  await dialog.getByRole("button", { name: "閉じる" }).click();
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
  await page.goto("/host/calendar?providerId=sample-provider-kitchen");
  await page.getByRole("button", { name: /合成の料理体験/ }).click();
  await expect(page.getByRole("dialog", { name: "合成の料理体験" })).toBeVisible();
  await page.goto("/host/calendar?providerId=sample-provider-studio");
  await expect(page).toHaveURL(/providerId=sample-provider-studio/);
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
  await page.goto("/host/calendar");
  await expect(page.getByRole("button", { name: /合成の料理体験/ })).toBeVisible();
  await expect(page.getByText("Google カレンダー", { exact: true })).toHaveCount(0);
  await expect(page.getByText("予約あり", { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await testInfo.attach("operator-calendar-synthetic", { body: await page.screenshot({ path: testInfo.outputPath("operator-calendar.png") }), contentType: "image/png" });
  await page.getByRole("button", { name: /合成の料理体験/ }).click();
  const dialog = page.getByRole("dialog", { name: "合成の料理体験" });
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
  await page.goto("/host/calendar");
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
  await expect(page.getByRole("dialog", { name: "短い枠A" })).toBeVisible();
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
  await page.goto("/host/calendar");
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
  await page.goto("/host/calendar");
  const slot = page.getByRole("button", { name: /合成の料理体験/ });
  const compactState = slot.locator("span.text-caption");
  await expect(compactState).toHaveText("確認");
  await expect(slot).toHaveAccessibleName(/確認待ち/);
  expect(await compactState.evaluate((element) => getComputedStyle(element).fontSize)).toBe("12px");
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
  await page.goto("/host/calendar?providerId=sample-provider-kitchen&experience=sample-experience");
  const filter = page.getByRole("button", { name: "絞り込み中" });
  await expect(filter).toBeVisible();
  for (const width of [320, 360, 390, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    const add = await page.getByRole("button", { name: "開催日を追加", exact: true }).boundingBox();
    const link = await page.getByRole("button", { name: /^Google カレンダー、/ }).boundingBox();
    expect(add!.x + add!.width).toBeLessThanOrEqual(width);
    expect(add!.y).toBe(link!.y);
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
  await page.goto("/host/calendar");
  const slot = page.getByRole("button", { name: /合成の料理体験/ });
  await slot.press("Enter");
  const dialog = page.getByRole("dialog");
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
  await page.keyboard.press("Escape");
  await expect(slot).toBeFocused();
});

test("a period beyond Google coverage is marked unconfirmed and stays connected", async ({ page }) => {
  await signIn(page);
  await stubCalendar(page, (route) => route.fulfill({ status: 200, json: {
    ...calendarData(), google: { connected: true, canManage: false, blockingEnabled: true, syncStatus: "STALE" },
  } }));
  await page.goto("/host/calendar");
  await expect(page.getByText("この期間の予定はまだ確認できていません", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Google カレンダー、要確認" }).click();
  const sheet = page.getByRole("dialog", { name: "Google カレンダー" });
  await expect(sheet.getByText("要確認")).toBeVisible();
  await expect(sheet.getByText(/切断|未接続/)).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: "いま確認する" })).toHaveCount(0);
});
