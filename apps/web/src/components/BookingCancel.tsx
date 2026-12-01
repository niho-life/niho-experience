"use client";

import { useEffect, useRef, useState } from "react";
import { percentWords } from "@/lib/booking-words";
import { cancelBooking, type BookingCancelChoice } from "@/lib/guest-booking-page";
import { Notice, buttonClass } from "./ui";

type Step = "idle" | "confirm" | "busy" | "changed" | "notCancellable" | "failed" | "conflict";

/** The answer when the store says this booking cannot be cancelled here (#885): nothing was cancelled or refunded, and why it may be so. */
export function notCancellableWords(ja: boolean): { title: string; body: string; action: string } {
  return ja
    ? { title: "ここからはキャンセルできない状態です", body: "すでにキャンセルされているか、NIHO事務局が対応中の可能性があります。この操作では、キャンセルも返金もされていません。読み込み直して、現在の状態をご確認ください。", action: "現在の状態を表示する" }
    : { title: "This booking can't be cancelled from here", body: "It may already be cancelled, or it may already be with NIHO support. Nothing was cancelled or refunded by this. Reload to see where it stands.", action: "Show the current state" };
}

/**
 * The two answers beside the confirm button. Where the last answer was lost (`unsure`), whether the booking is cancelled is not known:
 * the main button looks again, and the other sends the same command again. It never says "keep my booking" there (#885).
 */
export function boxButtonWords(ja: boolean, unsure: boolean): { main: string; retry: string | null } {
  if (unsure) return ja ? { main: "もう一度確かめる", retry: "もう一度送る" } : { main: "Check again", retry: "Try again" };
  return ja ? { main: "予約を残す", retry: null } : { main: "Keep my booking", retry: null };
}

const TEXT: Record<BookingCancelChoice, { start: string; confirm: string; busy: string; question: string }> = {
  FULL_REFUND: {
    start: "Cancel and get a full refund",
    confirm: "Yes, cancel my booking",
    busy: "Cancelling…",
    question: "Cancel this booking? You can't undo this.",
  },
  // The words of the owner's own terms depend on the rate: `labelsFor` fills them in.
  POLICY_CANCEL: { start: "", confirm: "Yes, cancel my booking", busy: "Cancelling…", question: "Cancel this booking? You can't undo this." },
  REQUEST: {
    start: "Ask to cancel",
    confirm: "Send my request",
    busy: "Sending…",
    question: "Ask NIHO support to cancel this booking? Your booking stays confirmed until support replies.",
  },
};
const TEXT_JA: Record<BookingCancelChoice, { start: string; confirm: string; busy: string; question: string }> = {
  FULL_REFUND: { start: "キャンセルして全額返金を受ける", confirm: "はい、キャンセルします", busy: "キャンセル中…", question: "このご予約をキャンセルしますか？取り消すことはできません。" },
  POLICY_CANCEL: { start: "", confirm: "はい、キャンセルします", busy: "キャンセル中…", question: "このご予約をキャンセルしますか？取り消すことはできません。" },
  REQUEST: { start: "キャンセルを依頼する", confirm: "依頼を送る", busy: "送信中…", question: "NIHO事務局にキャンセルを依頼しますか？事務局が返信するまで、ご予約は有効です。" },
};
const FREE_BOOKING_TEXT_JA = { start: "この無料のご予約をキャンセルする", confirm: "はい、キャンセルします", busy: "キャンセル中…", question: "この無料のご予約をキャンセルしますか？空きがあれば、あらためてご予約いただけます。" };
const FREE_BOOKING_TEXT = {
  start: "Cancel this free booking",
  confirm: "Yes, cancel my booking",
  busy: "Cancelling…",
  question: "Cancel this free booking? You can book again if places are available.",
};

/** The start button of POLICY_CANCEL: the refund the terms give now, in words ("Cancel and get a 50% refund", or none). */
function policyStart(basisPoints: number, ja: boolean): string {
  if (basisPoints <= 0) return ja ? "返金なしでキャンセルする" : "Cancel without a refund";
  return ja ? `キャンセルして${percentWords(basisPoints)}の返金を受ける` : `Cancel and get a ${percentWords(basisPoints)} refund`;
}

/**
 * 取消 on the guest's booking page (#285 slice 7): one button, a confirmation step, then the page again (the server
 * draws the cancelled booking or the open request). `shownDeadlineUtc` is the deadline the page showed: when it no
 * longer holds, the server changes nothing and the page offers the current options. The command's UUID stays the same
 * for a retry after a lost answer, so a second press never cancels or refunds twice.
 */
