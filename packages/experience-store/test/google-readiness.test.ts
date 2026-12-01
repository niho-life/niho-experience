import assert from "node:assert/strict";
import test from "node:test";
import { googleBusyCovers, googleBusyScreenState, googleBusyStatusForSpan } from "../src/google-readiness.ts";
import type { GoogleCalendarConfiguration } from "../src/types.ts";

const DAY = 86_400_000;
const NOW = "2026-12-01T09:30:00.000Z";
const at = (offsetMs: number, from = NOW) => new Date(Date.parse(from) + offsetMs).toISOString();

/** The row a successful read leaves: fresh for 25 minutes, window from 92 days back to 366 days ahead (#834). `undefined` removes a field. */
function row(over: { -readonly [Key in keyof GoogleCalendarConfiguration]?: GoogleCalendarConfiguration[Key] | undefined } = {}): GoogleCalendarConfiguration {
  const value: Record<string, unknown> = {
    providerId: "provider-a", opaqueCalendarId: "calendar-a", blockingEnabled: true, syncStatus: "FRESH", version: 3,
    lastAttemptedAtUtc: at(-5 * 60_000), lastSucceededAtUtc: at(-5 * 60_000), freshUntilUtc: at(20 * 60_000),
    coverageStartUtc: at(-92 * DAY, at(-5 * 60_000)), coverageEndUtc: at(366 * DAY, at(-5 * 60_000)), ...over,
  };
  for (const key of Object.keys(value)) if (value[key] === undefined) delete value[key];
  return value as unknown as GoogleCalendarConfiguration;
}
/** What a read wrote before #834: from a day back to 90 days ahead. */
const oldWindow = () => row({ coverageStartUtc: at(-DAY, at(-5 * 60_000)), coverageEndUtc: at(90 * DAY, at(-5 * 60_000)) });

test("Google busy readiness (#860): covers a span only when the recorded window holds all of it, and nothing when no window was recorded", () => {
  const google = row();
  assert.equal(googleBusyCovers(google, at(DAY), at(DAY + 3_600_000)), true);
  assert.equal(googleBusyCovers(google, google.coverageStartUtc!, google.coverageEndUtc!), true);
  assert.equal(googleBusyCovers(google, at(-93 * DAY), at(-93 * DAY + 3_600_000)), false);
  assert.equal(googleBusyCovers(google, at(365 * DAY), at(367 * DAY)), false);
  assert.equal(googleBusyCovers(row({ coverageStartUtc: undefined, coverageEndUtc: undefined }), at(DAY), at(DAY + 1)), false);
  assert.equal(googleBusyCovers(undefined, at(DAY), at(DAY + 1)), false);
});

test("Google busy readiness (#860): gives a booking's span FRESH only when the read is recent and its window holds the span (unchanged: anything else closes it)", () => {
  assert.equal(googleBusyStatusForSpan(row(), at(DAY), at(DAY + 3_600_000), NOW), "FRESH");
  assert.equal(googleBusyStatusForSpan(row({ freshUntilUtc: at(-1) }), at(DAY), at(DAY + 3_600_000), NOW), "STALE");
  assert.equal(googleBusyStatusForSpan(row({ freshUntilUtc: undefined }), at(DAY), at(DAY + 3_600_000), NOW), "STALE");
  assert.equal(googleBusyStatusForSpan(row({ syncStatus: "STALE" }), at(DAY), at(DAY + 3_600_000), NOW), "STALE");
  assert.equal(googleBusyStatusForSpan(row(), at(400 * DAY), at(400 * DAY + 3_600_000), NOW), "STALE");
  assert.equal(googleBusyStatusForSpan(oldWindow(), at(100 * DAY), at(100 * DAY + 3_600_000), NOW), "STALE");
  assert.equal(googleBusyStatusForSpan(row({ syncStatus: "FAILED", freshUntilUtc: undefined }), at(DAY), at(DAY + 3_600_000), NOW), "FAILED");
  assert.equal(googleBusyStatusForSpan(undefined, at(DAY), at(DAY + 1), NOW), "STALE");
});

test("Google busy readiness (#860): reads the screen from the same row: FRESH whatever past days the view holds, FAILED when the read failed", () => {
  const until = at(40 * DAY);
  assert.deepEqual(googleBusyScreenState(row(), until, NOW), { status: "FRESH" });
  // A view that ends yesterday or starts years ago is about the past: no warning.
  assert.deepEqual(googleBusyScreenState(row(), at(-DAY), NOW), { status: "FRESH" });
  assert.deepEqual(googleBusyScreenState(row({ syncStatus: "FAILED", freshUntilUtc: undefined }), until, NOW), { status: "FAILED" });
  assert.deepEqual(googleBusyScreenState(row({ freshUntilUtc: at(-1) }), until, NOW), { status: "STALE" });
  assert.deepEqual(googleBusyScreenState(row({ syncStatus: "STALE", freshUntilUtc: undefined }), until, NOW), { status: "STALE" });
  assert.deepEqual(googleBusyScreenState(row({ coverageStartUtc: undefined, coverageEndUtc: undefined }), until, NOW), { status: "STALE" });
});

test("Google busy readiness (#860): names where the read ends only when the view goes past it, and says nothing of the part before it", () => {
  const google = row();
  assert.deepEqual(googleBusyScreenState(google, at(366 * DAY - 30 * 60_000), NOW), { status: "FRESH" });
  assert.deepEqual(googleBusyScreenState(google, at(380 * DAY), NOW), { status: "FRESH", coveredThroughUtc: google.coverageEndUtc });
  // The old window reached 90 days ahead: a view of month 4 is partly past it.
  const old = oldWindow();
  assert.deepEqual(googleBusyScreenState(old, at(95 * DAY), NOW), { status: "FRESH", coveredThroughUtc: old.coverageEndUtc });
  // A stale read has no "through" to speak of: it is being checked, which is the whole answer.
  assert.deepEqual(googleBusyScreenState(row({ freshUntilUtc: at(-1) }), at(380 * DAY), NOW), { status: "STALE" });
});

test("Google busy readiness (#860): agrees with a booking's span on every span that starts now or later, over the windows and moments a read can leave", () => {
  const spans = [0, 1, 20, 89, 90, 91, 200, 365, 366, 367, 500].map((days) => [at(days * DAY), at(days * DAY + 3_600_000)] as const);
  for (const google of [row(), oldWindow(), row({ freshUntilUtc: at(-1) }), row({ syncStatus: "FAILED", freshUntilUtc: undefined }), row({ coverageStartUtc: undefined, coverageEndUtc: undefined })]) {
    for (const until of [at(DAY), at(40 * DAY), at(95 * DAY), at(380 * DAY), at(600 * DAY)]) {
      const screen = googleBusyScreenState(google, until, NOW);
      for (const [start, end] of spans) {
        if (start >= until) continue;
        const span = googleBusyStatusForSpan(google, start, end, NOW);
        // The screen never says "connected" about a span the booking path would not open for Google's reason.
        if (screen.status === "FRESH" && screen.coveredThroughUtc === undefined) assert.equal(span, "FRESH", `${start} ${JSON.stringify(google)}`);
        if (screen.status === "FRESH" && screen.coveredThroughUtc !== undefined) assert.equal(span === "FRESH", end <= screen.coveredThroughUtc, start);
        if (span === "FRESH") assert.equal(screen.status, "FRESH");
      }
    }
  }
});
