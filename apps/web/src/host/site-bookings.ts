import type { CancellationReason, HostGuestBooking, HostGuestBookingAnswer } from "@niho-experience/experience-store";
import { bookingChangeHistoryText } from "@/lib/experience/booking-change-history";
import { actionTime, type BookingExperience } from "./bookings";
import { todayInJapan, yen } from "./format";
import type { HostBooking, HostBookingAnswer, HostBookingEvent, HostBookingStatus } from "./types";

/*
 * 予約 for the bookings travelers made on this site (#285 slice 8, docs/guest-booking.md「ホストの画面」): the
 * experience DB's booking as the bookings screen shows one (HostBooking), with who cancelled it, why and its refunds
 * (slice 7). Messages with the guest come with slice 6. Type-only use of the store: the screen's client code shares
 * these rules and texts.
 */

/** In place of the guest's name, note and answers once they were erased (a year after the experience). */
export const SITE_BOOKING_ERASED_TEXT = "保存期間を過ぎたため表示できません";
/*
 * Where a text sends the host to NIHO, it says この言葉 (SITE_CONTACT_ASK) and the screen puts the way to ask beside it (#865): HostContactLink,
 * with the booking's number where there is one. A text that asks to contact never leaves the host without it: `asksToContact` tells.
 */
export const SITE_CONTACT_ASK = "お問い合わせください";
export function asksToContact(text: string): boolean {
  return text.includes(SITE_CONTACT_ASK);
}

/** Beside the cancel action: the host refunds in full; anything else goes through NIHO. */
export const SITE_BOOKING_SUPPORT_TEXT = `取り消すと予約者に全額を返金します。一部だけの返金や返金の相談は、${SITE_CONTACT_ASK}。`;
/** この回: calling it off refunds everyone in full; anything else goes through NIHO. */
export const SITE_SESSION_SUPPORT_TEXT = `この回を中止すると、確定している予約者全員に全額を返金します。1 件だけの取消は予約の詳細から、一部だけの返金は${SITE_CONTACT_ASK}。`;
/** A payment under review, or a booking the guest asked support to cancel: support handles it. */
export const SITE_BOOKING_SUPPORT_HANDLES_TEXT = `NIHO サポートが対応します。ご不明な点は${SITE_CONTACT_ASK}。`;
/** The guest asked after free cancellation ended. */
export const SITE_BOOKING_REQUESTED_TEXT = "予約者が NIHO サポートに取消を依頼しています（無料取消の期限後）";

/** 取消理由 a host picks for one booking (the store's HOST_CANCELLATION_REASONS), and for a whole session. */
export const SITE_CANCEL_REASONS: readonly { value: CancellationReason; label: string }[] = [
  { value: "HOST_UNAVAILABLE", label: "ホストの都合" },
  { value: "WEATHER", label: "雨・荒天" },
  { value: "ILLNESS", label: "急病・けが" },
  { value: "GUEST_REQUEST", label: "予約者からの依頼" },
  { value: "OTHER", label: "その他" },
];
export const SITE_SESSION_CANCEL_REASONS: readonly { value: CancellationReason; label: string }[] = SITE_CANCEL_REASONS.filter((item) => item.value !== "GUEST_REQUEST");
const REASON_LABELS: Readonly<Record<string, string>> = { ...Object.fromEntries(SITE_CANCEL_REASONS.map((item) => [item.value, item.label])), LATE_PAYMENT: "支払いの遅れ" };
/** The host's own note on a cancellation: never sent to the guest. */
export const SITE_CANCEL_NOTE_MAX = 1000;

const CANCELLED_BY = { GUEST: "guest", HOST: "host", SUPPORT: "support" } as const;
const CANCELLED_BY_LABEL = { guest: "予約者", host: "ホスト", support: "NIHO サポート" } as const;
const SUPPORT_ACTION_LABELS: Readonly<Record<string, string>> = {
  SUPPORT_CHANGE: "予約日の変更",
  SUPPORT_CANCEL: "予約の取消・返金",
  SUPPORT_APPROVE: "取消依頼の承認・返金",
  SUPPORT_DECLINE: "取消依頼への辞退",
  SUPPORT_RESOLVE_REVIEW: "支払い確認後の取消・返金",
  SUPPORT_RETRY_REFUND: "返金の再試行",
  SUPPORT_CLOSE_REFUND: "返金対応の終了",
};
const SUPPORT_OUTCOME_LABELS: Readonly<Record<string, string>> = {
  OK: "変更しました",
  CANCELLED: "予約を取り消しました",
  DECLINED: "取消依頼を辞退しました",
  REFUND_RETRIED: "返金を再試行しました",
  REFUND_CLOSED: "返金対応を終了しました",
  NOT_CANCELLABLE: "操作対象外でした",
};

