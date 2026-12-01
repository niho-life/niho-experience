import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { refundedFeeShare, type HostGuestBooking } from "@niho-experience/experience-store";
import { HostBookingDetail } from "@/components/host/HostBookingDetail";
import { bookingActions, bookingGroups, bookingRequestRows, bookingsHref, bookingStateRows, bookingStatusLabel, matchesBookingFilter, refundedFeeShareYen, siteFeeBreakdown } from "./bookings";
import {
  asksToContact,
  isSiteCancelNotDone,
  isSiteCancelResultUnknown,
  mergeSiteBookings,
  mergeSiteExperiences,
  SITE_BOOKING_EMBED_CHANNEL,
  SITE_BOOKING_ERASED_TEXT,
  SITE_CANCEL_NOT_DONE_LEAD,
  SITE_CANCEL_RESULT_UNKNOWN_TEXT,
  siteBooking,
  siteBookingExperiences,
  SITE_CONTACT_ASK,
  SITE_BOOKING_SUPPORT_HANDLES_TEXT,
  SITE_BOOKING_SUPPORT_TEXT,
  SITE_SESSION_SUPPORT_TEXT,
  siteBookingNotCancelledText,
  siteCancellationLines,
  siteOtaStayLines,
  siteSessionNotCancelledText,
} from "./site-bookings";
import type { HostBooking } from "./types";

/** 予約 for this site's bookings (#285 slice 8): the experience DB's booking as the screen shows it. Synthetic data. */
const STORED: HostGuestBooking = {
  publicBookingId: "00000000-0000-4000-8000-000000000285",
  productId: "tea",
  productTitle: "Synthetic tea ceremony",
  offerId: "sample-am",
  status: "CONFIRMED",
  localDate: "2026-11-05",
  localStartTime: "10:00",
  timeZone: "Asia/Tokyo",
  startUtc: "2026-11-05T01:00:00.000Z",
  endUtc: "2026-11-05T02:30:00.000Z",
  adultCount: 2,
  childCount: 1,
  language: "EN",
  salesChannel: "SITE",
  guest: {
    name: "Sample Guest",
    phone: "+81 90 0000 0000",
    note: "Sample note",
    answers: [
      { questionId: "diet", prompt: "Food needs", text: null, options: [{ id: "veg", label: "Vegetarian" }, { id: "gone", label: null }] },
      { questionId: "arrival", prompt: null, text: "Kamakura", options: [] },
    ],
  },
  currency: "JPY",
  adultUnitAmount: 4000,
  childUnitAmount: 2000,
  totalAmount: 10000,
  platformFee: { supportEnabled: false, basisPoints: 1000, amount: 1000 },
  saleConditions: { minimumChargeableParticipants: 1, minimumAttendance: null, cancellationWindowMinutesBeforeStart: 1440, cancellationRefundBasisPoints: 10000 },
  providerAmount: 9000,
  cancellationPolicy: "FREE_UNTIL_24H",
  bookedAtUtc: "2026-10-31T03:04:00.000Z",
  paidAtUtc: "2026-10-31T03:06:00.000Z",
  cancelledAtUtc: null,
  cancelledBy: null,
  cancellationReason: null,
  cancellationNote: null,
  refundedAmount: 0,
  refundPendingAmount: 0,
  refundFailed: false,
  cancellationRequested: false,
};

