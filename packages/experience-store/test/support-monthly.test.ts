import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { StoreConflictError, StoreValidationError } from "../src/errors.ts";
import { bookingLine, confirmedSale, monthClosed, monthStatement, nextMonth, payoutDueOn, payoutMonthOf, previousClosedPayoutMonth, supportShare, type BookingPayoutFacts } from "../src/support-monthly.ts";

/* #507 (4): the monthly reward's pure rules: the Japan-time month, the 15th, the 15% rounded down, refunds and disputes taken off once, and the exceptions. */

const facts = (over: Partial<BookingPayoutFacts> = {}): BookingPayoutFacts => ({
  bookingId: "1", status: "CONFIRMED", capturedYen: 10_000, pricedTotalYen: 10_000, refundedYen: 0, lostDisputeYen: 0,
  refundInProgress: false, refundFailedOpen: false, disputeOpen: false, occurrenceEndUtc: "2020-01-01T00:00:00.000Z", ...over,
});
const ready = { exists: true, ready: true } as const;

describe("the month of an experience and its payment day", () => {
  it("is the Japan-time month of the day it was held, whatever the payment time", () => {
    assert.equal(payoutMonthOf("2026-11-30"), "2026-11-01");
    assert.equal(payoutMonthOf("2026-12-01"), "2026-12-01");
    assert.equal(payoutMonthOf("2026-02-28"), "2026-02-01");
    assert.throws(() => payoutMonthOf("2026-13-01"), StoreValidationError);
    assert.throws(() => payoutMonthOf("2026-11-31x"), StoreValidationError);
  });

  it("is paid on the 15th of the next month, across the year end, with no holiday rule assumed", () => {
    assert.equal(payoutDueOn("2026-11-01"), "2026-12-15");
    assert.equal(payoutDueOn("2026-12-01"), "2027-01-15");
    assert.equal(payoutDueOn("2026-01-01"), "2026-02-15");
    assert.equal(nextMonth("2026-12-01"), "2027-01-01");
    assert.throws(() => payoutDueOn("2026-11-15"), StoreValidationError, "only a month's first day names a month");
  });

  it("closes at the first moment of the next month in Japan time (15:00 UTC on the last day)", () => {
    assert.equal(monthClosed("2026-11-01", new Date("2026-11-30T14:59:59.999Z")), false, "23:59:59 on 11/30 in Japan");
    assert.equal(monthClosed("2026-11-01", new Date("2026-11-30T15:00:00.000Z")), true, "00:00 on 12/01 in Japan");
    assert.equal(monthClosed("2026-12-01", new Date("2026-12-31T15:00:00.000Z")), true);
    assert.equal(monthClosed("2026-12-01", new Date("2026-12-31T14:59:59.999Z")), false);
  });

  it("selects the previous closed JST month at its UTC boundary", () => {
    assert.equal(previousClosedPayoutMonth(new Date("2026-11-30T14:59:59.999Z")), "2026-10-01");
    assert.equal(previousClosedPayoutMonth(new Date("2026-11-30T15:00:00.000Z")), "2026-11-01");
    assert.equal(previousClosedPayoutMonth(new Date("2026-12-31T15:00:00.000Z")), "2026-12-01");
  });
});

