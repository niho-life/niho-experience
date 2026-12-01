import { cancellationLines } from "@/lib/experience/site-card-model";
import type { SitePublicOffer } from "@/lib/experience/site-publications";

/**
 * 詳細の上部の「ひと目で分かること」（#886）。料金のすぐ近くに、予約を決めるのに要ることを短い行で出す：お子さま、最低料金、承認制、取消と締切、
 * 参加に向かない条件。登録されている条件をそのまま言い換えず写す（内容は変えない）。値が無いものは出さない。
 * 貸切か相席かは、予約の方式が公開の応答に無いので、まだ出さない（`groupSizeLabel` と同じ理由）。
 */
export type GlanceIcon = "children" | "money" | "check" | "calendar" | "alert";
export type GlanceRow = { readonly key: string; readonly icon: GlanceIcon; readonly title: string; readonly detail: string | null };

type GlanceOffer = SitePublicOffer;
type NextDate = { readonly startAt: string; readonly bookingClosesAt: string | null };

const HOUR = 3_600_000;

/**
 * 予約を締め切るのが開始の何時間前か。次の開催日のどれも同じ時間（提供者の予約締切は商品の設定）で、締切がある（開始と違う）ときだけ。
 * 分からない・揃っていないときは null（言わない）。
 */
export function bookingLeadHours(dates: readonly NextDate[]): number | null {
  const leads = dates.map((date) => {
    if (date.bookingClosesAt === null) return null;
    const lead = (Date.parse(date.startAt) - Date.parse(date.bookingClosesAt)) / HOUR;
    return Number.isFinite(lead) && lead > 0 ? Math.round(lead * 100) / 100 : 0;
  });
  if (!leads.length || leads.some((lead) => lead === null || lead === 0)) return null;
  return leads.every((lead) => lead === leads[0]) ? leads[0]! : null;
}

function childRow(offers: readonly GlanceOffer[], locale: "en" | "ja", yen: (amount: number) => string): GlanceRow | null {
  if (!offers.length) return null;
  const ja = locale === "ja";
  const children = offers.map((offer) => offer.pricing.child);
  if (children.every((child) => child === null)) {
    return { key: "children", icon: "children", title: ja ? "大人の方だけ参加できます" : "Adults only", detail: ja ? "お子さまの申込は受け付けていません。" : "Children can't be booked on this experience." };
  }
  const first = children[0] ?? null;
  const same = first !== null && children.every((child) => child !== null && child.minAge === first.minAge && child.maxAge === first.maxAge && child.adultRequired === first.adultRequired && child.priceYen === first.priceYen);
  if (first === null || !same) {
    return { key: "children", icon: "children", title: ja ? "お子さまは、プランによって参加できます" : "Children are welcome on some options", detail: ja ? "年齢と料金は、日にちを選ぶときに出ます。" : "Ages and prices show when you choose a date." };
  }
  const ages = ja ? `${first.minAge}〜${first.maxAge}歳` : `${first.minAge}–${first.maxAge}`;
  return {
    key: "children",
    icon: "children",
    title: ja ? `お子さま（${ages}）も参加できます${first.adultRequired ? "。大人の方と一緒に" : ""}` : `Children ${ages} are welcome${first.adultRequired ? " with an adult" : ""}`,
    detail: first.priceYen === 0
      ? (ja ? "お子さまは無料です。" : "Free for children.")
      : ja ? `お子さま1名 ${yen(first.priceYen)}（税込）。` : `${yen(first.priceYen)} each, tax included.`,
  };
}

export function detailGlanceRows({ offers, nextDates, notSuitableFor, locale, yen }: {
  offers: readonly GlanceOffer[];
  nextDates: readonly NextDate[];
  notSuitableFor: readonly string[];
  locale: "en" | "ja";
  yen: (amount: number) => string;
}): GlanceRow[] {
  const ja = locale === "ja";
  const rows: GlanceRow[] = [];
  const child = childRow(offers, locale, yen);
  if (child) rows.push(child);

  const minimums = [...new Set(offers.map((offer) => offer.minimumChargeableParticipants))];
  if (minimums.length === 1 && minimums[0]! > 1) {
    rows.push({ key: "minimum", icon: "money", title: ja ? `最低請求人数 ${minimums[0]}名` : `Minimum charge: ${minimums[0]} guests`, detail: null });
  }

  const approval = offers.filter((offer) => offer.acceptanceMode === "APPROVAL").length;
  if (approval > 0) {
    rows.push({
      key: "approval",
      icon: "check",
      title: approval === offers.length
        ? (ja ? "ホストの承認のあとに確定します" : "Confirmed after the host approves")
        : (ja ? "プランによって、ホストの承認のあとに確定します" : "Some options are confirmed after the host approves"),
      detail: ja ? "承認されなければ、請求はありません。" : "If they don't approve, you aren't charged.",
    });
  }

  if (offers.length) {
    const lines = cancellationLines(offers, locale);
    const lead = bookingLeadHours(nextDates);
    const leadLine = lead === null ? null : ja ? `開始の${lead}時間前まで予約できます。` : `Book at least ${lead} hours ahead.`;
    rows.push({
      key: "cancellation",
      icon: "calendar",
      title: lines.length === 1 ? lines[0]!.text : (ja ? "キャンセルの条件は、プランによって違います" : "Cancellation terms differ by option"),
      detail: lines.length === 1 ? leadLine : [ja ? "プランごとの条件は、下の「参加前にご確認ください」に。" : "Each option's terms are under Know before you go.", leadLine].filter(Boolean).join(" "),
    });
  }

  const unsuitable = notSuitableFor.map((item) => item.trim()).filter(Boolean);
  if (unsuitable.length) {
    rows.push({ key: "not-for", icon: "alert", title: ja ? "参加に向かない条件" : "Not suitable for", detail: unsuitable.join(ja ? " / " : " / ") });
  }
  return rows;
}

/** 遅刻・返金・取消に関わる注意。畳まずに先に出す（支払いの前に読んでほしい）。 */
const TIMING_OR_MONEY = /遅刻|遅れ|時間厳守|返金|払い戻|キャンセル|取消|欠席|\blate\b|lateness|arrive|arrival|refund|cancel|no-show|punctual|on time/i;

/**
 * 「参加前の注意」を、見せる分と畳む分に分ける（#886）。遅刻・返金に関わる行は畳まない（見せる分の先頭に並べ、4件を超えても全部見せる）。
 * 並び以外の内容は変えない。
 */
export function splitKnowBeforeNotes(notes: readonly string[], limit = 4): { shown: string[]; folded: string[] } {
  const urgent = notes.filter((note) => TIMING_OR_MONEY.test(note));
  const rest = notes.filter((note) => !TIMING_OR_MONEY.test(note));
  const ordered = [...urgent, ...rest];
  const count = Math.max(limit, urgent.length);
  return { shown: ordered.slice(0, count), folded: ordered.slice(count) };
}