describe("siteBooking", () => {
  it("names a booking from the widget on the host's own site as its 申込経路, without the site's address (#638)", () => {
    expect(siteBooking({ ...STORED, salesChannel: "EMBED" }).channel).toBe(SITE_BOOKING_EMBED_CHANNEL);
    expect(SITE_BOOKING_EMBED_CHANNEL).toBe("自分のサイト（埋め込み）");
    expect(siteBooking(STORED).channel).toBe("体験サイト");
  });

  it("shows the occurrence, the party, the guest's words and the snapshot's money, never a phone or an address", () => {
    const booking = siteBooking(STORED);
    expect(booking).toEqual({
      id: STORED.publicBookingId,
      experienceId: "tea",
      offerId: "sample-am",
      offer: "Synthetic tea ceremony",
      guest: "Sample Guest",
      language: "en",
      country: null,
      dietary: [],
      phone: null,
      attendance: null,
      date: "2026-11-05",
      start: "10:00",
      end: "11:30",
      adults: 2,
      children: 1,
      guests: 3,
      adultPriceYen: 4000,
      childPriceYen: 2000,
      amountYen: 10000,
      status: "confirmed",
      channel: "体験サイト",
      note: "Sample note",
      answers: [
        { question: "Food needs", answer: "Vegetarian、（削除された選択肢）" },
        { question: "（削除された質問）", answer: "Kamakura" },
      ],
      meetingGuide: null,
      authorizedAt: null,
      paidAt: "2026-10-31T12:06",
      respondBy: null,
      cancelRequestedAt: null,
      cancelledAt: null,
      cancelReason: null,
      cancelMessage: null,
      refundedYen: 0,
      timeline: [{ at: "2026-10-31T12:04", text: "申込" }, { at: "2026-10-31T12:06", text: "支払い" }],
      site: {
        timeZone: "Asia/Tokyo", fee: { amountYen: 1000, percent: 10, supportEnabled: false }, payoutYen: 9000, cancellationPolicy: "FREE_UNTIL_24H",
        cancellation: { by: null, reason: null, note: null, refundedYen: 0, refundPendingYen: 0, refundFailed: false, requested: false },
      },
    });
    expect(JSON.stringify(booking)).not.toMatch(/@|\+81/);
  });

  it("reads 確認待ち and 取消済み, and an erased guest by the retention text only", () => {
    const review = siteBooking({ ...STORED, status: "PAYMENT_REVIEW", language: "JA" });
    expect({ status: review.status, language: review.language, timeline: review.timeline.map((event) => event.text) }).toEqual({ status: "payment_review", language: "ja", timeline: ["申込", "支払い · 確認待ち"] });
    expect(bookingStatusLabel(review, "2026-10-31")).toEqual({ label: "確認待ち", tone: "wait" });
    expect(bookingActions(review.status)).toMatchObject({ approve: false, decline: false, cancel: false });

    const cancelled = siteBooking({ ...STORED, status: "CANCELLED", cancelledAtUtc: "2026-11-01T00:00:00.000Z" });
    expect({ status: cancelled.status, cancelledAt: cancelled.cancelledAt, last: cancelled.timeline.at(-1) }).toEqual({ status: "cancelled", cancelledAt: "2026-11-01T09:00", last: { at: "2026-11-01T09:00", text: "取消" } });

    const erased = siteBooking({ ...STORED, guest: null, platformFee: null, cancellationPolicy: null, paidAtUtc: null, childCount: 0, childUnitAmount: null });
    expect({ guest: erased.guest, note: erased.note, answers: erased.answers, site: erased.site, timeline: erased.timeline.length }).toEqual({
      guest: SITE_BOOKING_ERASED_TEXT, note: "", answers: [], site: { timeZone: "Asia/Tokyo", fee: null, payoutYen: 9000, cancellationPolicy: null, cancellation: { by: null, reason: null, note: null, refundedYen: 0, refundPendingYen: 0, refundFailed: false, requested: false } }, timeline: 1,
    });
  });

  it("says who cancelled, why and where the refund is, with the host's own note (#285 slice 7)", () => {
    const cancelled = siteBooking({
      ...STORED, status: "CANCELLED", cancelledAtUtc: "2026-11-01T00:00:00.000Z", cancelledBy: "HOST", cancellationReason: "WEATHER",
      cancellationNote: "Typhoon", refundedAmount: 4000, refundPendingAmount: 6000,
    });
    expect(cancelled.refundedYen).toBe(4000);
    expect(cancelled.timeline.at(-1)).toEqual({ at: "2026-11-01T09:00", text: "取消（ホスト）" });
    expect(cancelled.site?.cancellation).toEqual({ by: "host", reason: "雨・荒天", note: "Typhoon", refundedYen: 4000, refundPendingYen: 6000, refundFailed: false, requested: false });
    expect(siteCancellationLines(cancelled)).toEqual(["11/1 に取消（ホスト · 雨・荒天）", "¥4,000 を返金済み", "¥6,000 を返金中（Stripe の処理待ち）"]);
    const failed = siteBooking({ ...STORED, status: "CANCELLED", cancelledAtUtc: "2026-11-01T00:00:00.000Z", cancelledBy: "SUPPORT", cancellationReason: "LATE_PAYMENT", refundFailed: true });
    expect(siteCancellationLines(failed)).toEqual(["11/1 に取消（NIHO サポート · 支払いの遅れ）", "返金に失敗しました。NIHO サポートが対応します"]);
    const guest = siteBooking({ ...STORED, status: "CANCELLED", cancelledAtUtc: "2026-11-01T00:00:00.000Z", cancelledBy: "GUEST", cancellationReason: "GUEST_REQUEST" });
    expect(siteCancellationLines(guest)).toEqual(["11/1 に取消（予約者 · 予約者からの依頼）", "返金なし"]);
    const asked = siteBooking({ ...STORED, cancellationRequested: true });
    expect([asked.site?.cancellation?.requested, siteCancellationLines(asked)]).toEqual([true, []]);
  });

  it("flags a booking whose guest address was refused, with no address in it (#375)", () => {
    expect(siteBooking(STORED).site?.guestEmailUndeliverable).toBeUndefined();
    const refused = siteBooking({ ...STORED, mailUndeliverable: "NO_SUCH_ADDRESS" });
    expect(refused.site?.guestEmailUndeliverable).toBe(true);
    expect(JSON.stringify(refused.site)).not.toContain("NO_SUCH_ADDRESS");
  });

  it("keeps a guest date change in timeline order for both OWNER and COHOST", () => {
    const stored: HostGuestBooking = {
      ...STORED, status: "CANCELLED", cancelledAtUtc: "2026-11-01T00:00:00.000Z",
      changeHistory: [{ changedBy: "GUEST", fromStartUtc: "2026-11-04T01:00:00.000Z", toStartUtc: STORED.startUtc, occurredAtUtc: "2026-10-31T06:00:00.000Z" }],
    };
    for (const ownerFinancial of [true, false]) {
      const { timeline } = siteBooking(stored, ownerFinancial);
      expect(timeline.map((event) => event.text)).toEqual(["申込", "支払い", "日時変更（予約者） 2026/11/4 10:00 → 2026/11/5 10:00", "取消"]);
      expect(timeline[2]?.at).toBe("2026-10-31T15:00");
    }
  });

  it("shares only support action, outcome, and time with the host", () => {
    const booking = siteBooking({ ...STORED, supportHistory: [
      { type: "SUPPORT_ACTION", action: "SUPPORT_CHANGE", outcome: "OK", occurredAtUtc: "2026-11-01T00:00:30.000Z" },
      { type: "SUPPORT_ACTION", action: "SUPPORT_APPROVE", outcome: "CANCELLED", occurredAtUtc: "2026-11-01T00:00:00.000Z" },
      { type: "GUEST_CONTACT_SENT", action: null, outcome: null, occurredAtUtc: "2026-11-01T00:01:00.000Z" },
    ] });
    expect(booking.site?.supportHistory).toEqual([
      { at: "2026-11-01T09:00", text: "予約日の変更 · 変更しました" },
      { at: "2026-11-01T09:00", text: "取消依頼の承認・返金 · 予約を取り消しました" },
      { at: "2026-11-01T09:01", text: "NIHOサポートから予約者へ連絡" },
    ]);
    expect(JSON.stringify(booking.site?.supportHistory)).not.toMatch(/admin|memo|commandId|Private/);
  });

  it("carries only the booking-time operator kind into the host UI", () => {
    expect(siteBooking({ ...STORED, salesKind: "INDEPENDENT_10" }).site).toMatchObject({ salesKind: "INDEPENDENT_10", timeZone: "Asia/Tokyo" });
    expect(siteBooking({ ...STORED, salesKind: "NIHO_SUPPORT_15" }).site).toMatchObject({ salesKind: "NIHO_SUPPORT_15", timeZone: "Asia/Tokyo" });
    expect(siteBooking(STORED).site).not.toHaveProperty("salesKind");
  });

  it("adds the cancellation policy to 申込内容 (the fee is 料金・精算状況), and no refund total to 状態", () => {
    const booking = siteBooking(STORED);
    expect(bookingRequestRows(booking, "Synthetic tea ceremony")).toEqual([
      { label: "体験", value: "Synthetic tea ceremony" },
      { label: "人数", value: "3人（大人 2・子ども 1）" },
      { label: "金額", value: "¥10,000" },
      { label: "内訳", value: "大人 ¥4,000 × 2 ＋ 子ども ¥2,000 × 1" },
      { label: "言語", value: "英語" },
      { label: "申込経路", value: "体験サイト" },
      { label: "取消条件", value: "開始24時間前まで無料" },
      { label: "申込メモ", value: "Sample note", multiline: true },
      { label: "回答", answers: booking.answers },
    ]);
    const support = siteBooking({ ...STORED, platformFee: { supportEnabled: true, basisPoints: 1500, amount: 1500 }, providerAmount: 8500, cancellationPolicy: "NONE" });
    expect(bookingRequestRows(support, "").filter((row) => ["手数料", "受取額", "取消条件"].includes(row.label))).toEqual([{ label: "取消条件", value: "返金なし" }]);
    const cancelled = siteBooking({ ...STORED, status: "CANCELLED", cancelledAtUtc: "2026-11-01T00:00:00.000Z" });
    expect(bookingStateRows(cancelled).map((row) => row.label)).toEqual(["予約", "支払い", "取消"]);
  });

  it("breaks the money down as the experience DB fixed it at booking: what the guest paid, NIHO's fee and the host's amount", () => {
    expect(siteFeeBreakdown(siteBooking(STORED))).toEqual({
      supportEnabled: false, percent: 10, totalYen: 10000, feeYen: 1000, payoutYen: 9000,
      refundedYen: 0, refundPendingYen: 0, feeReturnedYen: 0, feeEstimated: false, netFeeYen: 1000, netPayoutYen: 9000,
    });
    // Support on: 15 %, and floor(total × rate) as the store fixed it (¥1,666 of ¥11,111), whatever the screen would round.
    const support = siteBooking({ ...STORED, totalAmount: 11111, platformFee: { supportEnabled: true, basisPoints: 1500, amount: 1666 }, providerAmount: 9445 });
    expect(siteFeeBreakdown(support)).toMatchObject({ supportEnabled: true, percent: 15, totalYen: 11111, feeYen: 1666, payoutYen: 9445, netPayoutYen: 9445 });
    // NIHO's bookings, and a snapshot without a fee, have no breakdown here.
    expect(siteFeeBreakdown({ amountYen: 10000 })).toBeNull();
    expect(siteFeeBreakdown(siteBooking({ ...STORED, platformFee: null }))).toBeNull();
  });

  it("gives NIHO's fee back with a refund in proportion, as Stripe does, and counts only the refunds Stripe finished", () => {
    const cancelled = { ...STORED, status: "CANCELLED" as const, cancelledAtUtc: "2026-11-01T00:00:00.000Z", cancelledBy: "HOST" as const };
    // A full refund gives the whole fee back: nothing is left to anyone.
    expect(siteFeeBreakdown(siteBooking({ ...cancelled, refundedAmount: 10000 }))).toMatchObject({ refundedYen: 10000, feeReturnedYen: 1000, feeEstimated: false, netFeeYen: 0, netPayoutYen: 0 });
    // A partial one: ¥3,333 of ¥10,000 gives back round(1,000 × 0.3333) = ¥333, worked out (Stripe may differ by ¥1).
    expect(siteFeeBreakdown(siteBooking({ ...STORED, refundedAmount: 3333 }))).toMatchObject({ refundedYen: 3333, feeReturnedYen: 333, feeEstimated: true, netFeeYen: 667, netPayoutYen: 6000 });
    // On its way: shown apart, the fee and the host's amount wait for Stripe.
    expect(siteFeeBreakdown(siteBooking({ ...cancelled, refundPendingAmount: 10000 }))).toMatchObject({ refundedYen: 0, refundPendingYen: 10000, feeReturnedYen: 0, netFeeYen: 1000, netPayoutYen: 9000 });
    expect(siteFeeBreakdown(siteBooking({ ...cancelled, refundedAmount: 4000, refundPendingAmount: 6000 }))).toMatchObject({ refundedYen: 4000, refundPendingYen: 6000, feeReturnedYen: 400, netPayoutYen: 5400 });
  });

  it("shares the fee back by 売上's own rule, half up, to the yen", () => {
    for (const [fee, refunded, paid] of [[1000, 3333, 10000], [1500, 5, 10000], [1666, 5555, 11111], [3000, 15000, 30000], [1, 1, 3], [7, 1, 2], [150000, 999999, 1000000], [1000, 0, 10000], [1000, 10000, 10000]] as const) {
      expect(refundedFeeShareYen(fee, refunded, paid), `${fee} ${refunded} ${paid}`).toBe(refundedFeeShare(fee, refunded, paid));
    }
    // More than was paid counts as all of it; nothing paid gives nothing back.
    expect(refundedFeeShareYen(1000, 20000, 10000)).toBe(1000);
    expect(refundedFeeShareYen(1000, 100, 0)).toBe(0);
  });

  it("lists a payment under review among これから while its day is ahead, keeping no seat", () => {
    const review = siteBooking({ ...STORED, publicBookingId: "00000000-0000-4000-8000-000000000286", status: "PAYMENT_REVIEW" });
    const confirmed = siteBooking(STORED);
    expect(matchesBookingFilter(review, "upcoming", "2026-11-01")).toBe(true);
    expect(matchesBookingFilter(review, "past", "2026-11-06")).toBe(true);
    const [group] = bookingGroups([confirmed, review], siteBookingExperiences([STORED]), { filter: "upcoming", experienceId: null }, "2026-11-01");
    expect({ seats: group?.seats, bookings: group?.bookings.length }).toEqual({ seats: "3人", bookings: 2 });
  });
});

