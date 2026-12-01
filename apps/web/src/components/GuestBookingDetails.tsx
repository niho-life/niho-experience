import type { GuestBookingConversation, GuestBookingView, GuestRefundView } from "@niho-experience/experience-store";
import Image from "next/image";
import { guestContactHref } from "@/lib/guest-contact";
import { formatClock } from "@/lib/schedule";
import type { ReactNode } from "react";
import { DATE_LONG, DAY_SHORT, REFUND_TIMING, bookingTermsOf, calendarDate, cancellationTermsWords, cancelledBy, money, party, percentWords, refundNowAmount, zoneName, zonedMoment } from "@/lib/booking-words";
import { REFUND_TIMING_JA, calendarDateJa, cancellationTermsWordsJa, cancelledByJa, moneyJa, partyJa, zoneNameJa, zonedMomentJa } from "@/lib/booking-words-ja";
import { BookingCancel } from "./BookingCancel";
import { BookingChange } from "./BookingChange";
import { BookingMessages } from "./BookingMessages";
import { BookingSignOut } from "./BookingSignOut";
import { FindBookingForm } from "./FindBookingForm";
import { ButtonLink, Notice, Pill } from "./ui";

type Locale = "en" | "ja";

const STATUS = {
  CONFIRMED: { label: "Confirmed", ja: "予約確定", tone: "neutral" },
  PAYMENT_REVIEW: { label: "Payment under review", ja: "お支払いを確認中", tone: "warn" },
  CANCELLED: { label: "Cancelled", ja: "キャンセル済み", tone: "muted" },
} as const;

/**
 * What a payment whose place is being checked says (#885). NIHO can refund the bookings it sells; an independent sale is the host's own, and
 * NIHO has no means in the app to refund it, so it promises no refund, only that nobody should pay again and that the result comes by email.
 */
export function reviewWords(ja: boolean, independent: boolean): string {
  if (independent) return ja ? "お支払いは受け取っています。お席をご用意できるか確認しています。もう一度お支払いにならないでください。結果はメールでお知らせします。" : "Your payment is received. We're checking whether there is still a place for you. Please don't pay again. We'll email you the result.";
  return ja
    ? "お支払いは受け取っています。席が確保できているかを確認しています。NIHO事務局からメールでご連絡します。席が取れなかった場合は、全額をお返しします。もう一度お支払いいただく必要はありません。"
    : "Your payment is received. We're checking whether there is still a place for you, and NIHO support will email you. If we can't give you a place, we'll refund the full amount. You don't need to pay again.";
}

