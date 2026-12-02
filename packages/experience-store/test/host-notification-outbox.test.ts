import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PoolClient } from "pg";
import { StoreValidationError } from "../src/errors.ts";
import { HOST_MAIL_TOPICS } from "../src/host-mail-shared.ts";
import {
  enqueueBookingMessageNotification,
  enqueueBookingChangedNotification,
  enqueueGuestMessageNotification,
  enqueueGuestQuestionNotification,
  enqueueNewBookingNotification,
  enqueueNewReviewNotification,
  enqueueListingSuspensionNotification,
  enqueueOtaBookingNotification,
  HOST_NOTIFICATION_TOPICS,
  LISTING_SUSPENSION_FALLBACK_TITLE,
  HostNotificationOutbox,
  parseBookingMessagePayload,
  parseBookingChangedPayload,
  parseDayBeforeSummaryPayload,
  parseGuestMessagePayload,
  parseGuestQuestionPayload,
  parseNewBookingPayload,
  parseNewReviewPayload,
  parseListingSuspensionPayload,
  parseOtaBookingPayload,
} from "../src/host-notification-outbox.ts";

const HOUR = 60 * 60 * 1000;
const NOW = new Date("2026-11-01T00:00:00.000Z");
const booking = { providerId: "provider-a", bookingId: "bk-1", experienceTitle: "Synthetic Tea Ceremony", startsAt: "2026-11-20T10:00:00+09:00", seats: 2 };

function recordingClient() {
  const calls: { sql: string; params: unknown[] }[] = [];
  const client = { query: async (sql: string, params: unknown[]) => {
    const optionalMail = sql.includes("JOIN host_notification_addresses") && [HOST_MAIL_TOPICS.guestMessage, HOST_MAIL_TOPICS.guestQuestion,
      HOST_MAIL_TOPICS.bookingMessage, HOST_MAIL_TOPICS.bookingChanged, HOST_MAIL_TOPICS.newReview, HOST_MAIL_TOPICS.listingSuspension].includes(params[3] as never);
    if (!optionalMail) calls.push({ sql, params });
    return { rowCount: 1, rows: [] };
  } };
  return { client: client as unknown as PoolClient, calls };
}

describe("host notification payloads (#177 P2)", () => {
  const message = { v: 1, bookingId: "bk-1", messageId: "msg-1", experienceTitle: "Synthetic Tea Ceremony", startsAt: "2026-11-20T01:00:00.000Z", seats: 2 };

  it("reads exactly the closed shape", () => {
    assert.deepEqual(parseGuestMessagePayload(message), message);
    assert.equal(parseGuestMessagePayload({ ...message, messageId: undefined }), null);
  });

  it("parses date-scoped host summaries without accepting guest or message details", () => {
    const payload = { v: 1, localDate: "2026-11-05", bookingCount: 2, participantCount: 3 };
    assert.deepEqual(parseDayBeforeSummaryPayload(payload), payload);
    for (const bad of [
      { ...payload, localDate: "2026-02-30" }, { ...payload, bookingCount: 0 },
      { ...payload, participantCount: 1.5 }, { ...payload, guestName: "Synthetic Guest" },
    ]) assert.equal(parseDayBeforeSummaryPayload(bad), null);
  });

  it("refuses a stored JSON null where an instant belongs", () => {
    assert.equal(parseGuestMessagePayload({ ...message, startsAt: null }), null);
  });

  it("refuses unknown keys, missing keys, wrong types and out-of-range values", () => {
    for (const extra of [{ guestName: "合成 予約者" }, { body: "synthetic text" }, { amount: 12000 }]) {
      assert.equal(parseGuestMessagePayload({ ...message, ...extra }), null);
    }
    const { seats: _seats, ...missing } = message;
    for (const bad of [
      missing, null, [], "text",
      { ...message, v: 2 }, { ...message, bookingId: "bk/1" }, { ...message, bookingId: "b".repeat(49) }, { ...message, messageId: "" },
      { ...message, experienceTitle: " " }, { ...message, experienceTitle: "体".repeat(201) }, { ...message, seats: 0 }, { ...message, seats: 501 },
      { ...message, seats: 1.5 }, { ...message, seats: "2" }, { ...message, startsAt: "2026-11-20" }, { ...message, startsAt: "2026-11-20T10:00:00+09:00" },
    ]) assert.equal(parseGuestMessagePayload(bad), null, JSON.stringify(bad));
  });
});