describe("HostBookingDetail operator boundaries", () => {
  const render = (stored: HostGuestBooking, endpoint?: string) => renderToStaticMarkup(createElement(HostBookingDetail, {
    booking: siteBooking(stored), experienceTitle: stored.productTitle, today: "2026-11-01", headingId: "booking-heading", notice: "",
    conversation: { href: "/host/messages?booking=sample", last: null }, providerId: "sample-provider",
    supportPreview: false, supportHistoryEnabled: false, feeSummaryEnabled: false, translateEnabled: false,
    bookingChangeEndpoint: endpoint, onApprove: () => undefined, onDecline: () => undefined, onCancel: () => undefined,
    onSiteCancel: () => undefined,
  }));

  it("lets an exact independent booking change date without replacing the normal detail panels", () => {
    const html = render({ ...STORED, salesKind: "INDEPENDENT_10" }, "/host/api/bookings/change?providerId=sample-provider");
    expect(html).toContain("予約日を変更する");
    expect(html).toContain("人数と料金を変えずに変更します");
    expect(html).toContain("申込内容");
    expect(html).toContain("メッセージを送る");
  });

  it("says where the guest's phone for the day is, with the session's address, for a booking made here (#885)", () => {
    const html = renderToStaticMarkup(createElement(HostBookingDetail, {
      booking: siteBooking(STORED), experienceTitle: STORED.productTitle, today: "2026-11-01", headingId: "booking-heading", notice: "",
      conversation: null, sessionLink: "/host/bookings/session?date=2026-11-05", providerId: "sample-provider",
      supportPreview: false, supportHistoryEnabled: false, feeSummaryEnabled: false, translateEnabled: false,
      onApprove: () => undefined, onDecline: () => undefined, onCancel: () => undefined,
    })).replace(/<!-- -->/g, "");
    expect(html).toContain("当日、会えないときに使う電話番号は、予約者が入れたときだけ、この回の画面に出ます。");
    expect(html).toContain('href="/host/bookings/session?date=2026-11-05"');
    // The number itself is not on this screen: the rule that only the session shows a phone stays.
    expect(html).not.toContain("+81 90 0000 0000");
  });

  it("keeps a NIHO-support booking practical and historical, with direct controls owned by the office", () => {
    const html = render({ ...STORED, salesKind: "NIHO_SUPPORT_15", supportHistory: [
      { type: "SUPPORT_ACTION", action: "SUPPORT_CHANGE", outcome: "OK", occurredAtUtc: "2026-11-01T00:00:00.000Z" },
    ] }, "/host/api/bookings/change?providerId=sample-provider");
    expect(html).toContain("この予約のメッセージ、日付変更、取消・返金は NIHO サポートが対応します");
    expect(html).toContain("予約日の変更 · 変更しました");
    expect(html).toContain("申込内容");
    expect(html).not.toContain("予約日を変更する");
    expect(html).not.toContain("メッセージを送る");
    expect(html).not.toContain("取り消して全額を返金する");
  });
});