/** "11/4 に取消（ホスト · 雨・荒天）" and where the refund is: what 予約's detail says of a cancelled booking. */
export function siteCancellationLines(booking: Pick<HostBooking, "amountYen" | "cancelledAt" | "site">): string[] {
  const cancellation = booking.site?.cancellation;
  if (!cancellation) return [];
  const lines: string[] = [];
  if (booking.cancelledAt && cancellation.by) {
    const why = [CANCELLED_BY_LABEL[cancellation.by], cancellation.reason].filter(Boolean).join(" · ");
    lines.push(`${Number(booking.cancelledAt.slice(5, 7))}/${Number(booking.cancelledAt.slice(8, 10))} に取消（${why}）`);
  }
  if (cancellation.refundedYen > 0) lines.push(`${yen(cancellation.refundedYen)} を返金済み`);
  if (cancellation.refundPendingYen > 0) lines.push(`${yen(cancellation.refundPendingYen)} を返金中（Stripe の処理待ち）`);
  if (cancellation.refundFailed) lines.push("返金に失敗しました。NIHO サポートが対応します");
  if (booking.cancelledAt && cancellation.refundedYen === 0 && cancellation.refundPendingYen === 0 && !cancellation.refundFailed) lines.push(booking.amountYen === 0 ? "支払いなし・返金なし" : "返金なし");
  return lines;
}

/** A payment under review (確認待ち): it arrived after the hold was released. */
export const SITE_BOOKING_PAYMENT_REVIEW_TEXT = "仮押さえの期限のあとに支払いが届きました。席は確保されていません";
export const SITE_BOOKING_LOAD_FAILED_TEXT = "予約を読み込めませんでした。時間をおいて、もう一度お試しください。";

/*
 * 取消 (#865): what the host is told when a cancellation did not go as asked. The two cases are told apart by the
 * message (the actions answer the same shapes as before), so the screen shows each in its own way.
 */

/**
 * The cancellation was sent, and what became of it is not known: the answer was lost on the way, or the booking could not
 * be read back afterwards. It may have gone through, refund included, so the screen asks the host to read the state again
 * and never offers the same cancellation a second time.
 */
export const SITE_CANCEL_RESULT_UNKNOWN_TEXT = "取消の結果を確認できません。返金されている場合があります。状態を読み直してください。";
export function isSiteCancelResultUnknown(message: string): boolean {
  return message === SITE_CANCEL_RESULT_UNKNOWN_TEXT;
}

/** Starts every message of a cancellation the store did not carry out (a booking or session that cannot be cancelled): shown as a caution, not as a success. */
export const SITE_CANCEL_NOT_DONE_LEAD = "取り消しは行われていません。";
export function isSiteCancelNotDone(message: string): boolean {
  return message.startsWith(SITE_CANCEL_NOT_DONE_LEAD);
}

/** Why one booking was not cancelled, and what to do next, from the booking as the store has it now. */
export function siteBookingNotCancelledText(booking: Pick<HostBooking, "status" | "site">): string {
  const reason =
    booking.status === "cancelled" ? "この予約は、すでに取り消されています。返金の状況は、この下の記録で確かめられます。"
      : booking.status === "payment_review" ? "この予約は支払いの確認待ちです。確認と取消は NIHO サポートが行うため、ここですることはありません。"
        : booking.site?.salesKind === "NIHO_SUPPORT_15" ? "この予約の取消と返金は NIHO サポートが行います。ここですることはありません。"
          : `この予約は、いまの状態ではここから取り消せません。状態を確かめて、${SITE_CONTACT_ASK}。`;
  return `${SITE_CANCEL_NOT_DONE_LEAD}${reason}`;
}