export function BookingCancel({ publicBookingId, choice, shownDeadlineUtc, refundWords, refundBasisPoints = 10_000, freeBooking = false, locale = "en" }: {
  publicBookingId: string;
  choice: BookingCancelChoice;
  shownDeadlineUtc: string | null;
  /** What the confirmation says about the money ("We'll refund ¥7,500 in full …"); null for a request. */
  refundWords: string | null;
  /** The rate the terms give now (POLICY_CANCEL only): it names the button. */
  refundBasisPoints?: number;
  freeBooking?: boolean;
  locale?: "en" | "ja";
}) {
  const ja = locale === "ja";
  const [step, setStep] = useState<Step>("idle");
  const commandId = useRef<string | null>(null);
  // The last answer was lost: whether the booking is cancelled is not known, so nothing on the box says it is kept (#885).
  const [unsure, setUnsure] = useState(false);
  // Focus follows the box (#885): into the confirmation when it opens, and back to the button that opened it when it is dismissed.
  const box = useRef<HTMLDivElement>(null);
  const start = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  useEffect(() => {
    if (step === "confirm") box.current?.focus();
    if (step === "idle" && returnFocus.current) {
      returnFocus.current = false;
      start.current?.focus();
    }
  }, [step]);
  const base = ja ? (freeBooking ? FREE_BOOKING_TEXT_JA : TEXT_JA[choice]) : (freeBooking ? FREE_BOOKING_TEXT : TEXT[choice]);
  const text = choice === "POLICY_CANCEL" && !freeBooking ? { ...base, start: policyStart(refundBasisPoints, ja) } : base;

  async function submit() {
    if (step === "busy") return;
    commandId.current ??= crypto.randomUUID();
    setStep("busy");
    const result = await cancelBooking({ publicBookingId, commandId: commandId.current, choice, shownDeadlineUtc });
    if (result.kind === "done" && result.outcome === "CHANGED") {
      setStep("changed");
      return;
    }
    if (result.kind === "done" && result.outcome === "NOT_CANCELLABLE") {
      setStep("notCancellable");
      return;
    }
    if (result.kind === "done" || result.kind === "closed") {
      window.location.reload();
      return;
    }
    if (result.kind === "conflict") {
      commandId.current = null;
      setUnsure(false);
      setStep("conflict");
      return;
    }
    setUnsure(true);
    setStep("failed");
  }

  if (step === "changed") {
    return (
      <div role="alert">
        <Notice
          tone="warn"
          title={ja ? "このご予約のキャンセル条件が変わりました" : "This booking's cancellation options have changed"}
          action={<button type="button" onClick={() => window.location.reload()} className={buttonClass("secondary")}>{ja ? "現在の選択肢を表示する" : "Show the current options"}</button>}
        >
          {ja ? "このページを開いている間に取消の受付期限が過ぎたため、キャンセルは行われていません。現在できることをご確認ください。" : "The cancellation deadline passed while this page was open, so nothing was cancelled. Here is what you can do now."}
        </Notice>
      </div>
    );
  }

  if (step === "notCancellable") {
    const words = notCancellableWords(ja);
    return (
      <div role="alert">
        <Notice tone="warn" title={words.title} action={<button type="button" onClick={() => window.location.reload()} className={buttonClass("secondary")}>{words.action}</button>}>{words.body}</Notice>
      </div>
    );
  }

  const failed = step === "failed" || (step === "busy" && unsure);
  return (
    <div className="mt-4">
      {step === "failed" ? (
        <div role="alert" className="mb-4">
          <Notice tone="danger" title={ja ? "結果を確認できませんでした" : "We couldn't confirm the result"}>
            {ja
              ? "キャンセルされたかどうか、まだ分かりません。「もう一度確かめる」で、現在の状態をご覧ください。もう一度送っても、二重にキャンセルや返金されることはありません。"
              : "We can't tell yet whether it was cancelled. Check again to see where your booking stands. Sending it again is safe: it won't cancel or refund twice."}
          </Notice>
        </div>
      ) : null}
      {step === "conflict" ? (
        <div role="alert" className="mb-4">
          <Notice tone="danger" title={ja ? "状況が変わりました。ページを再読み込みして、もう一度お試しください。" : "Something changed. Please reload this page and try again."} />
        </div>
      ) : null}
      {step === "idle" || step === "conflict" ? (
        <button ref={start} type="button" onClick={() => setStep("confirm")} className={buttonClass("secondary")}>{text.start}</button>
      ) : (
        <div ref={box} tabIndex={-1} role="group" aria-label={text.question} className="rounded-2xl border border-line p-4 outline-none">
          <p className="text-action">{text.question}</p>
          {refundWords ? <p className="mt-1 text-muted text-action-sm">{refundWords}</p> : null}
          <div className="mt-4 flex flex-wrap gap-3">
            {/* Cancelling is never the leaf-colored button (guest-airy-v1): the main one keeps the booking; the cancel is outlined, in the danger color. */}
            <button type="button" onClick={() => void submit()} disabled={step === "busy"} aria-busy={step === "busy" || undefined} className={buttonClass("secondary", choice === "REQUEST" ? "" : "border-danger text-danger")}>
              {step === "busy" ? text.busy : boxButtonWords(ja, failed).retry ?? text.confirm}
            </button>
            {/* Where the answer is not known the booking may be cancelled already: the main button looks again; it never says the booking is kept. */}
            {failed
              ? <button type="button" onClick={() => window.location.reload()} disabled={step === "busy"} className={buttonClass("primary")}>{boxButtonWords(ja, true).main}</button>
              : <button type="button" onClick={() => { returnFocus.current = true; setStep("idle"); }} disabled={step === "busy"} className={buttonClass("primary")}>{boxButtonWords(ja, false).main}</button>}
          </div>
        </div>
      )}
    </div>
  );
}