describe("取消が行われなかったとき・結果が分からないとき (#865)", () => {
  it("says a result that is not known is not a failure: it may have gone through, with the refund", () => {
    expect(SITE_CANCEL_RESULT_UNKNOWN_TEXT).toBe("取消の結果を確認できません。返金されている場合があります。状態を読み直してください。");
    expect(isSiteCancelResultUnknown(SITE_CANCEL_RESULT_UNKNOWN_TEXT)).toBe(true);
    // The load failure a cancellation used to be answered with says nothing of a refund and invites a second try.
    expect(isSiteCancelResultUnknown("予約を読み込めませんでした。時間をおいて、もう一度お試しください。")).toBe(false);
    expect(isSiteCancelResultUnknown("取り消せませんでした。時間をおいて、もう一度お試しください。")).toBe(false);
  });

  it("gives the reason and what to do next for a booking that was not cancelled, from the booking as it is now", () => {
    const confirmed = siteBooking(STORED);
    const cancelled = siteBooking({ ...STORED, status: "CANCELLED", cancelledAtUtc: "2026-11-01T00:00:00.000Z", cancelledBy: "GUEST" });
    const review = siteBooking({ ...STORED, status: "PAYMENT_REVIEW" });
    const office = siteBooking({ ...STORED, salesKind: "NIHO_SUPPORT_15" });
    const texts = [cancelled, review, office, confirmed].map(siteBookingNotCancelledText);
    expect(texts[0]).toBe("取り消しは行われていません。この予約は、すでに取り消されています。返金の状況は、この下の記録で確かめられます。");
    expect(texts[1]).toContain("支払いの確認待ちです");
    expect(texts[1]).toContain("ここですることはありません");
    expect(texts[2]).toContain("NIHO サポートが行います");
    expect(texts[3]).toContain("お問い合わせください");
    for (const text of texts) {
      expect(text.startsWith(SITE_CANCEL_NOT_DONE_LEAD)).toBe(true);
      expect(isSiteCancelNotDone(text)).toBe(true);
    }
    // A success is never taken for it.
    expect(isSiteCancelNotDone("予約を取り消しました。予約者に ¥10,000 を全額返金します")).toBe(false);
  });

  it("gives the reason for a session that was not called off", () => {
    const own = (booking: HostBooking) => ({ bookings: [booking] });
    const confirmed = siteBooking(STORED);
    expect(siteSessionNotCancelledText(own(siteBooking({ ...STORED, salesKind: "NIHO_SUPPORT_15" })))).toContain("NIHO サポートが行う予約があるため、まとめては中止できません");
    expect(siteSessionNotCancelledText(own(siteBooking({ ...STORED, status: "CANCELLED", cancelledAtUtc: "2026-11-01T00:00:00.000Z", cancelledBy: "HOST" })))).toContain("確定している予約がありません");
    expect(siteSessionNotCancelledText(null)).toContain("確定している予約がありません");
    expect(siteSessionNotCancelledText(own(confirmed))).toContain("ここから中止できません");
    for (const session of [null, own(confirmed)]) expect(isSiteCancelNotDone(siteSessionNotCancelledText(session))).toBe(true);
  });

  it("names, for each reservation site, how many of its guests stay booked there, leaving out the cancelled", () => {
    const ota = (siteLabel: string, status: HostBooking["status"] = "confirmed") => ({ status, ota: { siteLabel } as NonNullable<HostBooking["ota"]> });
    const own = siteBooking(STORED);
    expect(siteOtaStayLines([own, ota("Airbnb"), ota("Airbnb"), ota("GetYourGuide"), ota("じゃらん", "cancelled")])).toEqual([
      "Airbnb の 2 件は取り消されません。Airbnb で取り消してください。",
      "GetYourGuide の 1 件は取り消されません。GetYourGuide で取り消してください。",
    ]);
    expect(siteOtaStayLines([own])).toEqual([]);
  });
});