/** Why a whole session was not called off, and what to do next, from its bookings as the store has them now (null: it has none here). */
export function siteSessionNotCancelledText(session: { readonly bookings: readonly Pick<HostBooking, "status" | "site" | "ota">[] } | null): string {
  const own = (session?.bookings ?? []).filter((booking) => !booking.ota);
  const reason =
    own.some((booking) => booking.status === "confirmed" && booking.site?.salesKind === "NIHO_SUPPORT_15")
      ? `この回には、取消と返金を NIHO サポートが行う予約があるため、まとめては中止できません。${SITE_CONTACT_ASK}。`
      : !own.some((booking) => booking.status === "confirmed")
        ? "この回には、確定している予約がありません。すでに取り消されているか、支払いの確認待ちです。表示を最新にしました。"
        : `この回は、いまの状態ではここから中止できません。状態を確かめて、${SITE_CONTACT_ASK}。`;
  return `${SITE_CANCEL_NOT_DONE_LEAD}${reason}`;
}

/**
 * この回を中止 cancels the bookings made here only: a reservation site's guests stay booked there. One line for each site,
 * with its name and how many, so the host cancels them where they were made. Cancelled ones are not counted.
 */
export function siteOtaStayLines(bookings: readonly Pick<HostBooking, "status" | "ota">[]): string[] {
  const counts = new Map<string, number>();
  for (const booking of bookings) {
    if (booking.ota && booking.status !== "cancelled") counts.set(booking.ota.siteLabel, (counts.get(booking.ota.siteLabel) ?? 0) + 1);
  }
  return [...counts].map(([site, count]) => `${site} の ${count} 件は取り消されません。${site} で取り消してください。`);
}
/** 申込経路 of a booking made on this site's own pages. */
export const SITE_BOOKING_CHANNEL = "体験サイト";
/** 申込経路 of a booking made from the widget on the host's own site (#638). The site's address is not shown. */
export const SITE_BOOKING_EMBED_CHANNEL = "自分のサイト（埋め込み）";
/** An answer whose question, or choice, the sale terms no longer have: the booking keeps only the answer. */
const DROPPED_QUESTION = "（削除された質問）";
const DROPPED_OPTION = "（削除された選択肢）";

const STATUS: Record<HostGuestBooking["status"], HostBookingStatus> = { CONFIRMED: "confirmed", PAYMENT_REVIEW: "payment_review", CANCELLED: "cancelled" };

/** YYYY-MM-DDTHH:MM in Japan, as the console dates things. */
function japanMinute(utc: string): string {
  const at = Date.parse(utc);
  return actionTime(todayInJapan(at), at);
}

function answerOf(answer: HostGuestBookingAnswer): HostBookingAnswer {
  const choices = answer.options.map((option) => option.label ?? DROPPED_OPTION);
  return { question: answer.prompt ?? DROPPED_QUESTION, answer: [answer.text ?? "", ...choices].filter(Boolean).join("、") };
}

/**
 * One booking made here as 予約 shows it. Never the guest's address (the store has none to give) and, as for
 * NIHO's bookings, never their phone: only この回 shows it (owner decision 2026-10-22, #103).
 */