describe("question and new booking payloads (#285 slice 5)", () => {
  const question = { v: 1, threadId: "00000000-0000-4000-8000-0000000000aa", messageId: "00000000-0000-4000-8000-000000000101", experienceTitle: "Synthetic Tea Ceremony" };
  const newBooking = { v: 1, bookingId: "0f8fad5b-d9cb-469f-a165-708677289501", experienceTitle: "Synthetic Tea Ceremony", startsAt: "2026-11-20T01:00:00.000Z", seats: 3 };

  it("reads exactly the closed shapes, with nothing about who wrote or what", () => {
    assert.deepEqual(parseGuestQuestionPayload(question), question);
    assert.deepEqual(parseNewBookingPayload(newBooking), newBooking);
    assert.equal(parseGuestQuestionPayload(newBooking), null);
    assert.equal(parseNewBookingPayload(question), null);
    for (const extra of [{ guestName: "Sample Guest" }, { body: "synthetic text" }, { guestEmail: "guest@example.com" }, { amount: 12000 }]) {
      assert.equal(parseGuestQuestionPayload({ ...question, ...extra }), null);
      assert.equal(parseNewBookingPayload({ ...newBooking, ...extra }), null);
    }
    for (const bad of [{ ...question, v: 2 }, { ...question, threadId: "../admin" }, { ...question, messageId: "" }, { ...question, experienceTitle: " " }]) {
      assert.equal(parseGuestQuestionPayload(bad), null, JSON.stringify(bad));
    }
    for (const bad of [{ ...newBooking, seats: 0 }, { ...newBooking, startsAt: null }, { ...newBooking, startsAt: "2026-11-20T10:00:00+09:00" }, { ...newBooking, bookingId: "bk/1" }]) {
      assert.equal(parseNewBookingPayload(bad), null, JSON.stringify(bad));
    }
  });

  it("writes one row per message or booking, due now, with a title clipped to what a row holds", async () => {
    const { client, calls } = recordingClient();
    const longTitle = `Synthetic ${"tea ".repeat(70)}`.trim();
    await enqueueGuestQuestionNotification(client, { providerId: "provider-a", threadId: question.threadId, messageId: question.messageId, experienceTitle: longTitle });
    assert.deepEqual(calls[0]!.params.slice(0, 5), ["provider-a", "guest_question_thread", question.threadId, HOST_NOTIFICATION_TOPICS.guestQuestion, `host-push:guest-question:${question.messageId}`]);
    assert.equal(calls[0]!.params[6], null);
    const payload = JSON.parse(String(calls[0]!.params[5]));
    assert.deepEqual(Object.keys(payload).sort(), ["experienceTitle", "messageId", "threadId", "v"]);
    assert.equal(payload.experienceTitle.length, 200);
    assert.ok(payload.experienceTitle.endsWith("…"));
    assert.ok(parseGuestQuestionPayload(payload));
    // An emoji at the cut is kept whole or left out, never halved: half of a surrogate pair is not valid JSON for jsonb.
    await enqueueGuestQuestionNotification(client, { providerId: "provider-a", threadId: question.threadId, messageId: question.messageId, experienceTitle: `${"a".repeat(198)}🍵Tea` });
    const clipped = JSON.parse(String(calls[1]!.params[5])).experienceTitle as string;
    assert.equal(clipped, `${"a".repeat(198)}…`);
    assert.doesNotMatch(clipped, /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/);
    calls.splice(1);

    await enqueueNewBookingNotification(client, { providerId: "provider-a", bookingId: newBooking.bookingId, experienceTitle: "Synthetic Tea Ceremony", startsAt: "2026-11-20T10:00:00+09:00", seats: 3 });
    assert.deepEqual(calls[1]!.params.slice(0, 5), ["provider-a", "booking", newBooking.bookingId, HOST_NOTIFICATION_TOPICS.newBooking, `host-push:new-booking:${newBooking.bookingId}`]);
    assert.deepEqual(JSON.parse(String(calls[1]!.params[5])), newBooking);
    assert.match(calls[1]!.sql, /ON CONFLICT \(provider_id, deduplication_key\) DO NOTHING/);
  });

  it("refuses invalid input before touching the database", async () => {
    const { client, calls } = recordingClient();
    const ok = { providerId: "provider-a", threadId: question.threadId, messageId: question.messageId, experienceTitle: "Synthetic" };
    for (const bad of [{ ...ok, providerId: "" }, { ...ok, threadId: "t/1" }, { ...ok, messageId: "" }, { ...ok, experienceTitle: "  " }]) {
      await assert.rejects(() => enqueueGuestQuestionNotification(client, bad), StoreValidationError);
    }
    const booked = { providerId: "provider-a", bookingId: newBooking.bookingId, experienceTitle: "Synthetic", startsAt: newBooking.startsAt, seats: 3 };
    for (const bad of [{ ...booked, seats: 0 }, { ...booked, startsAt: "soon" }, { ...booked, bookingId: "bk 1" }, { ...booked, experienceTitle: "" }]) {
      await assert.rejects(() => enqueueNewBookingNotification(client, bad), StoreValidationError);
    }
    assert.equal(calls.length, 0);
  });
});