describe("HostBookingDetail after a cancellation (#865)", () => {
  const render = (patch: Record<string, unknown>) => renderToStaticMarkup(createElement(HostBookingDetail, {
    booking: siteBooking(STORED), experienceTitle: STORED.productTitle, today: "2026-11-01", headingId: "booking-heading", notice: "",
    conversation: null, providerId: "sample-provider", supportPreview: false, supportHistoryEnabled: false, feeSummaryEnabled: false, translateEnabled: false,
    onApprove: () => undefined, onDecline: () => undefined, onCancel: () => undefined, onSiteCancel: () => undefined, ...patch,
  })).replace(/<!-- -->/g, "");

  it("offers the cancellation, and nothing else of it, while no result is unknown", () => {
    const html = render({});
    expect(html).toContain("取り消して全額を返金する");
    expect(html).not.toContain("読み直す");
  });

  it("puts 読み直す in place of the cancel entry when the result is not known, so the same cancellation is not asked twice", () => {
    const html = render({ siteCancelUnknown: true });
    expect(html).toContain(SITE_CANCEL_RESULT_UNKNOWN_TEXT);
    expect(html).toContain("読み直す");
    expect(html).toContain('role="alert"');
    expect(html).not.toContain("取り消して全額を返金する");
    expect(html).not.toContain("取り消しています");
    // The load failure's words are gone from this path.
    expect(html).not.toContain("予約を読み込めませんでした");
  });

  it("shows a cancellation that did not happen as a caution, never as the green success", () => {
    const text = siteBookingNotCancelledText(siteBooking({ ...STORED, status: "PAYMENT_REVIEW" }));
    const warn = render({ notice: text, noticeWarn: true });
    expect(warn).toContain(text);
    expect(warn).toContain('role="alert" class="text-body mt-5 rounded-2xl bg-warn-pale');
    // The green band (with its check) is the success's; the status pill's own green is not it.
    expect(warn).not.toContain("mt-5 flex items-start gap-2 rounded-2xl bg-leaf-pale");
    const ok = render({ notice: "予約を取り消しました。予約者に ¥10,000 を全額返金します" });
    expect(ok).toContain('role="status" class="text-body mt-5 flex items-start gap-2 rounded-2xl bg-leaf-pale');
    expect(ok).not.toContain("mt-5 rounded-2xl bg-warn-pale px-4 py-3 text-warn");
  });
});