export function siteBooking(stored: HostGuestBooking, ownerFinancial = true): HostBooking {
  const status = STATUS[stored.status];
  const bookedAt = japanMinute(stored.bookedAtUtc);
  const paidAt = stored.paidAtUtc ? japanMinute(stored.paidAtUtc) : null;
  const cancelledAt = stored.cancelledAtUtc ? japanMinute(stored.cancelledAtUtc) : null;
  const timeline: HostBookingEvent[] = [{ at: bookedAt, text: "申込" }];
  if (paidAt) timeline.push({ at: paidAt, text: status === "payment_review" ? "支払い · 確認待ち" : "支払い" });
  for (const change of stored.changeHistory ?? []) {
    timeline.push({ at: japanMinute(change.occurredAtUtc), text: bookingChangeHistoryText(change) });
  }
  const by = stored.cancelledBy ? CANCELLED_BY[stored.cancelledBy] : null;
  if (cancelledAt) timeline.push({ at: cancelledAt, text: by ? `取消（${CANCELLED_BY_LABEL[by]}）` : "取消" });
  const fee = stored.platformFee;
  return {
    id: stored.publicBookingId,
    experienceId: stored.productId,
    offerId: stored.offerId,
    // Every offer of an experience sold here carries the experience's own title.
    offer: stored.productTitle,
    guest: stored.guest?.name ?? SITE_BOOKING_ERASED_TEXT,
    language: stored.language === "JA" ? "ja" : "en",
    country: null,
    dietary: [],
    phone: null,
    attendance: null,
    date: stored.localDate,
    start: stored.localStartTime,
    end: japanMinute(stored.endUtc).slice(11),
    adults: stored.adultCount,
    children: stored.childCount,
    guests: stored.adultCount + stored.childCount,
    adultPriceYen: stored.adultUnitAmount,
    childPriceYen: stored.childUnitAmount,
    amountYen: stored.totalAmount,
    status,
    channel: stored.salesChannel === "EMBED" ? SITE_BOOKING_EMBED_CHANNEL : SITE_BOOKING_CHANNEL,
    note: stored.guest?.note ?? "",
    answers: stored.guest?.answers.map(answerOf) ?? [],
    meetingGuide: null,
    authorizedAt: null,
    paidAt,
    respondBy: null,
    cancelRequestedAt: null,
    cancelledAt,
    cancelReason: null,
    cancelMessage: null,
    refundedYen: stored.refundedAmount,
    timeline,
    site: ownerFinancial ? {
      ...(stored.salesKind ? { salesKind: stored.salesKind } : {}),
      timeZone: stored.timeZone,
      fee: fee ? { amountYen: fee.amount, percent: fee.basisPoints / 100, supportEnabled: fee.supportEnabled } : null,
      payoutYen: stored.providerAmount,
      cancellationPolicy: stored.cancellationPolicy,
      cancellation: {
        by,
        reason: stored.cancellationReason ? (REASON_LABELS[stored.cancellationReason] ?? null) : null,
        note: stored.cancellationNote,
        refundedYen: stored.refundedAmount,
        refundPendingYen: stored.refundPendingAmount,
        refundFailed: stored.refundFailed,
        requested: stored.cancellationRequested,
      },
      ...(stored.supportHistory?.length ? {
        supportHistory: stored.supportHistory.map((entry) => ({
          at: japanMinute(entry.occurredAtUtc),
          text: entry.type === "GUEST_CONTACT_SENT"
            ? "NIHOサポートから予約者へ連絡"
            : [SUPPORT_ACTION_LABELS[entry.action ?? ""] ?? "NIHOサポート対応", SUPPORT_OUTCOME_LABELS[entry.outcome ?? ""]].filter(Boolean).join(" · "),
        })),
      } : {}),
      ...(stored.mailUndeliverable ? { guestEmailUndeliverable: true as const } : {}),
    } : { ...(stored.salesKind ? { salesKind: stored.salesKind } : {}), timeZone: stored.timeZone, cancellationPolicy: stored.cancellationPolicy },
  };
}

/**
 * The experiences the bookings name, for the list's select and headings: each offer's length from its
 * bookings. The capacity stays unknown (the headings say "4名"): a booking records the occurrence's
 * capacity only as it was when it was made.
 */
export function siteBookingExperiences(bookings: readonly HostGuestBooking[]): BookingExperience[] {
  const experiences = new Map<string, { title: string; offers: Map<string, number> }>();
  for (const booking of bookings) {
    const experience = experiences.get(booking.productId) ?? { title: booking.productTitle, offers: new Map<string, number>() };
    experience.offers.set(booking.offerId, Math.round((Date.parse(booking.endUtc) - Date.parse(booking.startUtc)) / 60_000));
    experiences.set(booking.productId, experience);
  }
  return [...experiences].map(([id, { title, offers }]) => ({ id, title, offers: [...offers].map(([offerId, durationMinutes]) => ({ id: offerId, capacity: null, durationMinutes })) }));
}

/** 続きを見る: the next page joins the list; a booking already on it is kept as it is. */
export function mergeSiteBookings(current: readonly HostBooking[], next: readonly HostBooking[]): HostBooking[] {
  const known = new Set(current.map((booking) => booking.id));
  return [...current, ...next.filter((booking) => !known.has(booking.id))];
}

/** 続きを見る: the next page's experiences join the select, and their offers the ones already known. */
export function mergeSiteExperiences(current: readonly BookingExperience[], next: readonly BookingExperience[]): BookingExperience[] {
  const merged = new Map(current.map((experience) => [experience.id, experience]));
  for (const experience of next) {
    const known = merged.get(experience.id);
    merged.set(experience.id, known ? { ...known, offers: [...known.offers, ...experience.offers.filter((offer) => !known.offers.some((item) => item.id === offer.id))] } : experience);
  }
  return [...merged.values()];
}
