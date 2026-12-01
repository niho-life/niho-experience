import { cancellationSummary } from "@/lib/experience/site-card-model";
import { japanMomentLabel } from "@/lib/experience/booking-time";
import type { SitePublicOffer } from "@/lib/experience/site-publications";

/*
 * 同意の直前の「知っておいてください」(#884)。返金の期限（選んだ回の日時で）、参加できない条件、参加前の注意を、畳まずに短い行で出す。
 * 条件の内容は変えない: 返金は登録された取消の条件から、あとの2つはホストが書いた文をそのまま使う（言い換え・要約をしない）。
 * 返事の時間・到着の時間のように、裏の取れないことは作らない。
 */

type Locale = "en" | "ja";

export interface ConditionRow {
  readonly icon: "calendar" | "alert" | "info";
  /** The conclusion, said first. For the host's own sentences this is the sentence itself. */
  readonly headline: string;
  /** One more line under the conclusion. */
  readonly detail?: string;
  /** The computed cancellation row: its conclusion is set in bold. The host's sentences are not. */
  readonly emphasis: boolean;
}

/** When free (or partly refunded) cancellation ends for a date, or null when nothing is refunded at any time. */
function refundWindow(offer: SitePublicOffer): { minutesBefore: number; percent: number } | null {
  const { cancellationPolicy: policy, cancellationTerms: terms } = offer;
  if (policy.code === "NONE") return null;
  if (policy.code === "FREE_UNTIL_24H" || policy.code === "FREE_UNTIL_48H") return { minutesBefore: (policy.freeCancellationHoursBefore ?? (policy.code === "FREE_UNTIL_24H" ? 24 : 48)) * 60, percent: 100 };
  const minutes = terms.cancellationWindowMinutesBeforeStart;
  const percent = terms.refundBasisPoints / 100;
  return minutes === null || percent <= 0 ? null : { minutesBefore: minutes, percent };
}

/**
 * The cancellation row for the date the guest chose (`startAt`), as of `now`. Without a date it says the offer's own summary.
 * A deadline already behind us says so plainly: nothing is refunded for this date.
 */
export function cancellationRow(offer: SitePublicOffer, startAt: string | null, now: number, locale: Locale): ConditionRow {
  const ja = locale === "ja";
  const row = (headline: string, detail?: string): ConditionRow => ({ icon: "calendar", headline, ...(detail ? { detail } : {}), emphasis: true });
  const window = refundWindow(offer);
  if (!startAt) return { icon: "calendar", headline: cancellationSummary(offer, locale), emphasis: false };
  if (window === null) return row(ja ? "取り消しても、返金されません" : "No refund if you cancel");
  const start = Date.parse(startAt);
  if (!Number.isFinite(start)) return { icon: "calendar", headline: cancellationSummary(offer, locale), emphasis: false };
  const deadline = start - window.minutesBefore * 60_000;
  if (now >= deadline) return row(ja ? "この日時は、予約後の取消で返金されません" : "This date can’t be refunded once you’ve booked");
  const until = japanMomentLabel(deadline, locale);
  const after = ja ? "日本時間です。そのあとの取消は、返金されません。" : "Japan time. After that, no refund.";
  if (window.percent >= 100) return row(ja ? `${until} まで、無料で取り消せます` : `Free cancellation until ${until}`, after);
  const percent = Number.isInteger(window.percent) ? String(window.percent) : window.percent.toFixed(1);
  return row(ja ? `${until} まで、取り消すと${percent}%が返金されます` : `Cancel by ${until} for a ${percent}% refund`, after);
}

export interface KnowBefore {
  /** Shown at once: the cancellation, every condition that makes the experience not suitable, and the first notes before going. */
  readonly rows: readonly ConditionRow[];
  /** The rest of the host's notes: opened in place, on the same page, never cut and never somewhere else. */
  readonly extra: readonly ConditionRow[];
}

/**
 * The cancellation row first, then **every** condition that makes the experience not suitable (a guest who cannot come must not miss one),
 * then the notes before going: the first `noteLimit` at once and the rest in `extra`.
 */
export function knowBeforeRows(input: {
  offer: SitePublicOffer;
  startAt: string | null;
  now: number;
  locale: Locale;
  notSuitableFor?: readonly string[];
  knowBeforeYouGo?: readonly string[];
  noteLimit?: number;
}): KnowBefore {
  const noteLimit = input.noteLimit ?? 3;
  const clean = (list: readonly string[] | undefined) => (list ?? []).filter((text) => text.trim().length > 0);
  const notSuitable = clean(input.notSuitableFor).map((text): ConditionRow => ({ icon: "alert", headline: text, emphasis: false }));
  const notes = clean(input.knowBeforeYouGo).map((text): ConditionRow => ({ icon: "info", headline: text, emphasis: false }));
  return { rows: [cancellationRow(input.offer, input.startAt, input.now, input.locale), ...notSuitable, ...notes.slice(0, noteLimit)], extra: notes.slice(noteLimit) };
}