describe("booking date change notification (#720)", () => {
  it("writes the minimum moved facts with a per-change push key", async () => {
    const { client, calls } = recordingClient();
    const changeId = "00000000-0000-4000-8000-000000000120";
    const input = {
      ...booking,
      bookingId: "00000000-0000-4000-8000-000000000119",
      startsAt: "2026-11-21T01:00:00.000Z",
      previousStartsAt: "2026-11-20T01:00:00.000Z",
      changeId,
    };
    await enqueueBookingChangedNotification(client, input);
    assert.deepEqual(calls[0]!.params.slice(0, 5), [
      "provider-a", "booking", input.bookingId, HOST_NOTIFICATION_TOPICS.bookingChanged, `host-push:booking-changed:${changeId}`,
    ]);
    assert.deepEqual(parseBookingChangedPayload(JSON.parse(String(calls[0]!.params[5]))), {
      v: 1, bookingId: input.bookingId, experienceTitle: booking.experienceTitle, startsAt: input.startsAt,
      previousStartsAt: input.previousStartsAt, seats: booking.seats,
    });
    assert.equal(JSON.stringify(calls).includes("guest@example"), false);
    assert.equal(calls.length, 1, "the optional email insert is independent and does not alter the push row");
  });
});

describe("new review notification (#109)", () => {
  it("carries only the review reference and experience title", async () => {
    const reviewId = "00000000-0000-4000-8000-000000000109";
    const { client, calls } = recordingClient();
    await enqueueNewReviewNotification(client, { providerId: "provider-a", reviewId, experienceTitle: "Synthetic tea" });
    assert.deepEqual(calls[0]!.params.slice(0, 5), ["provider-a", "guest_review", reviewId, HOST_NOTIFICATION_TOPICS.newReview, `host-push:new-review:${reviewId}`]);
    const payload = JSON.parse(String(calls[0]!.params[5]));
    assert.deepEqual(parseNewReviewPayload(payload), { v: 1, reviewId, experienceTitle: "Synthetic tea" });
    assert.equal(parseNewReviewPayload({ ...payload, guestEmail: "private@example.com" }), null);
  });
});