/** "Sat 5 Dec, 6:00 PM – 8:00 PM Japan time · 3 guests": the booked day, the hours and the group on one line (#885). */
function whenLine(booking: GuestBookingView, locale: Locale): string {
  const clock = (instant: string) => new Intl.DateTimeFormat("en-GB", { timeZone: booking.timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(Date.parse(instant));
  const people = booking.adultCount + booking.childCount;
  if (locale === "ja") return `${calendarDateJa(booking.localDate)} ${booking.localStartTime}–${clock(booking.endUtc)}（${zoneNameJa(booking.timeZone)}） · ${people}名`;
  return `${calendarDate(booking.localDate, DAY_SHORT)}, ${formatClock(booking.localStartTime)} – ${formatClock(clock(booking.endUtc))} ${zoneName(booking.timeZone)} · ${people} guest${people === 1 ? "" : "s"}`;
}

/** Whether the booking's day is today where the experience is (the quick replies of the day do not depend on a meeting guide being on file, #885). */
function isBookingDay(now: Date, timeZone: string, localDate: string): boolean {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
    const part = (type: string) => parts.find((item) => item.type === type)?.value;
    return `${part("year")}-${part("month")}-${part("day")}` === localDate;
  } catch { return false; }
}

const moment = (instant: string, timeZone: string, locale: Locale = "en") => locale === "ja"
  ? `${zonedMomentJa(Date.parse(instant), timeZone)}（${zoneNameJa(timeZone)}）`
  : `${zonedMoment(Date.parse(instant), timeZone)} ${zoneName(timeZone)}`;

/** One refund in words: on its way, done (with when), or failed (support will write). */
function refundLine(refund: GuestRefundView, timeZone: string, locale: Locale = "en"): string {
  if (locale === "ja") {
    const amount = moneyJa(refund.amount, refund.currency);
    if (refund.status === "REFUNDED") return `${refund.refundedAtUtc ? `${moment(refund.refundedAtUtc, timeZone, "ja")}に` : ""}お支払いのカードへ${amount}を返金しました。${REFUND_TIMING_JA}`;
    if (refund.status === "FAILED") return `カードへの${amount}の返金ができませんでした。NIHO事務局からメールでご連絡します。`;
    return `お支払いのカードへ${amount}の返金を手続き中です。完了したらメールでお知らせします。${REFUND_TIMING_JA}`;
  }
  const sum = money(refund.amount, refund.currency);
  if (refund.status === "REFUNDED") return `${sum} was refunded to the card you paid with${refund.refundedAtUtc ? ` on ${moment(refund.refundedAtUtc, timeZone)}` : ""}. ${REFUND_TIMING}`;
  if (refund.status === "FAILED") return `We couldn't refund ${sum} to your card. NIHO support will email you about it.`;
  return `A refund of ${sum} is on its way to the card you paid with. We'll email you when it's done. ${REFUND_TIMING}`;
}

/**
 * 取消 (#285 slice 7): what the guest can do now, decided by the snapshot's terms and the database's clock. Before the
 * deadline, "Cancel and get a full refund"; after it (or with no free cancellation), "Ask to cancel", which NIHO support
 * answers by email while the booking stays confirmed. A cancelled booking shows its refunds as they are, never a
 * refund that has not been made.
 */
function CancelSection({ booking, locale, requestsToHost, terms, termsPlain }: { booking: GuestBookingView; locale: Locale; requestsToHost: boolean; /** The terms in words, the confirmation email's, closing on the button below (null where none apply). */ terms: string | null; /** The same terms where no button follows: nothing is pointed at (null where none apply). */ termsPlain: string | null }) {
  const ja = locale === "ja";
  const p = "mt-3 text-muted text-meta";
  // A confirmed booking always shows the terms it was made on, whatever the state of the cancel (#885): where no button follows, they point at none.
  const plainTerms = termsPlain ? <p className={p}>{termsPlain}</p> : null;
  let body: ReactNode;
  if (booking.status === "CANCELLED") {
    body = booking.refunds.length
      ? booking.refunds.map((refund, index) => <p key={index} className={p}>{refundLine(refund, booking.timeZone, locale)}</p>)
      : <p className={p}>{booking.totalAmount === 0 ? (ja ? "お支払いはありませんでしたので、返金はありません。" : "No payment was required, so no refund was needed.") : (ja ? "このご予約の返金はありません。" : "No refund was made for this booking.")}</p>;
  } else if (booking.status === "PAYMENT_REVIEW") {
    body = <p className={p}>{ja ? `席の確認が終わるまで、ここからはキャンセルできません。${booking.bookingContact === "INDEPENDENT" ? "結果はメールでお知らせします。" : "NIHO事務局からのメールをお待ちください。"}` : `While we check, this booking can't be cancelled here. ${booking.bookingContact === "INDEPENDENT" ? "We'll email you the result." : "NIHO support will email you."}`}</p>;
  } else if (booking.experienceEnded) {
    body = <>
      {plainTerms}
      <p className={p}>{ja ? "この体験は終了しました。ご不明な点は、確認メールに返信してください。NIHO事務局が日本語でご案内します。" : "This experience has ended. For questions about it, reply to your confirmation email and NIHO support will help."}</p>
    </>;
  } else if (booking.totalAmount === 0) {
    body = <>
      <p className={p}>{ja ? "お支払いは不要です。無料のご予約は、体験が終わるまでいつでもキャンセルできます。" : "No payment was required. You can cancel this free booking any time before the experience ends."}</p>
      <BookingCancel publicBookingId={booking.publicBookingId} choice="REQUEST" shownDeadlineUtc={booking.freeCancellationUntilUtc} refundWords={null} freeBooking locale={locale} />
    </>;
  } else if (booking.freeCancellationOpen && booking.freeCancellationUntilUtc) {
    // What the terms give now (#885): the words above the table say it once, the same as the confirmation email; here only what
    // this button returns. A rate under 100% (the owner's own terms) is cancelled with POLICY_CANCEL, which the store applies.
    const basis = booking.cancellationRefundBasisPoints;
    const full = basis === 10_000;
    const refund = refundNowAmount(booking.totalAmount, basis);
    const amount = (value: number) => ja ? moneyJa(value, booking.currency) : money(value, booking.currency);
    const percent = percentWords(basis);
    const timing = ja ? REFUND_TIMING_JA : REFUND_TIMING;
    const returns = full
      ? (ja ? `お支払いのカードへ${amount(booking.totalAmount)}を全額返金します。` : `We'll refund ${amount(booking.totalAmount)} in full to the card you paid with.`)
      : refund > 0
        ? (ja ? `お支払いのカードへ${amount(refund)}（${percent}）を返金します。残りの${amount(booking.totalAmount - refund)}は返金されません。` : `We'll refund ${amount(refund)} (${percent}) to the card you paid with. The other ${amount(booking.totalAmount - refund)} isn't refunded.`)
        : (ja ? "このキャンセルでは、返金はありません。" : "This cancellation isn't refunded.");
    body = (
      <>
        {terms ? <p className={p}>{terms}</p> : null}
        <p className={p}>{returns}</p>
        <BookingCancel
          publicBookingId={booking.publicBookingId}
          choice={full ? "FULL_REFUND" : "POLICY_CANCEL"}
          shownDeadlineUtc={booking.freeCancellationUntilUtc}
          refundWords={refund > 0 || full ? `${returns} ${timing}` : returns}
          refundBasisPoints={basis}
          locale={locale}
        />
      </>
    );
  } else if (booking.cancellationRequest?.status === "OPEN") {
    body = <>
      {plainTerms}
      <p className={p}>{ja ? `${moment(booking.cancellationRequest.requestedAtUtc, booking.timeZone, "ja")}にキャンセルをご依頼いただきました。NIHO事務局がメールでご返信します。それまでご予約は有効です。` : `You asked to cancel on ${moment(booking.cancellationRequest.requestedAtUtc, booking.timeZone)}. NIHO support will reply by email. Your booking stays confirmed until then.`}</p>
    </>;
  } else if (booking.cancellationRequest?.status === "DECLINED") {
    body = (
      <>
        {plainTerms}
        <p className={p}>{ja ? "キャンセルのご依頼に、NIHO事務局が返信しました。ご予約は引き続き有効です。" : "NIHO support replied to your request to cancel. Your booking stays confirmed."}</p>
        {booking.cancellationRequest.declineMessage ? (
          <blockquote className="mt-3 border-l-4 border-line pl-4 whitespace-pre-line [overflow-wrap:anywhere] text-meta">{booking.cancellationRequest.declineMessage}</blockquote>
        ) : null}
        <p className={p}>{ja ? "ご返信は、NIHO事務局からのメールへの返信でお願いします。" : "To reply, answer the email from NIHO support."}</p>
      </>
    );
  } else if (requestsToHost) {
    body = <>
      {plainTerms}
      <p className={p}>{ja
        ? "キャンセルについては、上のメッセージからホストにご相談ください。ホストからご案内するまで、ご予約は有効です。"
        : "If you need to cancel, message your host above. Your booking stays confirmed until your host gets back to you."}</p>
    </>;
  } else {
    // The terms already say that the deadline has passed (or that nothing is refundable) and that the guest may still ask.
    const none = booking.freeCancellationUntilUtc === null;
    body = (
      <>
        <p className={p}>
          {terms ? `${terms} ` : ""}
          {ja
            ? `${none ? "それでも、キャンセルを依頼できます。" : ""}NIHO事務局が内容を確認し、メールでご返信します。それまでご予約は有効です。`
            : `${none ? "You can still ask to cancel: " : ""}NIHO support will look at your request and reply by email. Your booking stays confirmed until then.`}
        </p>
        <BookingCancel publicBookingId={booking.publicBookingId} choice="REQUEST" shownDeadlineUtc={booking.freeCancellationUntilUtc} refundWords={null} locale={locale} />
      </>
    );
  }
  return (
    <section aria-labelledby="booking-changes" className="mt-8">
      <h2 id="booking-changes" className="font-sans text-muted uppercase text-section">
        {booking.status === "CANCELLED" ? (ja ? "返金" : "Refund") : (ja ? "キャンセル" : "Cancel")}
      </h2>
      {body}
    </section>
  );
}

/**
 * The guest's booking (#285 slice 6, docs/guest-booking.md): what was booked, for when and whom, what was paid and the
 * cancellation policy fixed at booking, cancelling it (slice 7), and the messages with the host (slice 6b): the guest's
 * words and the host's English, and a box to write while the booking takes messages. `conversation` is null when the
 * messages could not be read (the rest of the page still shows).
 */
export function GuestBookingDetails({ booking, now, conversation = null, translationNotice = false, changeable = false, independentRequestsToHost = false }: {
  booking: GuestBookingView;
  now: Date;
  conversation?: GuestBookingConversation | null;
  translationNotice?: boolean;
  /** 予約の日時変更 (#720): the server found that this booking may be moved now (its flag on); the dates are read when asked. */
  changeable?: boolean; independentRequestsToHost?: boolean;
}) {
  // The page speaks the language the booking was made in (#59); nothing else changes between the two.
  const locale: Locale = booking.guestLanguage === "JA" ? "ja" : "en";
  const ja = locale === "ja";
  const officeContact = booking.bookingContact === "NIHO_SUPPORT";
  const independentSale = booking.bookingContact === "INDEPENDENT";
  const explicitSeller = booking.sellerDisplayName;
  const explicitProvider = booking.providerDisplayName;
  const messageContactName = officeContact ? (ja ? "NIHO事務局" : "NIHO support") : explicitProvider ?? booking.hostDisplayName;
  const status = STATUS[booking.status];
  // Nothing is said of cancelling a booking that is cancelled, or whose place is still being checked (it cannot be cancelled here until then).
  // The database's own clock decides whether the free window is open (`freeCancellationOpen`); the words follow it, so they never say "until" for a deadline it has closed.
  const until = booking.freeCancellationUntilUtc === null ? Number.NaN : Date.parse(booking.freeCancellationUntilUtc);
  const termsNow = booking.status === "CONFIRMED" && !booking.freeCancellationOpen && Number.isFinite(until) && until > now.getTime() ? new Date(until) : now;
  const termsOf = (where: "page" | "plain") => booking.status === "CANCELLED" || booking.status === "PAYMENT_REVIEW" ? null : booking.totalAmount === 0
    ? (ja ? "無料のご予約は、体験が終わるまでいつでもキャンセルできます。" : "This free booking can be cancelled any time before the experience ends.")
    : ja ? cancellationTermsWordsJa(bookingTermsOf(booking), termsNow, where) : cancellationTermsWords(bookingTermsOf(booking), termsNow, where);
  const identityRows: [string, string][] = explicitSeller ? (ja ? [
    ["販売者", explicitSeller],
    ...(explicitProvider ? [["体験のホスト", explicitProvider] as [string, string]] : []),
    ["予約の連絡先", officeContact ? "NIHO事務局" : explicitProvider ?? explicitSeller],
  ] : [
    ["Seller", explicitSeller],
    ...(explicitProvider ? [["Experience host", explicitProvider] as [string, string]] : []),
    ["Booking contact", officeContact ? "NIHO support" : explicitProvider ?? explicitSeller],
  ]) : [[ja ? "ホスト" : "Host", booking.hostDisplayName]];
  const rows: [string, string][] = ja ? [
    ["日付", calendarDateJa(booking.localDate)],
    ["時間", `${booking.localStartTime}（${zoneNameJa(booking.timeZone)}）`],
    ["人数", partyJa(booking.adultCount, booking.childCount)],
    [booking.totalAmount === 0 ? "合計" : "お支払い額", booking.totalAmount === 0 ? "無料" : moneyJa(booking.totalAmount, booking.currency)],
    ...identityRows,
    ["お申込み者", booking.guestName],
    ["お申込み日時", moment(booking.bookedAtUtc, booking.timeZone, "ja")],
    ["予約番号", booking.publicBookingId],
  ] : [
    ["Date", calendarDate(booking.localDate, DATE_LONG)],
    ["Time", `${formatClock(booking.localStartTime)} ${zoneName(booking.timeZone)}`],
    ["Guests", party(booking.adultCount, booking.childCount)],
    [booking.totalAmount === 0 ? "Total" : "Total paid", booking.totalAmount === 0 ? "Free" : money(booking.totalAmount, booking.currency)],
    ...identityRows,
    ["Booked by", booking.guestName],
    ["Booked on", `${zonedMoment(Date.parse(booking.bookedAtUtc), booking.timeZone)} ${zoneName(booking.timeZone)}`],
    ["Booking reference", booking.publicBookingId],
  ];
  return (
    <div className="container-page max-w-2xl py-12" lang={ja ? "ja" : undefined}>
      <p className="hand">{ja ? "ご予約" : "your booking"}</p>
      <h1 className="mt-1 [overflow-wrap:anywhere] text-title">{booking.experienceTitle}</h1>
      <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <Pill tone={status.tone}>{ja ? status.ja : status.label}</Pill>
        <span className="text-muted text-meta">{whenLine(booking, locale)}</span>
      </p>
      {booking.status === "PAYMENT_REVIEW" ? (
        <div className="mt-5">
          <Notice tone="warn" title={ja ? "ご予約はまだ確定していません" : "Your place isn't confirmed yet"}>
            {reviewWords(ja, booking.bookingContact === "INDEPENDENT")}
          </Notice>
        </div>
      ) : null}
      {booking.status === "CANCELLED" ? (
        <div className="mt-5">
          <Notice tone="neutral" title={ja ? "このご予約はキャンセルされました" : "This booking was cancelled"}>
            {ja ? cancelledByJa(booking) : cancelledBy(booking)}
            {booking.cancelledAtUtc ? (ja ? `${moment(booking.cancelledAtUtc, booking.timeZone, "ja")}にキャンセルされました。` : ` Cancelled on ${moment(booking.cancelledAtUtc, booking.timeZone)}.`) : null}
          </Notice>
          {booking.cancelledBy === "HOST" ? (
            // The host called it off: the way to another date only while the experience is listed and still takes bookings; otherwise
            // its page has no dates to offer, so the way is to the list of experiences (#885).
            <div className="mt-4">
              {booking.experienceListed !== false && booking.experienceAcceptsBookings !== false
                ? <ButtonLink href={`${ja ? "/ja" : ""}/experiences/${encodeURIComponent(booking.experienceSlug)}`}>{ja ? "ほかの日を見る" : "See other dates"}</ButtonLink>
                : <ButtonLink href={ja ? "/ja/experiences" : "/experiences"}>{ja ? "ほかの体験を見る" : "Browse other experiences"}</ButtonLink>}
            </div>
          ) : null}
        </div>
      ) : null}

      {booking.status === "CONFIRMED" && booking.meetingGuide ? (
        <section aria-labelledby="booking-meeting-guide" className="mt-10 border-t border-line pt-6">
          <h2 id="booking-meeting-guide" className="font-sans text-muted uppercase text-section">{ja ? "集合場所のご案内" : "Meeting details"}</h2>
          <p className="mt-3 text-muted text-meta">{ja ? "開始の24時間前に、メールでもお送りします（直前のご予約は、すぐお送りします）。" : "We also email these 24 hours before the start (right away for a booking made closer than that)."}</p>
          <h3 className="mt-3 text-heading">{booking.meetingGuide.collectionOverview}</h3>
          {booking.meetingGuide.inHostLanguage ? <p className="mt-1 text-meta text-muted" data-guide-language-note>{ja ? "ホストが書いた言語のまま表示しています。" : "These details are shown in the language your host wrote them in."}</p> : null}
          {booking.meetingGuide.photoUrl ? <Image src={booking.meetingGuide.photoUrl} width={1200} height={800} unoptimized alt={ja ? "集合場所の外観" : "The outside of the meeting place"} className="mt-4 max-h-80 w-full rounded-xl object-cover" referrerPolicy="no-referrer" /> : null}
          <p className="mt-4 whitespace-pre-line [overflow-wrap:anywhere] text-meta">{booking.meetingGuide.address}</p>
          {booking.meetingGuide.addressJa ? <p className="mt-2 whitespace-pre-line [overflow-wrap:anywhere] text-meta" lang="ja"><span className="text-muted">{ja ? "住所（日本語）：" : "Address in Japanese (for taxis and maps): "}</span>{booking.meetingGuide.addressJa}</p> : null}
          {booking.meetingGuide.mapUrl ? <p className="mt-3"><a href={booking.meetingGuide.mapUrl} target="_blank" rel="noreferrer" className="text-moss underline text-action">{ja ? "地図を開く" : "Open map"}</a></p> : null}
          {booking.meetingGuide.accessInstructions ? <p className="mt-4 whitespace-pre-line [overflow-wrap:anywhere] text-meta">{booking.meetingGuide.accessInstructions}</p> : null}
          {booking.meetingGuide.entranceInstructions ? <p className="mt-3 whitespace-pre-line [overflow-wrap:anywhere] text-meta">{booking.meetingGuide.entranceInstructions}</p> : null}
          {booking.meetingGuide.itemsToBring.length ? (
            <div className="mt-5">
              <h3 className="text-heading">{ja ? "持ち物" : "What to bring"}</h3>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-meta">{booking.meetingGuide.itemsToBring.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ul>
            </div>
          ) : null}
          {booking.meetingGuide.weatherPlan ? <p className="mt-5 whitespace-pre-line [overflow-wrap:anywhere] text-meta"><span className="text-body">{ja ? "雨天時の対応：" : "Weather plan: "}</span>{booking.meetingGuide.weatherPlan}</p> : null}
        </section>
      ) : null}

      {booking.status === "CONFIRMED" && !booking.meetingGuide && !booking.experienceEnded ? (
        <section aria-labelledby="booking-meeting-guide" className="mt-10 border-t border-line pt-6">
          <h2 id="booking-meeting-guide" className="font-sans text-muted uppercase text-section">{ja ? "集合場所のご案内" : "Meeting details"}</h2>
          <p className="mt-3 text-muted text-meta">
            {ja ? `集合場所のご案内は、${officeContact ? "NIHO事務局" : "ホスト"}から前日までに届きます。届かないときは、下のメッセージから${messageContactName}にお問い合わせください。` : `${officeContact ? "NIHO support" : "Your host"} will send the meeting details by the day before. If they haven't arrived, ask ${messageContactName} in the messages below.`}
          </p>
        </section>
      ) : null}

      {booking.status === "CONFIRMED" && !booking.experienceEnded && (conversation?.open || !independentSale) ? (
        // 会えないとき (#885, guest-airy-v1 8): the real ways to reach someone, above the details, from the day the booking is made. Only what exists: the booking's messages, and NIHO's email
        // (not for an independent sale: its window is the seller's, and NIHO is not a second one).
        <section aria-labelledby="booking-cant-find" className="mt-10 border-t border-line pt-6">
          <h2 id="booking-cant-find" className="font-sans text-muted uppercase text-section">{ja ? "会えないときは" : "Can't find us?"}</h2>
          <ul className="mt-2">
            {conversation?.open ? (
              <li className="flex items-center justify-between gap-4 border-b border-line py-4">
                <div className="min-w-0">
                  <p className="text-label">{ja ? `${messageContactName}にメッセージ` : `Message ${messageContactName}`}</p>
                  <p className="text-muted text-meta">{ja ? "このページの会話が開きます" : "Opens your conversation on this page"}</p>
                </div>
                <a href="#booking-messages" className="text-moss underline text-action">{ja ? "書く" : "Write"}</a>
              </li>
            ) : null}
            {independentSale ? null : (
              <li className="flex items-center justify-between gap-4 py-4">
                <div className="min-w-0">
                  <p className="text-label">{ja ? "NIHOにメール" : "Email NIHO"}</p>
                  <p className="text-muted text-meta">{officeContact ? (ja ? "メッセージのほかに、メールでも連絡できます" : "You can also write by email") : (ja ? `${messageContactName}から返事がないとき` : `If ${messageContactName} doesn't answer`)}</p>
                </div>
                <a href={guestContactHref({ bookingId: booking.publicBookingId })} className="text-moss underline text-action">{ja ? "メール" : "Email"}</a>
              </li>
            )}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="booking-messages" className="mt-10 border-t border-line pt-6">
        <h2 id="booking-messages" className="font-sans text-muted uppercase text-section">
          {officeContact ? (ja ? "NIHO事務局とのメッセージ" : "Messages with NIHO support") : (ja ? "ホストとのメッセージ" : "Messages with your host")}
        </h2>
        {officeContact ? (
          <p className="mt-3 text-muted text-meta">
            {ja ? "このご予約の連絡はNIHO事務局が承ります。日付変更のご希望も、このメッセージでご相談ください。" : "NIHO support handles this booking. To request a different date, write to us in this thread."}
          </p>
        ) : null}
        <BookingMessages
          publicBookingId={booking.publicBookingId}
          hostDisplayName={messageContactName}
          timeZone={booking.timeZone}
          conversation={conversation}
          translationNotice={translationNotice && !ja && !officeContact}
          locale={locale}
          quickReplies={booking.status === "CONFIRMED" && (booking.meetingGuide?.isDayOf || isBookingDay(now, booking.timeZone, booking.localDate)) ? (ja ? [
            { label: "遅れそうです", message: "遅れそうです。到着予定時刻は次のとおりです：" },
            { label: "集合場所が分かりません", message: "集合場所が分かりません。教えていただけますか？" },
            { label: "その他", message: "こんにちは。本日の集合について質問があります。" },
          ] : [
            { label: "I'm running late", message: "I'm running late. My estimated arrival time is: " },
            { label: "I can't find the meeting point", message: "I can't find the meeting point. Could you help me?" },
            { label: "Something else", message: "Hi, I have a question about today's meeting." },
          ]) : []}
        />
      </section>
      {changeable && !officeContact && booking.status === "CONFIRMED" && !booking.experienceEnded ? (
        <section aria-labelledby="booking-date-change" className="mt-8">
          <h2 id="booking-date-change" className="font-sans text-muted uppercase text-section">{ja ? "日付の変更" : "Change date"}</h2>
          <p className="mt-3 text-muted text-meta">{ja ? "同じ体験の別の日付に、同じ人数・同じ料金で変更できます。" : "You can move this booking to another date of the same experience, for the same group and price."}</p>
          <BookingChange publicBookingId={booking.publicBookingId} timeZone={booking.timeZone} locale={locale} />
        </section>
      ) : null}
      <CancelSection booking={booking} locale={locale} requestsToHost={independentRequestsToHost && booking.bookingContact === "INDEPENDENT"} terms={termsOf("page")} termsPlain={booking.totalAmount === 0 ? null : termsOf("plain")} />

      <section aria-labelledby="booking-receipt" className="mt-10 border-t border-line pt-6">
        <h2 id="booking-receipt" className="font-sans text-muted uppercase text-section">{ja ? "お申込みの内容" : "Receipt and details"}</h2>
        <dl className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2.5">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted">{label}</dt>
              <dd className="[overflow-wrap:anywhere] text-body">{value}</dd>
            </div>
          ))}
        </dl>

        <div className="mt-5 flex flex-wrap gap-3">
          {booking.experienceListed === false ? (
            // The experience is no longer listed, so its page is gone: no link to it, and where the booking is (#885).
            <p className="text-muted text-meta">{ja ? "この体験は、新しいご予約を受け付けていません。ご予約の内容は、このページでご確認いただけます。" : "This experience isn't taking new bookings. You can see everything about your booking on this page."}</p>
          ) : (
            <ButtonLink href={`${ja ? "/ja" : ""}/experiences/${encodeURIComponent(booking.experienceSlug)}`} variant="secondary">{ja ? "体験のページを見る" : "See the experience"}</ButtonLink>
          )}
        </div>
      </section>

      <section aria-labelledby="booking-device" className="mt-10 border-t border-line pt-6">
        <h2 id="booking-device" className="font-sans text-muted uppercase text-section">{ja ? "この端末について" : "This device"}</h2>
        <p className="mt-3 mb-4 text-muted text-meta">
          {ja
            ? "このご予約は、体験の30日後まで、または30日間アクセスがないまで、このブラウザーで開いたままになります。共有の端末では、使い終わったらログアウトしてください。新しいリンクはいつでも請求できます。"
            : <>This booking stays open in this browser until 30 days after the experience, or until 30 days pass without a visit. On a shared device, sign out when you&apos;re done; you can ask for a new link any time.</>}
        </p>
        <BookingSignOut publicBookingId={booking.publicBookingId} locale={locale} />
      </section>
    </div>
  );
}