describe("where the host is sent to NIHO (#865)", () => {
  const BOOKING_NUMBER = "00000000-0000-4000-8000-000000000285";
  const render = (stored: HostGuestBooking, patch: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(HostBookingDetail, {
    booking: siteBooking(stored), experienceTitle: stored.productTitle, today: "2026-11-01", headingId: "booking-heading", notice: "",
    conversation: null, providerId: "sample-provider", supportPreview: false, supportHistoryEnabled: false, feeSummaryEnabled: false, translateEnabled: false,
    onApprove: () => undefined, onDecline: () => undefined, onCancel: () => undefined, onSiteCancel: () => undefined, ...patch,
  })).replace(/<!-- -->/g, "");
  const links = (html: string) => [...html.matchAll(/href="(mailto:[^"]+)"/g)].map((match) => decodeURIComponent(match[1]!.replaceAll("&amp;", "&")));

  it("never says to contact NIHO without the way to do it: each such text carries the link, with the booking's number", () => {
    for (const text of [SITE_BOOKING_SUPPORT_TEXT, SITE_SESSION_SUPPORT_TEXT, SITE_BOOKING_SUPPORT_HANDLES_TEXT]) {
      expect(asksToContact(text)).toBe(true);
      expect(text).not.toContain("NIHO サポートへご連絡ください");
    }
    expect(SITE_CONTACT_ASK).toBe("お問い合わせください");
    const html = render(STORED);
    expect(html).toContain("一部だけの返金や返金の相談は、お問い合わせください。");
    expect(links(html)).toHaveLength(1);
    expect(links(html)[0]).toContain(`予約番号: ${BOOKING_NUMBER}`);
  });

  it("puts the link by a payment under review and by a cancellation asked of NIHO, and by an office-handled booking", () => {
    expect(links(render({ ...STORED, status: "PAYMENT_REVIEW" })).length).toBeGreaterThanOrEqual(1);
    expect(render({ ...STORED, status: "PAYMENT_REVIEW" })).toContain("ご不明な点はお問い合わせください。");
    expect(links(render({ ...STORED, cancellationRequested: true }))).toHaveLength(2);
    const office = render({ ...STORED, salesKind: "NIHO_SUPPORT_15" });
    expect(office).toContain("NIHO サポートが対応します");
    expect(office).not.toContain("事務局");
    expect(links(office).length).toBeGreaterThanOrEqual(1);
  });

  it("keeps the guest's name, address and phone out of the link", () => {
    for (const link of links(render({ ...STORED, salesKind: "NIHO_SUPPORT_15" }))) {
      expect(link).not.toContain("Sample Guest");
      expect(link).not.toContain("+81");
      expect(link.replace("info@niho.life", "")).not.toContain("@");
    }
  });

  it("adds the link to a caution that asks to contact, and to none that does not", () => {
    const contact = siteBookingNotCancelledText(siteBooking(STORED));
    expect(asksToContact(contact)).toBe(true);
    expect(links(render(STORED, { notice: contact, noticeWarn: true }))).toHaveLength(2);
    const already = siteBookingNotCancelledText(siteBooking({ ...STORED, status: "CANCELLED", cancelledAtUtc: "2026-11-01T00:00:00.000Z", cancelledBy: "GUEST" }));
    expect(asksToContact(already)).toBe(false);
    expect(links(render({ ...STORED, status: "CANCELLED", cancelledAtUtc: "2026-11-01T00:00:00.000Z", cancelledBy: "GUEST" }, { notice: already, noticeWarn: true }))).toHaveLength(0);
  });
});