describe("booking message payloads (#285 slice 6b)", () => {
  const message = {
    v: 1, threadId: "00000000-0000-4000-8000-0000000000bb", messageId: "00000000-0000-4000-8000-000000000201",
    experienceTitle: "Synthetic Tea Ceremony", startsAt: "2026-11-20T01:00:00.000Z", seats: 3,
  };

  it("reads exactly the closed shape: the thread, the message, the experience, its time and the party, never who wrote or what", () => {
    assert.deepEqual(parseBookingMessagePayload(message), message);
    assert.equal(parseGuestQuestionPayload(message), null);
    assert.equal(parseGuestMessagePayload(message), null);
    for (const extra of [{ guestName: "Sample Guest" }, { body: "synthetic text" }, { guestEmail: "guest@example.com" }, { bookingId: "bk-1" }]) {
      assert.equal(parseBookingMessagePayload({ ...message, ...extra }), null);
    }
    for (const bad of [{ ...message, v: 2 }, { ...message, threadId: "../admin" }, { ...message, seats: 0 }, { ...message, startsAt: "2026-11-20T10:00:00+09:00" }, { ...message, experienceTitle: "" }]) {
      assert.equal(parseBookingMessagePayload(bad), null, JSON.stringify(bad));
    }
  });

  it("writes one row per message, due now, under the thread, and refuses invalid input before the database", async () => {
    const { client, calls } = recordingClient();
    await enqueueBookingMessageNotification(client, {
      providerId: "provider-a", threadId: message.threadId, messageId: message.messageId, experienceTitle: "Synthetic Tea Ceremony", startsAt: "2026-11-20T10:00:00+09:00", seats: 3,
    });
    assert.deepEqual(calls[0]!.params.slice(0, 5), ["provider-a", "guest_question_thread", message.threadId, HOST_NOTIFICATION_TOPICS.bookingMessage, `host-push:booking-message:${message.messageId}`]);
    assert.equal(calls[0]!.params[6], null);
    assert.deepEqual(JSON.parse(String(calls[0]!.params[5])), message);
    const ok = { providerId: "provider-a", threadId: message.threadId, messageId: message.messageId, experienceTitle: "Synthetic", startsAt: message.startsAt, seats: 2 };
    for (const bad of [{ ...ok, threadId: "t/1" }, { ...ok, messageId: "" }, { ...ok, seats: 0 }, { ...ok, startsAt: "soon" }, { ...ok, experienceTitle: " " }]) {
      await assert.rejects(() => enqueueBookingMessageNotification(client, bad), StoreValidationError);
    }
    assert.equal(calls.length, 1);
  });
});

describe("host notification producers (#177 P2)", () => {
  it("stores canonical instants and only the closed payload", async () => {
    const { client, calls } = recordingClient();
    await enqueueGuestMessageNotification(client, { ...booking, messageId: "msg-1", guestName: "合成 予約者" } as typeof booking & { messageId: string });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.params[4], "host-push:guest-message:msg-1");
    assert.equal(calls[0]!.params[6], null);
    assert.deepEqual(JSON.parse(String(calls[0]!.params[5])), { v: 1, bookingId: "bk-1", messageId: "msg-1", experienceTitle: "Synthetic Tea Ceremony", startsAt: "2026-11-20T01:00:00.000Z", seats: 2 });
    assert.match(calls[0]!.sql, /ON CONFLICT \(provider_id, deduplication_key\) DO NOTHING/);
  });

  it("refuses invalid input before touching the database", async () => {
    const { client, calls } = recordingClient();
    for (const bad of [
      { ...booking, providerId: "" }, { ...booking, bookingId: "bk 1" }, { ...booking, experienceTitle: "" }, { ...booking, seats: 0 }, { ...booking, startsAt: "soon" },
    ]) {
      await assert.rejects(() => enqueueGuestMessageNotification(client, { ...bad, messageId: "msg-1" }), StoreValidationError);
    }
    await assert.rejects(() => enqueueGuestMessageNotification(client, { ...booking, messageId: "msg/1" }), StoreValidationError);
    assert.equal(calls.length, 0);
  });

  it("has no approval-deadline topic: bookings are confirmed on payment and the host approves nothing (#109)", () => {
    assert.ok(!Object.values(HOST_NOTIFICATION_TOPICS).some((topic) => topic.includes("approval")));
  });
});