describe("a booking's share", () => {
  it("takes 15% of the confirmed sale, rounded down; the host has the rest", () => {
    assert.deepEqual(supportShare(10_000), { niho: 1_500, host: 8_500 });
    assert.deepEqual(supportShare(8_000), { niho: 1_200, host: 6_800 }, "10,000 yen with 2,000 refunded");
    assert.deepEqual(supportShare(0), { niho: 0, host: 0 }, "a full refund pays nothing");
    assert.deepEqual(supportShare(9_999), { niho: 1_499, host: 8_500 }, "the fraction of a yen is the host's");
    assert.deepEqual(supportShare(6), { niho: 0, host: 6 });
    assert.deepEqual(supportShare(7), { niho: 1, host: 6 });
  });

  it("takes a refund and a lost dispute off once, and refuses sums that take more than was paid", () => {
    assert.equal(confirmedSale(10_000, 2_000, 0), 8_000);
    assert.equal(confirmedSale(10_000, 2_000, 3_000), 5_000);
    assert.equal(confirmedSale(10_000, 10_000, 0), 0);
    assert.throws(() => confirmedSale(10_000, 6_000, 4_001), StoreConflictError, "the same yen would be taken off twice");
    assert.throws(() => confirmedSale(10_000, -1, 0), StoreValidationError);
    assert.throws(() => confirmedSale(10_000.5, 0, 0), StoreValidationError);
  });

  it("is the booking's line when all is in order, and nothing but the reasons when it is not", () => {
    assert.deepEqual(bookingLine(facts({ refundedYen: 2_000 })).line, { bookingId: "1", capturedYen: 10_000, refundedYen: 2_000, lostDisputeYen: 0, confirmedYen: 8_000, nihoYen: 1_200, hostYen: 6_800 });
    const cases: [Partial<BookingPayoutFacts>, string[]][] = [
      [{ status: "PAYMENT_REVIEW" }, ["PAYMENT_REVIEW"]],
      [{ refundInProgress: true }, ["REFUND_IN_PROGRESS"]],
      [{ refundFailedOpen: true }, ["REFUND_FAILED"]],
      [{ disputeOpen: true }, ["DISPUTE_OPEN"]],
      [{ occurrenceEndUtc: "2999-12-01T16:00:00.000Z" }, ["OCCURRENCE_IN_PROGRESS"]],
      [{ capturedYen: null }, ["NO_CAPTURED_PAYMENT"]],
      [{ capturedYen: 9_000 }, ["AMOUNT_MISMATCH"]],
      [{ refundedYen: 6_000, lostDisputeYen: 5_000 }, ["AMOUNT_MISMATCH"]],
    ];
    for (const [over, expected] of cases) {
      const result = bookingLine(facts(over));
      assert.equal(result.line, null, JSON.stringify(over));
      assert.deepEqual(result.exceptions, expected, JSON.stringify(over));
    }
    // A cancelled booking that was never paid has no sale and no reason; a cancelled paid one is fully refunded.
    assert.deepEqual(bookingLine(facts({ status: "CANCELLED", capturedYen: null, pricedTotalYen: 0 })), { line: null, exceptions: [] });
    assert.deepEqual(bookingLine(facts({ status: "CONFIRMED", capturedYen: null, pricedTotalYen: 0 })), { line: null, exceptions: [] });
    assert.equal(bookingLine(facts({ status: "CANCELLED", refundedYen: 10_000 })).line?.hostYen, 0);
  });

  it("keeps a month-end cross-midnight occurrence pending until its genuine snapshot end", () => {
    const overnight = facts({ occurrenceEndUtc: "2026-11-30T16:00:00.000Z" }); // 12/1 01:00 JST, but localDate is 11/30.
    assert.deepEqual(bookingLine(overnight, new Date("2026-11-30T15:00:00.000Z")).exceptions, ["OCCURRENCE_IN_PROGRESS"]);
    assert.equal(bookingLine(overnight, new Date("2026-11-30T15:59:59.999Z")).line, null);
    assert.equal(bookingLine(overnight, new Date("2026-11-30T16:00:00.000Z")).line?.hostYen, 8_500);
  });
});

describe("a host's month", () => {
  it("sums the lines, each rounded on its own, and is payable only without any exception and with something to pay", () => {
    const month = monthStatement([facts({ bookingId: "1" }), facts({ bookingId: "2", capturedYen: 9_999, pricedTotalYen: 9_999 }), facts({ bookingId: "3", refundedYen: 2_000 })], ready);
    assert.deepEqual(month.exceptions, []);
    assert.deepEqual(month.totals, { bookingCount: 3, capturedYen: 29_999, refundedYen: 2_000, lostDisputeYen: 0, confirmedYen: 27_999, nihoYen: 1_500 + 1_499 + 1_200, hostYen: 8_500 + 8_500 + 6_800 });
    assert.equal(month.totals.nihoYen + month.totals.hostYen, month.totals.confirmedYen, "nothing is lost or counted twice");
    assert.equal(month.payable, true);
    assert.equal(monthStatement([facts({ refundedYen: 10_000, status: "CANCELLED" })], ready).payable, false, "nothing to pay");
    assert.equal(monthStatement([], ready).payable, false);
    assert.deepEqual(monthStatement([facts({ refundedYen: 10_000, status: "CANCELLED" })], { exists: false, ready: false }).exceptions, [], "nothing payable does not require a bank account");
  });

  it("waits, whole, for the office when one booking or the payout account is not in order", () => {
    const withReview = monthStatement([facts({ bookingId: "1" }), facts({ bookingId: "2", disputeOpen: true })], ready);
    assert.deepEqual([withReview.payable, withReview.exceptions, withReview.totals.bookingCount], [false, ["DISPUTE_OPEN"], 1]);
    assert.deepEqual(monthStatement([facts()], { exists: false, ready: false }).exceptions, ["NO_PAYOUT_ACCOUNT"]);
    assert.deepEqual(monthStatement([facts()], { exists: true, ready: false }).exceptions, ["PAYOUT_ACCOUNT_NOT_READY"]);
    assert.equal(monthStatement([facts()], { exists: false, ready: false }).payable, false);
  });

  it("refuses a booking listed twice (it would be paid twice)", () => {
    assert.throws(() => monthStatement([facts({ bookingId: "1" }), facts({ bookingId: "1" })], ready), StoreConflictError);
  });
});
