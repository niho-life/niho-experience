import type { CheckoutErrorCode } from "@niho-experience/api-client";
import { formatYen } from "@/lib/format";
import { jaYen } from "@/lib/ja-catalog";
import { japanClockLabel } from "@/lib/experience/booking-time";

/*
 * 予約の送信が止まったときの文 (#884)。コードごとに書き分け、どれにも「お支払いは発生していません」を入れる。
 * 順番は「何が起きたか → お金と席はどうなったか → 次に何をするか」。入力は消さない（次の動き `next` が、どこまで戻すかを決める）。
 * 英語は、日本語の訳ではなく、英語を読む人向けに書く。
 */

type Locale = "en" | "ja";

export type CheckoutFailure =
  | {
    readonly kind: "rejected";
    readonly code: CheckoutErrorCode;
    readonly retryAfterSeconds?: number | null;
    readonly seatsLeft?: number | null;
    readonly currentTotalYen?: number | null;
    readonly occurrenceReason?: "NOT_SCHEDULED" | "CUTOFF" | "UNAVAILABLE" | null;
  }
  | { readonly kind: "network_error" }
  | { readonly kind: "unexpected_response" }
  | { readonly kind: "not_found" };

export interface FailureContext {
  readonly locale: Locale;
  readonly mode: "pay" | "free" | "approval";
  /** The clock now (ms since the epoch): the time a wait ends at is counted from here. */
  readonly now: number;
  /**
   * 支払いに戻ろうとした（再開）。同じ内容でもう一度送ったのに「受付できない」と返るのは、席の確保が終わったとき。
   */
  readonly resuming?: boolean;
  /** When this tab's own held seats are let go, if it has any (ms since the epoch): HOLD_LIMIT says when they free up. */
  readonly ownHoldUntil?: number | null;
}

/**
 * 次の動き。`keep`: 入力を保ったまま同じ画面で直して再送（同じ内容なら同じ key）。`reread-dates`: 空きを読み直し、日にちを選び直す。
 * `reread-terms`: 料金・質問・規約を読み直す。`field`: 欄の下に理由を出す。`start-over`: 新しい key で、はじめから。
 */
export type CheckoutNext = "keep" | "reread-dates" | "reread-terms" | "field" | "start-over";

export interface CheckoutProblem {
  readonly text: string;
  readonly next: CheckoutNext;
  /** The request never made a hold, or the hold is gone: this tab's saved booking goes. False where the hold may still exist. */
  readonly forgetSaved: boolean;
}

/** The time of day in Japan, where the experience is. Japanese readers need no zone name; English readers are told it is Japan time. */
const clock = (ms: number, locale: Locale): string => locale === "en" ? `${japanClockLabel(ms, "en", { zone: false })} Japan time` : japanClockLabel(ms, "ja", { zone: false });

/** "約3分後（18:42ごろ）" / "in about 3 minutes (around 18:42)". Never "0 minutes". */
export function waitLabel(seconds: number | null | undefined, locale: Locale, now: number): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) return locale === "ja" ? "少し時間をおいてから" : "in a little while";
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  const at = clock(now + seconds * 1000, locale);
  return locale === "ja" ? `約${minutes}分後（${at}ごろ）に` : `in about ${minutes} ${minutes === 1 ? "minute" : "minutes"} (around ${at})`;
}

const NOT_CHARGED = { ja: "お支払いは発生していません。", en: "You haven’t been charged." } as const;

