"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { BOOKING_FIELD_INPUT_CLASS_V1, BOOKING_FIELD_LABEL_CLASS_V1 } from "@niho/experience-presentation/v1";
import { FIND_BOOKING_EMAIL_MAX_LENGTH, requestBookingLinkEmail } from "@/lib/guest-booking-page";
import { Notice, buttonClass } from "./ui";

/** The one answer, whatever the address: it never says whether there is a booking for it. */
export const FIND_BOOKING_SENT = "If we have a booking for this address, we've emailed you a link.";

/**
 * After sending (#885): the address the link went to, so a typo is seen (kept on this screen only, never stored), and what to do when
 * nothing comes. The words are the same whatever the address: nothing says a booking exists, that a limit was reached, or when.
 * One link per booking an hour at most (3), so "wait an hour" is true of anyone who asked a few times, and tells no one anything.
 */
export function findBookingSentWords(address: string, locale: "en" | "ja"): { title: string; body: string } {
  return locale === "ja"
    ? {
      title: `${address} のご予約がある場合は、リンクをメールでお送りしました。`,
      body: "届くまで数分かかることがあります。見当たらない場合は、迷惑メールのフォルダーをご確認ください。リンクは1回だけ、ご予約を開けます。ホストの返事を待っているお申込みには、まだ予約ページがありません。お申込みのときにお送りした受付メールをご覧ください。同じご予約へのリンクは1時間に3回までお送りします。何度か送った場合は、1時間ほどあけてから、もう一度お試しください。",
    }
    : {
      title: `If we have a booking for ${address}, we've emailed you a link.`,
      body: "It can take a few minutes. If you don't see it, look in your spam folder. Each link opens your booking once. A request still waiting for the host's answer has no booking page yet: look for the email we sent when you made it. We send up to 3 links an hour for one booking, so if you've asked a few times, wait an hour and try again.",
    };
}

/**
 * "Find your booking" (#285 slice 6): the address the guest booked with, and a new link to each of its open bookings
 * by email. The page says the same whether or not anything matched. What is typed goes to this site only.
 */
export function FindBookingForm({ submitLabel, locale = "en" }: { submitLabel?: string; locale?: "en" | "ja" }) {
  const ja = locale === "ja";
  const label = submitLabel ?? (ja ? "リンクをメールで送る" : "Email me a link");
  const invalid = ja ? "お申込みのメールアドレスを入力してください。" : "Please enter the email address you booked with.";
  const alertBox = useRef<HTMLDivElement>(null);
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  /** The address a link was just asked for: shown, never stored. */
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (problem) alertBox.current?.focus();
  }, [problem]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const address = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) || address.length > FIND_BOOKING_EMAIL_MAX_LENGTH) {
      setProblem(invalid);
      return;
    }
    setProblem(null);
    setSending(true);
    const result = await requestBookingLinkEmail(address);
    setSending(false);
    if (result.kind === "sent") setSentTo(address);
    else if (result.kind === "invalid") setProblem(invalid);
    else setProblem(ja ? "リンクを送れませんでした。しばらくしてから、もう一度お試しください。" : "We couldn't send the link. Please try again in a moment.");
  }

  if (sentTo !== null) {
    const words = findBookingSentWords(sentTo, locale);
    return (
      <div className="mt-6">
        <Notice tone="success" role="status" title={words.title}>{words.body}</Notice>
        <button type="button" onClick={() => { setSentTo(null); setEmail(""); }} className={buttonClass("secondary", "mt-4")}>{ja ? "別のアドレスで送る" : "Use a different address"}</button>
      </div>
    );
  }

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="mt-6">
      {problem ? (
        <div ref={alertBox} tabIndex={-1} role="alert" className="mb-4 outline-none">
          <Notice tone="danger" title={problem} />
        </div>
      ) : null}
      <label className={BOOKING_FIELD_LABEL_CLASS_V1}>
        {ja ? "お申込みのメールアドレス" : "Email address you booked with"}
        <input
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          required
          maxLength={FIND_BOOKING_EMAIL_MAX_LENGTH}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          aria-invalid={problem ? true : undefined}
          className={BOOKING_FIELD_INPUT_CLASS_V1}
        />
      </label>
      <button type="submit" disabled={sending} aria-busy={sending || undefined} className={buttonClass("primary", "mt-5 w-full sm:w-auto")}>
        {sending ? (ja ? "送信中…" : "Sending…") : label}
      </button>
    </form>
  );
}