describe("HostNotificationOutbox input checks", () => {
  it("bounds the batch and the lease and checks row ids", async () => {
    const queries: unknown[][] = [];
    const outbox = new HostNotificationOutbox({ query: async (_sql: string, params: unknown[]) => { queries.push(params); return { rows: [] }; } } as never);
    await assert.rejects(() => outbox.claimDue(0, 60_000), StoreValidationError);
    await assert.rejects(() => outbox.claimDue(201, 60_000), StoreValidationError);
    await assert.rejects(() => outbox.claimDue(10, 999), StoreValidationError);
    await assert.rejects(() => outbox.complete("1; DROP TABLE outbox_messages", 1), StoreValidationError);
    await assert.rejects(() => outbox.complete("1", -1), StoreValidationError);
    await assert.rejects(() => outbox.retryAt("1", new Date(Number.NaN), 1), StoreValidationError);
    await assert.rejects(() => outbox.retryAt("1", new Date(), 1.5), StoreValidationError);
    assert.equal(queries.length, 0);
    assert.deepEqual(await outbox.claimDue(10, 60_000), []);
    assert.deepEqual(queries[0], [[
      HOST_NOTIFICATION_TOPICS.guestMessage, HOST_NOTIFICATION_TOPICS.guestQuestion, HOST_NOTIFICATION_TOPICS.newBooking, HOST_NOTIFICATION_TOPICS.assignmentRequest,
      HOST_NOTIFICATION_TOPICS.assignmentVacated,
      HOST_NOTIFICATION_TOPICS.cancellation, HOST_NOTIFICATION_TOPICS.bookingChanged, HOST_NOTIFICATION_TOPICS.bookingMessage, HOST_NOTIFICATION_TOPICS.googleCalendarAttention,
      HOST_NOTIFICATION_TOPICS.otaBooking, HOST_NOTIFICATION_TOPICS.newReview, HOST_NOTIFICATION_TOPICS.guestEmailDeliveryFailed,
      HOST_NOTIFICATION_TOPICS.dayBeforeSummary, HOST_NOTIFICATION_TOPICS.listingSuspension,
    ], 10, 60_000]);
  });

  it("creates tomorrow's confirmed attendee summary after 18:00 Japan time with a unique date key", async () => {
    const calls: { sql: string; params: unknown[] }[] = [];
    const outbox = new HostNotificationOutbox({ query: async (sql: string, params: unknown[]) => {
      calls.push({ sql, params }); return { rowCount: 1, rows: [] };
    } } as never);
    const now = new Date("2026-11-04T09:00:00.000Z"); // 18:00 in Japan
    assert.equal(await outbox.enqueueDueDayBeforeSummaries(now), 1);
    assert.deepEqual(calls[0]!.params, [now.toISOString(), HOST_NOTIFICATION_TOPICS.dayBeforeSummary, HOST_MAIL_TOPICS.dayBeforeSummary]);
    assert.match(calls[0]!.sql, /b\.status = 'CONFIRMED'/);
    assert.match(calls[0]!.sql, /adult_count \+ g\.child_count/);
    assert.match(calls[0]!.sql, /Asia\/Tokyo/);
    assert.match(calls[0]!.sql, /ON CONFLICT \(provider_id, deduplication_key\) DO NOTHING/);
    await assert.rejects(() => outbox.enqueueDueDayBeforeSummaries(new Date(Number.NaN)), StoreValidationError);
  });
});