export function checkoutProblem(failure: CheckoutFailure, context: FailureContext): CheckoutProblem {
  const { locale, mode, now, resuming = false, ownHoldUntil = null } = context;
  const ja = locale === "ja";
  const paid = NOT_CHARGED[locale];
  const make = (text: string, next: CheckoutNext, forgetSaved: boolean): CheckoutProblem => ({ text, next, forgetSaved });
  const verb = mode === "approval" ? (ja ? "リクエストを送れませんでした。" : "We couldn’t send your request.") : mode === "free" ? (ja ? "予約を確定できませんでした。" : "We couldn’t confirm your booking.") : (ja ? "お支払いのページにつながりませんでした。" : "We couldn’t reach the payment page.");
  const retry = ja ? "入力した内容はそのままです。少し待って、もう一度お試しください。" : "Your details are still here. Please try again in a moment.";

  // A network failure or an answer the page cannot read: the request may have made a hold, which the same request reuses.
  const sentences = (...parts: string[]) => parts.join(ja ? "" : " ");
  if (failure.kind === "network_error" || failure.kind === "unexpected_response") return make(sentences(verb, paid, retry), "keep", false);
  if (failure.kind === "not_found") return make(ja ? `この体験の予約受付は、終わりました。${paid}` : `Booking for this experience has ended. ${paid}`, "start-over", true);

  switch (failure.code) {
    case "UNAVAILABLE":
      // 支払いに戻って返ったなら、席の確保が終わった（支払いは終わっていない）。そうでなくても、同じ key で押し直しても同じ答えなので、
      // 新しい手続きにする（#884）。受付を止めているとは言わない: 席の確保・決済の残り時間が足りないときも、この答えが返る。
      // 支払いに戻って返ったとき、「払っていない」とは言い切れない: 仮押さえの期限の直後で Stripe の webhook がまだ届いていないときも、
      // 払ったあとにホストが取り消した（CANCELLED）ときも、サーバーはこの答えを返す。払っていれば、確認メールが届く。
      if (resuming) return make(ja ? "席の確保が終わりました。お支払いが済んでいる場合は、確認メールをお送りします。まだの場合は、もう一度、日にちを選んでください。" : "Your held seats have been released. If you have already paid, we’ll email your confirmation. If not, please choose a date again.", "reread-dates", true);
      return make(ja ? `この手続きは、いまは受け付けられませんでした。${paid}日にちを読み直したので、もう一度お進みください。進めないときは、しばらくしてからお試しください。` : `We couldn’t take this booking just now. ${paid} We’ve checked the dates again, so please continue. If that doesn’t work, try again in a little while.`, "reread-dates", true);
    case "FULL": {
      const left = failure.seatsLeft ?? 0;
      return make(left > 0
        ? (ja ? `選んだ日時は、残りが${left}席になりました。${paid}人数を減らすか、別の日時を選んでください。` : `Only ${left} ${left === 1 ? "place is" : "places are"} left on that date. ${paid} Reduce your group or choose another date.`)
        : (ja ? `選んだ日時は埋まりました。${paid}別の日時を選んでください。` : `That date is full. ${paid} Please choose another date.`), "reread-dates", true);
    }
    case "OCCURRENCE_INVALID": {
      const what = failure.occurrenceReason === "CUTOFF" ? (ja ? "この日時の受付は、締め切りました。" : "Booking for that date has closed.")
        : failure.occurrenceReason === "NOT_SCHEDULED" ? (ja ? "この日は、開催がなくなりました。" : "That date is no longer running.")
          : (ja ? "この日時は、予約できなくなりました。" : "That date can’t be booked any more.");
      return make(`${what}${ja ? "" : " "}${paid}${ja ? "別の日時を選んでください。" : " Please choose another date."}`, "reread-dates", true);
    }
    case "HOLD_LIMIT": {
      const when = ownHoldUntil !== null && ownHoldUntil > now ? (ja ? `${clock(ownHoldUntil, locale)}ごろ` : `around ${clock(ownHoldUntil, locale)}`) : (ja ? "最長35分で" : "within 35 minutes");
      return make(ja
        ? `前の手続きの席が、まだ残っています。お支払いが済んでいない席は、${when}自動的に空きます。${paid}それまでお待ちください。`
        : `Seats from an earlier booking are still held. Seats that aren’t paid for are released automatically ${when}. ${paid} Please wait until then.`, "keep", true);
    }
    case "RATE_LIMITED": {
      const wait = waitLabel(failure.retryAfterSeconds, locale, now);
      return make(ja ? `予約の操作が続いたため、いったん止めています。${paid}${wait}、もう一度お試しください。入力した内容はそのままです。` : `We’ve paused new bookings from this device for a short while. ${paid} Try again ${wait}. Your details are still here.`, "keep", false);
    }
    case "CHECKOUT_UNAVAILABLE":
      return make(sentences(verb, paid, retry), "keep", false);
    case "PRICE_CHANGED": {
      const total = failure.currentTotalYen;
      return make(ja
        ? `料金が変わりました。${total === null || total === undefined ? "" : `いまの合計は${jaYen(total)}です。`}${paid}内容を確かめて、もう一度お進みください。`
        : `The price has changed. ${total === null || total === undefined ? "" : `The total is now ${formatYen(total, "en")}. `}${paid} Please check the details and continue again.`, "reread-terms", true);
    }
    case "QUESTIONS_CHANGED":
      return make(ja ? `ホストの質問が変わりました。${paid}回答を確かめてください。入力した内容は残してあります。` : `The host’s questions have changed. ${paid} Please check your answers. What you entered is still here.`, "reread-terms", true);
    case "CONSENT_OUTDATED":
      return make(ja ? `予約の条件が更新されました。${paid}内容を読んで、もう一度同意してください。` : `The booking terms have been updated. ${paid} Please read them and agree again.`, "reread-terms", true);
    case "REQUEST_MISMATCH":
      // この key に別の内容は送れない: 残した記録と key は使えないので消し、入力は残して新しい手続きにする。
      return make(ja ? `手続きをはじめからやり直します。${paid}入力した内容は残してあります。もう一度お進みください。` : `We need to start this booking again. ${paid} What you entered is still here. Please continue.`, "start-over", true);
    case "INPUT_INVALID":
    case "ANSWERS_INVALID":
    case "VALIDATION_ERROR":
    default:
      return make(ja ? `入力内容を確かめてください。${paid}` : `Please check what you entered. ${paid}`, "field", true);
  }
}
