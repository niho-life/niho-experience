import { approvalPaymentWindowHours } from "@niho-experience/experience-domain";
import { HandIcon, type HandIconName } from "./HandIcon";
import { ButtonLink, buttonClass } from "./ui";
import { bookingReturnBackLabel, bookingReturnCopy, type BookingReturnBackTo, type BookingReturnType } from "@/lib/booking-return-copy";
import { guestContactHref } from "@/lib/guest-contact";
import { bookingLookupHref } from "@/lib/site-nav";

export { readReturnType, type BookingReturnType } from "@/lib/booking-return-copy";

type Item = { icon: HandIconName; title: string; text: string; link?: { label: string; href: string } };

/**
 * What happens after payment, for both senders: NIHO (its own bookings) and this site (experiences it sells, #285 slice 5;
 * its email links to the guest's booking page since slice 6, as NIHO's links to its own).
 * The confirmation, the booking status and the emails belong to whichever confirmed the payment, so the words promise only
 * what both do and name neither. This page never says a booking is complete or paid (a return URL proves nothing). It only
 * says what to expect next, and its wording may follow the kind of booking (a fixed word on the URL, never free text, so
 * nobody can put their own wording on this page).
 *
 * One component for both languages, the same order in each (#658, guest-airy-v1 7): the words, then what to do next in three lines
 * (the email, where to meet, a question), one main button, and a way out for a wrong address. Nothing says "confirmed" or "paid".
 */
export function BookingReturn({ type, showReview, freeBooking = false, locale = "en", backTo }: { type: BookingReturnType | null; showReview: boolean; freeBooking?: boolean; locale?: "en" | "ja"; backTo?: BookingReturnBackTo }) {
  const ja = locale === "ja";
  const approval = type === "approval";
  const managedRequest = type === "managed-request";
  const { eyebrow, heading, lead } = bookingReturnCopy(type, freeBooking, locale);
  const lookup = bookingLookupHref(locale);
  // A request still waiting for an answer has no booking page yet: no link to ask for one.
  const asked = approval || managedRequest;
  const items: Item[] = ja ? [
    { icon: "mail", title: managedRequest ? "NIHO事務局からのメールをお待ちください" : approval ? "お申込みについてのメール" : "確認メールをご確認ください", text: managedRequest ? `承認された場合は、承認から${approvalPaymentWindowHours()}時間以内にお支払いリンクからお支払いください。お支払い後にご予約が確定します。` : approval ? "お申込みがホストに届いたことをお知らせします。ホストが答えたら、あらためてお送りします。" : freeBooking ? "体験、日時、人数と、ご予約のページへのリンクをお知らせします。お支払いは不要です。" : "体験、日時、人数、お支払い額と、ご予約のページへのリンクをお知らせします。", ...(asked ? {} : { link: { label: "数分たっても届かないときは、リンクをもう一度送る", href: lookup } }) },
    // A free booking makes no meeting-details snapshot and no day-before email: only the host's own message, so nothing is promised of either (#885).
    { icon: "pin", title: "集合場所のご案内", text: freeBooking ? "集合場所のご案内は、ホストから開催前にお届けします。" : "ご予約が確定すると、集合場所のご案内が予約ページに出ます。開始の24時間前にメールでもお送りします（直前のご予約は、すぐお送りします）。" },
    { icon: "chat", title: "ご質問は", text: "ご予約の確定後、予約ページからホストにメッセージを送れます。" },
    ...(showReview ? [{ icon: "chat" as const, title: "感想を聞かせてください", text: "体験のあとで、いかがでしたかとおたずねします。" }] : []),
  ] : [
    { icon: "mail", title: managedRequest ? "Wait for an email from NIHO support" : approval ? "Watch for an email about your request" : "Check your email", text: managedRequest ? `If approved, pay with the payment link within ${approvalPaymentWindowHours()} hours of the approval. Your booking is confirmed after payment.` : approval ? "It tells you the request is with the host. Another follows when they answer." : freeBooking ? "The experience, date and time, your group and a link to your booking. No payment is due." : "The experience, the date and time, your group, what you paid and a link to your booking.", ...(asked ? {} : { link: { label: "Nothing after a few minutes? Send a link again", href: lookup } }) },
    { icon: "pin", title: "Where to meet", text: freeBooking ? "Your host will send you the meeting details before the day." : "Once your booking is confirmed, the meeting details are on your booking page. We also email them 24 hours before the start (right away for a booking made closer than that)." },
    { icon: "chat", title: "A question?", text: "Once your booking is confirmed, write to your host from your booking page." },
    ...(showReview ? [{ icon: "chat" as const, title: "Share how it went", text: "After the experience, we ask how it was." }] : []),
  ];

  return (
    <div className="container-page max-w-2xl py-12" lang={ja ? "ja" : undefined}>
      <p className="hand">{eyebrow}</p>
      <h1 className="mt-1 text-title">{heading}</h1>
      <p className="mt-3 text-muted">{lead}</p>
      <h2 className="mt-10 font-sans text-muted text-section">{ja ? "このあと" : "What happens next"}</h2>
      <ul className="mt-4 grid gap-6">
        {items.map((item) => (
          <li key={item.title} className="flex gap-4">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-leaf-pale">
              <HandIcon name={item.icon} className="size-6 text-moss" />
            </span>
            <div className="min-w-0 pt-1">
              <b className="block text-label">{item.title}</b>
              <span className="block text-muted text-meta">{item.text}</span>
              {item.link ? <a href={item.link.href} className="mt-1 inline-block text-moss underline text-action">{item.link.label}</a> : null}
            </div>
          </li>
        ))}
      </ul>
      <div className="mt-10 flex flex-wrap gap-3">
        {/* A request still waiting for an answer has no booking to find: its one main button is the way on (#885, one main button per screen). */}
        {asked ? null : <ButtonLink href={lookup}>{ja ? "ご予約を確認する" : "Find your booking"}</ButtonLink>}
        <ButtonLink href={ja ? "/ja/experiences" : "/experiences"} variant={asked ? "primary" : "secondary"}>{ja ? "体験を探す" : "Browse experiences"}</ButtonLink>
        {backTo ? <BackToHostSite backTo={backTo} locale={locale} /> : null}
      </div>
      <p className="mt-8 text-muted text-meta">{ja ? "このページには、ご予約の状況は表示されません。状況は、お送りするメールでご確認ください。" : "This page can’t show your booking status. The email you get from us does."}</p>
      {/* A wrong address is the one thing the guest cannot fix themselves: where to write, and what to say. No personal detail goes in the link. */}
      <p className="mt-3 text-muted text-meta">
        {ja ? "メールアドレスを間違えたかもしれないときは、体験名・日付・正しいメールアドレスを書いて、" : "If you may have typed the wrong email address, write to us with the experience, the date and the address you meant: "}
        <a href={guestContactHref({ subject: ja ? "NIHO Travel：メールアドレスの間違い" : "NIHO Travel: wrong email address" })} className="text-moss underline text-action">{ja ? "NIHOに問い合わせてください" : "email NIHO"}</a>
        {ja ? "。" : "."}
      </p>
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