describe("OTA booking notifications (#194)", () => {
  const ref = "0b8f5a8e-2c1d-4e7f-9a3b-5c6d7e8f9a0b";
  const base = {
    v: 1, change: "NEW", site: "GetYourGuide", ref, productId: "tea", experienceTitle: "Synthetic Tea Ceremony",
    startsAt: "2099-01-02T01:00:00.000Z", seats: 2,
  } as const;

  it("reads exactly the closed shape: a move carries its old time, a name only when given", () => {
    assert.deepEqual(parseOtaBookingPayload(base), base);
    assert.deepEqual(parseOtaBookingPayload({ ...base, guestName: "Synthetic Guest" }), { ...base, guestName: "Synthetic Guest" });
    const moved = { ...base, change: "RESCHEDULED", previousStartsAt: "2099-01-01T01:00:00.000Z" };
    assert.deepEqual(parseOtaBookingPayload(moved), moved);
    for (const bad of [
      { ...base, change: "RESCHEDULED" },
      { ...base, previousStartsAt: "2099-01-01T01:00:00.000Z" },
      { ...base, change: "MOVED" },
      { ...base, ref: "not-a-uuid" },
      { ...base, site: "Get Your Guide" },
      { ...base, seats: 0 },
      { ...base, startsAt: "2099-01-02T10:00:00+09:00" },
      { ...base, guestName: " padded " },
      { ...base, guestName: "line\nbreak" },
      { ...base, guestEmail: "guest@example.test" },
      { ...base, amount: 1000 },
    ]) assert.equal(parseOtaBookingPayload(bad), null, JSON.stringify(bad));
  });

  it("writes one row per ledger revision, with the name only when there is one", async () => {
    const { client, calls } = recordingClient();
    const input = {
      providerId: "provider-a", change: "NEW" as const, site: "GetYourGuide", ref, localRevision: 3, productId: "tea",
      experienceTitle: "Synthetic Tea Ceremony", startsAt: "2099-01-02T10:00:00+09:00", seats: 2,
    };
    assert.equal(await enqueueOtaBookingNotification(client, { ...input, guestName: "Synthetic Guest" }), 1);
    assert.equal(await enqueueOtaBookingNotification(client, { ...input, guestName: null }), 1);
    // Each call writes the push and its emails (#194 PR A): the email rows have no name and go to the product's people.
    assert.deepEqual(calls[0]!.params.slice(0, 5), ["provider-a", "external_reservation", ref, HOST_NOTIFICATION_TOPICS.otaBooking, `host-push:ota-booking:${ref}:3`]);
    assert.deepEqual(JSON.parse(calls[0]!.params[5] as string), { ...base, guestName: "Synthetic Guest" });
    assert.deepEqual(calls[1]!.params.slice(0, 5), ["provider-a", "external_reservation", ref, HOST_MAIL_TOPICS.otaBooking, `host-mail:ota-booking:${ref}:3`]);
    assert.deepEqual([JSON.parse(calls[1]!.params[5] as string), calls[1]!.params[6]], [base, "tea"]);
    assert.deepEqual(JSON.parse(calls[2]!.params[5] as string), base);
    assert.deepEqual(JSON.parse(calls[3]!.params[5] as string), base);
    await assert.rejects(() => enqueueOtaBookingNotification(client, { ...input, change: "RESCHEDULED" }), StoreValidationError);
    await assert.rejects(() => enqueueOtaBookingNotification(client, { ...input, localRevision: 0 }), StoreValidationError);
    await assert.rejects(() => enqueueOtaBookingNotification(client, { ...input, guestName: "x".repeat(201) }), StoreValidationError);
    assert.equal(calls.length, 4);
  });

  it("drops the guest's name from an OTA row once it is done", async () => {
    const queries: { sql: string; params: unknown[] }[] = [];
    const outbox = new HostNotificationOutbox({ query: async (sql: string, params: unknown[]) => { queries.push({ sql, params }); return { rows: [] }; } } as never);
    await outbox.complete("7", 1);
    assert.match(queries[0]!.sql, /payload - 'guestName'/);
    assert.equal(queries[0]!.params[3], HOST_NOTIFICATION_TOPICS.otaBooking);
  });
});