describe("siteBookingExperiences and the merges of 続きを見る", () => {
  it("names each experience once with its offers' length and no capacity", () => {
    const pm: HostGuestBooking = { ...STORED, publicBookingId: "00000000-0000-4000-8000-000000000287", offerId: "sample-pm", startUtc: "2026-11-05T05:00:00.000Z", endUtc: "2026-11-05T06:00:00.000Z" };
    expect(siteBookingExperiences([STORED, pm])).toEqual([
      { id: "tea", title: "Synthetic tea ceremony", offers: [{ id: "sample-am", capacity: null, durationMinutes: 90 }, { id: "sample-pm", capacity: null, durationMinutes: 60 }] },
    ]);
  });

  it("keeps a booking already on the list and joins new offers to known experiences", () => {
    const first = siteBooking(STORED);
    const second = siteBooking({ ...STORED, publicBookingId: "00000000-0000-4000-8000-000000000288" });
    expect(mergeSiteBookings([first], [{ ...first, guest: "Changed" }, second]).map((booking) => [booking.id, booking.guest])).toEqual([[first.id, "Sample Guest"], [second.id, "Sample Guest"]]);
    const am = { id: "tea", title: "Synthetic tea ceremony", offers: [{ id: "sample-am", capacity: null, durationMinutes: 90 }] };
    const walk = { id: "walk", title: "Synthetic walk", offers: [{ id: "sample-walk", capacity: null, durationMinutes: 60 }] };
    expect(mergeSiteExperiences([am], [{ ...am, offers: [...am.offers, { id: "sample-pm", capacity: null, durationMinutes: 60 }] }, walk])).toEqual([
      { ...am, offers: [...am.offers, { id: "sample-pm", capacity: null, durationMinutes: 60 }] },
      walk,
    ]);
  });
});

describe("bookingsHref", () => {
  it("links the selected Experience booking without a legacy-source selector", () => {
    expect(bookingsHref({ providerId: "sample-provider", filter: "past", booking: "b-1" })).toBe("/host/bookings?providerId=sample-provider&filter=past&booking=b-1");
    expect(bookingsHref({ providerId: "sample-provider", filter: "upcoming" })).toBe("/host/bookings?providerId=sample-provider");
  });
});
