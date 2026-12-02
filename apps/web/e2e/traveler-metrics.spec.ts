import { expect, test, type Page, type Request } from "@playwright/test";

/**
 * 分析の数え始め (#945, docs/host-analytics.md) in the preview: this server runs with EXPERIENCE_TRAVELER_METRICS_ENABLED. The mock has no
 * native experience pages, so the list's cards carry the browser side here (the detail page's events are unit-tested). The route stores
 * nothing in mock mode; the tests watch what the browser sends.
 */

type Sent = { readonly v: string; readonly events: readonly Record<string, unknown>[] };

async function watchMetrics(page: Page, delayMs = 0): Promise<{ readonly bodies: Sent[]; readonly requests: Request[] }> {
  const bodies: Sent[] = [];
  const requests: Request[] = [];
  await page.route("**/api/public/metrics", async (route) => {
    requests.push(route.request());
    bodies.push(route.request().postDataJSON() as Sent);
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    await route.fulfill({ status: 204 });
  });
  return { bodies, requests };
}

const events = (bodies: readonly Sent[]) => bodies.flatMap((body) => body.events);

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== "traveler-account-desktop", "one browser is enough for what is sent");
});

test("the list counts the cards shown and the card pressed, with no address, path or referrer, and a tab-only mark", async ({ page, context }) => {
  const sent = await watchMetrics(page);
  await page.goto("/experiences?utm_source=newsletter&utm_campaign=private-words");
  const firstCard = page.locator('[data-metrics-place="list"] article').first();
  await expect(firstCard).toBeVisible();
  await expect.poll(() => events(sent.bodies).filter((event) => event.e === "impression").length, { timeout: 10_000 }).toBeGreaterThan(0);
  const shown = events(sent.bodies).find((event) => event.e === "impression")!;
  expect(shown).toMatchObject({ lg: "en", s: "niho_list", d: "list" });
  expect(String(shown.x)).toMatch(/^[A-Za-z0-9][A-Za-z0-9_-]*$/);
  expect(sent.bodies[0]!.v).toMatch(/^[0-9a-f]{16}$/);
  const request = sent.requests[0]!;
  expect(request.method()).toBe("POST");
  expect(request.headers()["content-type"]).toContain("application/json");
  // Referer は origin だけ（ページの URL・?l=・utm・検索語を、要求のログに残さない）。Origin はこのサイト。
  const headers = await request.allHeaders();
  const origin = new URL(page.url()).origin;
  expect(headers.referer).toBe(`${origin}/`);
  expect(headers.origin).toBe(origin);
  // Nothing but the counted words: no URL, path or the page's referrer.
  expect(JSON.stringify(sent.bodies)).not.toMatch(/https?:|\/experiences|127\.0\.0\.1|private-words/);

  // The mark lives in this tab's sessionStorage only: no cookie, nothing in localStorage.
  expect(await page.evaluate(() => sessionStorage.getItem("niho.metrics.v"))).toBe(sent.bodies[0]!.v);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("niho.metrics")))).toEqual([]);
  expect((await context.cookies()).filter((cookie) => /metric/i.test(cookie.name))).toEqual([]);
});

test("pressing a card opens the experience at once, even while the counting endpoint is slow, and the press is counted", async ({ page }) => {
  const sent = await watchMetrics(page, 8_000);
  await page.goto("/experiences");
  const card = page.locator('[data-metrics-place="list"] article').first();
  const title = (await card.getByRole("link").first().innerText()).trim();
  // Open the detail page once first, so a development server's first compile is not timed below.
  const href = await card.getByRole("link").first().getAttribute("href");
  await page.request.get(href!);
  const started = Date.now();
  await card.getByRole("link").first().click();
  await expect(page).toHaveURL(/\/experiences\/[^/?]+/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(title.slice(0, 12));
  expect(Date.now() - started).toBeLessThan(6_000);
  await expect.poll(() => events(sent.bodies).some((event) => event.e === "card_click" && event.d === "list"), { timeout: 10_000 }).toBe(true);
});

for (const [name, script] of [
  ["Do Not Track", () => Object.defineProperty(Navigator.prototype, "doNotTrack", { get: () => "1" })],
  ["Global Privacy Control", () => Object.defineProperty(Navigator.prototype, "globalPrivacyControl", { get: () => true })],
] as const) {
  test(`with ${name}, nothing is sent and no mark is made`, async ({ page }) => {
    const sent = await watchMetrics(page);
    await page.addInitScript(script);
    await page.goto("/experiences");
    await expect(page.locator('[data-metrics-place="list"] article').first()).toBeVisible();
    await page.mouse.wheel(0, 1_200);
    await page.waitForTimeout(2_500);
    expect(sent.requests).toHaveLength(0);
    expect(await page.evaluate(() => sessionStorage.getItem("niho.metrics.v"))).toBeNull();
  });
}