/**
 * What `/bookings/{id}` shows without a session for that booking, and for an ID that is not one: the same page, so it
 * says nothing about whether the booking exists.
 */
export function BookingNotOpen({ locale = "en" }: { locale?: Locale }) {
  const ja = locale === "ja";
  return (
    <div className="container-page max-w-2xl py-12" lang={ja ? "ja" : undefined}>
      <p className="hand">{ja ? "ご予約" : "your booking"}</p>
      <h1 className="mt-1 text-title">{ja ? "ご予約は、メールのリンクから開いてください" : "Open this booking from your email"}</h1>
      <p className="mt-3 text-muted">
        {ja
          ? "確認メールの「ご予約を確認する」のリンクをお使いください。リンクは1回だけ使えます。使用済みや期限切れの場合は、新しいリンクをメールでお送りします。"
          : <>Use the &ldquo;View your booking&rdquo; link in your confirmation email. Each link works once; if yours has been used or is too old, we can email you a new one.</>}
      </p>
      <h2 className="mt-8 font-sans text-muted uppercase text-section">{ja ? "新しいリンクを送る" : "Send me a new link"}</h2>
      <FindBookingForm submitLabel={ja ? "新しいリンクを送る" : "Send me a new link"} locale={locale} />
    </div>
  );
}

/** The booking could not be read (the database did not answer): says nothing about the booking either. */
export function BookingUnavailable({ locale = "en" }: { locale?: Locale }) {
  const ja = locale === "ja";
  return (
    <div className="container-page max-w-2xl py-12" lang={ja ? "ja" : undefined}>
      <p className="hand">{ja ? "うまくいきませんでした" : "something went wrong"}</p>
      <h1 className="mt-1 text-title">{ja ? "ご予約を開けませんでした" : <>We couldn&apos;t open your booking</>}</h1>
      <p className="mt-3 text-muted">{ja ? "しばらくしてから、もう一度お試しください。このページを再読み込みするだけで構いません。" : "Please try again in a moment. Reloading this page is enough."}</p>
    </div>
  );
}