describe("listing suspension notifications (#109)", () => {
  const listing = { v: 1, productId: "sample-product-tea", experienceTitle: "Synthetic Tea Ceremony", change: "SUSPENDED" };

  it("reads exactly the closed shape: the product, its title and the change, never why or who", () => {
    assert.equal(HOST_NOTIFICATION_TOPICS.listingSuspension, "host.notify.listing_suspension");
    assert.deepEqual(parseListingSuspensionPayload(listing), listing);
    assert.deepEqual(parseListingSuspensionPayload({ ...listing, change: "CLEARED" }), { ...listing, change: "CLEARED" });
    for (const bad of [
      { ...listing, reasonCode: "POLICY_REVIEW" }, { ...listing, actorId: "niho-user-1" },
      { v: 1, productId: "sample-product-tea", change: "SUSPENDED" }, { v: 1, experienceTitle: "Synthetic Tea Ceremony", change: "SUSPENDED" },
      { ...listing, v: 2 }, { ...listing, change: "STOPPED" }, { ...listing, change: null }, { ...listing, productId: 7 },
      { ...listing, productId: "" }, { ...listing, productId: "-x" }, { ...listing, productId: "a b" }, { ...listing, productId: "p".repeat(257) },
      { ...listing, experienceTitle: "" }, { ...listing, experienceTitle: "体".repeat(201) }, { ...listing, experienceTitle: 1 }, null, [listing], "x",
    ]) assert.equal(parseListingSuspensionPayload(bad), null, JSON.stringify(bad)?.slice(0, 80));
  });

  it("writes one row per state version under the product, with a clipped title or a fixed word when it has none", async () => {
    const { client, calls } = recordingClient();
    await enqueueListingSuspensionNotification(client, {
      providerId: "provider-a", productId: "sample-product-tea", experienceTitle: `  ${"体".repeat(250)} `, change: "SUSPENDED", stateVersion: 4,
    });
    const [providerId, aggregateType, aggregateId, topic, key, payload, availableAt] = calls[0]!.params as string[];
    assert.deepEqual([providerId, aggregateType, aggregateId, topic, availableAt], ["provider-a", "experience_product", "sample-product-tea", HOST_NOTIFICATION_TOPICS.listingSuspension, null]);
    assert.match(key!, /^host-push:listing-suspension:[0-9a-f]{32}:4$/);
    const stored = JSON.parse(payload!);
    assert.deepEqual(Object.keys(stored).sort(), ["change", "experienceTitle", "productId", "v"]);
    assert.equal(stored.experienceTitle.length, 200);
    assert.ok(stored.experienceTitle.endsWith("…"));
    await enqueueListingSuspensionNotification(client, { providerId: "provider-a", productId: "sample-product-tea", experienceTitle: null, change: "CLEARED", stateVersion: 5 });
    assert.equal(JSON.parse(String(calls[1]!.params[5])).experienceTitle, LISTING_SUSPENSION_FALLBACK_TITLE);
    assert.notEqual(calls[1]!.params[4], key);
    // A long product ID still makes a key the table holds.
    await enqueueListingSuspensionNotification(client, { providerId: "provider-a", productId: "p".repeat(256), experienceTitle: "Synthetic", change: "CLEARED", stateVersion: 1 });
    assert.ok(String(calls[2]!.params[4]).length <= 256);
  });

  it("refuses invalid input before touching the database", async () => {
    const { client, calls } = recordingClient();
    const input = { providerId: "provider-a", productId: "sample-product-tea", experienceTitle: "Synthetic", change: "SUSPENDED" as const, stateVersion: 2 };
    await assert.rejects(() => enqueueListingSuspensionNotification(client, { ...input, providerId: "" }), StoreValidationError);
    await assert.rejects(() => enqueueListingSuspensionNotification(client, { ...input, productId: "a b" }), StoreValidationError);
    await assert.rejects(() => enqueueListingSuspensionNotification(client, { ...input, stateVersion: 0 }), StoreValidationError);
    await assert.rejects(() => enqueueListingSuspensionNotification(client, { ...input, change: "STOPPED" as never }), StoreValidationError);
    assert.equal(calls.length, 0);
  });
});
