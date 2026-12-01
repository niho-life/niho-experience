import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GOOGLE_BUSY_SPAN_DAYS, GoogleCalendarError, queryGoogleBusyCoverage, type GoogleBusyShortfall, type GoogleConfig } from "../src/index.ts";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-01T09:45:00.000Z");
const at = (days: number) => new Date(NOW + days * DAY).toISOString();
const window = { fromUtc: at(-92), coreFromUtc: at(-1), coreToUtc: at(90), toUtc: at(366) };

interface Asked { from: number; to: number }

/** A Google that, like the real one, refuses a range that is too long. */
function google(answer: (asked: Asked) => Response | { start: string; end: string }[] = () => []): { config: GoogleConfig; asked: Asked[] } {
  const asked: Asked[] = [];
  return {
    asked,
    config: {
      clientId: "synthetic-client", clientSecret: "synthetic-secret", redirectUri: "https://experience.example.test/host/calendar/google/callback",
      fetch: async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as { timeMin: string; timeMax: string; items: { id: string }[] };
        const span = { from: Math.round((Date.parse(body.timeMin) - NOW) / DAY), to: Math.round((Date.parse(body.timeMax) - NOW) / DAY) };
        asked.push(span);
        if (span.to - span.from > GOOGLE_BUSY_SPAN_DAYS) return Response.json({ error: { errors: [{ reason: "timeRangeTooLong" }] } }, { status: 400 });
        const result = answer(span);
        return result instanceof Response ? result : Response.json({ calendars: Object.fromEntries(body.items.map(({ id }) => [id, { busy: result }])) });
      },
    },
  };
}

describe("the busy range read from Google", () => {
  it("reads three months back and a year ahead without asking for a range Google refuses", async () => {
    const { config, asked } = google();
    const read = await queryGoogleBusyCoverage(config, "token", ["main"], window);
    assert.deepEqual([read.fromUtc, read.toUtc], [window.fromUtc, window.toUtc]);
    assert.deepEqual(asked[0], { from: -1, to: 90 });
    assert.ok(asked.every((span) => span.to - span.from <= GOOGLE_BUSY_SPAN_DAYS));
    const sorted = [...asked].sort((a, b) => a.from - b.from);
    assert.equal(sorted[0]?.from, -92);
    assert.equal(sorted.at(-1)?.to, 366);
    sorted.slice(1).forEach((span, index) => assert.equal(span.from, sorted[index]?.to));
  });

  it("keeps the core when a later span is refused, and says how far it was read", async () => {
    const { config } = google((span) => span.from >= 181 ? Response.json({}, { status: 400 }) : []);
    const shortfalls: GoogleBusyShortfall[] = [];
    const read = await queryGoogleBusyCoverage(config, "token", ["main"], window, (item) => shortfalls.push(item));
    assert.deepEqual([read.fromUtc, read.toUtc], [at(-92), at(181)]);
    assert.deepEqual(shortfalls, [{ direction: "future", reason: "UNAVAILABLE", status: 400 }]);
  });

  it("never leaves a gap: a refused first span ends that direction at the core", async () => {
    const { config, asked } = google((span) => span.from < -1 || span.from === 90 ? Response.json({}, { status: 500 }) : []);
    const read = await queryGoogleBusyCoverage(config, "token", ["main"], window);
    assert.deepEqual([read.fromUtc, read.toUtc], [at(-1), at(90)]);
    assert.ok(!asked.some((span) => span.from > 90));
  });

  it("fails as a whole when the core cannot be read, so that new bookings close", async () => {
    const { config, asked } = google(() => Response.json({}, { status: 503 }));
    await assert.rejects(() => queryGoogleBusyCoverage(config, "token", ["main"], window), (error: unknown) => error instanceof GoogleCalendarError && error.reason === "UNAVAILABLE" && error.status === 503);
    assert.equal(asked.length, 1);
  });

  it("fails as a whole when one calendar of the core has an error", async () => {
    const { config } = google();
    const broken: GoogleConfig = { ...config, fetch: async () => Response.json({ calendars: { main: { busy: [] }, room: { errors: [{ reason: "notFound" }], busy: [] } } }) };
    await assert.rejects(() => queryGoogleBusyCoverage(broken, "token", ["main", "room"], window), GoogleCalendarError);
  });

  it("keeps a busy time that crosses two spans once", async () => {
    const crossing = { start: new Date(NOW + 90 * DAY - 3_600_000).toISOString(), end: new Date(NOW + 90 * DAY + 3_600_000).toISOString() };
    const { config } = google((span) => span.to === 90 || span.from === 90 ? [crossing] : []);
    const read = await queryGoogleBusyCoverage(config, "token", ["main"], window);
    assert.deepEqual(read.calendars, [{ id: "main", busyIntervals: [{ startUtc: crossing.start, endUtc: crossing.end }] }]);
    const clipped = google((span) => span.to === 90 ? [{ start: crossing.start, end: at(90) }] : span.from === 90 ? [{ start: at(90), end: crossing.end }] : []);
    assert.deepEqual((await queryGoogleBusyCoverage(clipped.config, "token", ["main"], window)).calendars[0]?.busyIntervals, [{ startUtc: crossing.start, endUtc: crossing.end }]);
  });

  it("keeps each calendar's busy time apart", async () => {
    const { config } = google();
    const two: GoogleConfig = { ...config, fetch: async () => Response.json({ calendars: { main: { busy: [{ start: at(1), end: at(2) }] }, room: { busy: [] } } }) };
    const read = await queryGoogleBusyCoverage(two, "token", ["main", "room"], window);
    assert.deepEqual(read.calendars, [{ id: "main", busyIntervals: [{ startUtc: at(1), endUtc: at(2) }] }, { id: "room", busyIntervals: [] }]);
  });

  it("does not let a full calendar far ahead close the bookings near by", async () => {
    const many = (span: Asked) => Array.from({ length: 4_000 }, (_, index) => ({ start: new Date(NOW + span.from * DAY + index * 1_800_000).toISOString(), end: new Date(NOW + span.from * DAY + index * 1_800_000 + 600_000).toISOString() }));
    const { config } = google((span) => span.from === -1 ? [] : many(span));
    const shortfalls: GoogleBusyShortfall[] = [];
    const read = await queryGoogleBusyCoverage(config, "token", ["main"], window, (item) => shortfalls.push(item));
    assert.ok(shortfalls.length > 0);
    assert.ok(read.calendars[0]!.busyIntervals.length <= 10_000);
    assert.ok(read.fromUtc <= at(-1) && read.toUtc >= at(90));
  });

  it("refuses a window whose core is outside it", async () => {
    const { config } = google();
    await assert.rejects(() => queryGoogleBusyCoverage(config, "token", ["main"], { ...window, toUtc: at(10) }), TypeError);
  });
});
