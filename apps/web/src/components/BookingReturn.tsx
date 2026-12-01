import { HandIcon, type HandIconName } from "./HandIcon";
import { ButtonLink, buttonClass } from "./ui";
import { bookingReturnBackLabel, bookingReturnCopy, type BookingReturnBackTo, type BookingReturnType } from "@/lib/booking-return-copy";

export { readReturnType, type BookingReturnType } from "@/lib/booking-return-copy";

type Step = { icon: HandIconName; title: string; text: string };

/**
 * What happens after payment, for both senders: NIHO (its own bookings) and this site (experiences it sells, #285 slice 5;
 * its email links to the guest's booking page since slice 6, as NIHO's links to its own).
 * The confirmation, the booking status and the emails belong to whichever confirmed the payment, so the words promise only
 * what both do and name neither. This page never says a booking is complete or paid (a return URL proves nothing). It only
 * says what to expect next, and its wording may follow the kind of booking (a fixed word on the URL, never free text, so
 * nobody can put their own wording on this page).
 */
export function BookingReturn({ type, showReview, freeBooking = false, locale = "en", backTo }: { type: BookingReturnType | null; showReview: boolean; freeBooking?: boolean; locale?: "en" | "ja"; backTo?: BookingReturnBackTo }) {
  if (locale === "ja") return <BookingReturnJa type={type} showReview={showReview} freeBooking={freeBooking} backTo={backTo} />;
  const approval = type === "approval";
  const managedRequest = type === "managed-request";
  const { eyebrow, heading, lead } = bookingReturnCopy(type, freeBooking, "en");
  const steps: Step[] = [
    { icon: "mail", title: managedRequest ? "Wait for NIHO to reply" : approval ? "An email about your request" : "Your confirmation email", text: managedRequest ? "If approved, use the payment link before it expires. Your booking is confirmed after payment." : approval ? "It tells you the request is with the host. Another follows when they answer." : freeBooking ? "The experience, date and time, your group and a link to your booking. No payment is due." : "The experience, the date and time, your group, what you paid and a link to your booking." },
    // A free booking makes no meeting-details snapshot and no day-before email: only the host's own message, so nothing is promised of either (#885).
    { icon: "pin", title: "Meeting details", text: freeBooking ? "Your host will send you the meeting details before the day." : "Once your booking is confirmed, the meeting details are on your booking page. We also email them 24 hours before the start (right away for a booking made closer than that)." },
    { icon: "cal", title: "Meet your host", text: "On the day, meet your host where the meeting details say." },
    ...(showReview ? [{ icon: "chat" as const, title: "Share how it went", text: "After the experience, we ask how it was." }] : []),
  ];

  return (
    <div className="container-page max-w-2xl py-12">
      <p className="hand">{eyebrow}</p>
      <h1 className="mt-1 text-title">{heading}</h1>
      <p className="mt-3 text-muted">{lead}</p>
      <h2 className="mt-9 font-sans text-muted uppercase text-section">What happens next</h2>
      <ol className="mt-4">
        {steps.map((step, index) => (
          <li key={step.title} className="relative flex gap-4 pb-6 last:pb-0">
            {index < steps.length - 1 ? <span aria-hidden className="absolute top-11 bottom-0 left-[19px] border-l-2 border-dashed border-line-strong" /> : null}
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-leaf-pale">
              <HandIcon name={step.icon} className="size-6 text-moss" />
            </span>
            <div className="min-w-0 pt-1">
              <b className="block text-label">{step.title}</b>
              <span className="block text-muted text-meta">{step.text}</span>
            </div>
          </li>
        ))}
      </ol>
      <p className="mt-8 text-muted text-meta">This page can&apos;t show your booking status. The email you get from us does.</p>
      <div className="mt-6 flex flex-wrap gap-3">
        <ButtonLink href="/bookings">Didn&apos;t get the email?</ButtonLink>
        <ButtonLink href="/experiences" variant="secondary">Browse experiences</ButtonLink>
        {backTo ? <BackToHostSite backTo={backTo} locale="en" /> : null}
      </div>
    </div>
  );
}

/**
 * 日本語の戻りページ（#59）。英語版と同じ事実だけを言う：このページは予約の状況を示さず、次に何が起きるかだけを言う。
 * 種別は URL の固定語（自由記入ではない）で決まり、誰も自分の文言を差し込めない。
 */
function BookingReturnJa({ type, showReview, freeBooking, backTo }: { type: BookingReturnType | null; showReview: boolean; freeBooking: boolean; backTo?: BookingReturnBackTo }) {
  const approval = type === "approval";
  const managedRequest = type === "managed-request";
  const { eyebrow, heading, lead } = bookingReturnCopy(type, freeBooking, "ja");
  const steps: Step[] = [
    { icon: "mail", title: managedRequest ? "事務局からのお返事をお待ちください" : approval ? "お申込みについてのメール" : "確認メール", text: managedRequest ? "承認された場合は、期限内にお支払いリンクからお支払いください。お支払い後にご予約が確定します。" : approval ? "お申込みがホストに届いたことをお知らせします。ホストが答えたら、あらためてお送りします。" : freeBooking ? "体験、日時、人数と、ご予約のページへのリンクをお知らせします。お支払いは不要です。" : "体験、日時、人数、お支払い額と、ご予約のページへのリンクをお知らせします。" },
    { icon: "pin", title: "集合場所のご案内", text: freeBooking ? "集合場所のご案内は、ホストから開催前にお届けします。" : "ご予約が確定すると、集合場所のご案内が予約ページに出ます。開始の24時間前にメールでもお送りします（直前のご予約は、すぐお送りします）。" },
    { icon: "cal", title: "ホストに会う", text: "当日は、ご案内した集合場所でホストにお会いください。" },
    ...(showReview ? [{ icon: "chat" as const, title: "感想を聞かせてください", text: "体験のあとで、いかがでしたかとおたずねします。" }] : []),
  ];
  return (
    <div className="container-page max-w-2xl py-12" lang="ja">
      <p className="hand">{eyebrow}</p>
      <h1 className="mt-1 text-title">{heading}</h1>
      <p className="mt-3 text-muted">{lead}</p>
      <h2 className="mt-9 font-sans text-muted text-section">このあとの流れ</h2>
      <ol className="mt-4">
        {steps.map((step, index) => (
          <li key={step.title} className="relative flex gap-4 pb-6 last:pb-0">
            {index < steps.length - 1 ? <span aria-hidden className="absolute top-11 bottom-0 left-[19px] border-l-2 border-dashed border-line-strong" /> : null}
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-leaf-pale">
              <HandIcon name={step.icon} className="size-6 text-moss" />
            </span>
            <div className="min-w-0 pt-1">
              <b className="block text-label">{step.title}</b>
              <span className="block text-muted text-meta">{step.text}</span>
            </div>
          </li>
        ))}
      </ol>
      <p className="mt-8 text-muted text-meta">このページには、ご予約の状況は表示されません。状況は、お送りするメールでご確認ください。</p>
      <div className="mt-6 flex flex-wrap gap-3">
        <ButtonLink href="/bookings?lang=ja">メールが届かないとき</ButtonLink>
        <ButtonLink href="/ja/experiences" variant="secondary">体験を探す</ButtonLink>
        {backTo ? <BackToHostSite backTo={backTo} locale="ja" /> : null}
      </div>
    </div>
  );
}

/**
 * The host's own site, for a traveler who booked from the widget there (#638). The address is the origin kept with the
 * booking (the page reads it by the Checkout Session), never anything from the URL or the framing page.
 */
function BackToHostSite({ backTo, locale }: { backTo: BookingReturnBackTo; locale: "en" | "ja" }) {
  return <a href={backTo.href} rel="noopener noreferrer" className={buttonClass("secondary")}>{bookingReturnBackLabel(backTo.host, locale)}</a>;
}
