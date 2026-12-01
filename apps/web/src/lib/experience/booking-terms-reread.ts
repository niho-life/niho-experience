import { cancellationSummary } from "@/lib/experience/site-card-model";
import { formatYen } from "@/lib/format";
import { jaYen } from "@/lib/ja-catalog";
import type { SitePublicOffer, SitePublicSaleTerms } from "@/lib/experience/site-publications";

/*
 * 料金・質問・規約が変わったとき、ページを読み直させずに、販売条件だけを読み直す (#884)。
 * 変わった所だけを短く示し、入力は保つ。同意は、変わったあとの内容で取り直す（呼び出し側が `agreed` を外す）。
 */

type Locale = "en" | "ja";
type Question = SitePublicOffer["bookingQuestions"][number];

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isCount = (value: unknown, min = 0): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= min;
const isText = (value: unknown, max = 2000): value is string => typeof value === "string" && value.length <= max;

function isQuestion(value: unknown): value is Question {
  return isObject(value) && isText(value.id, 64) && isText(value.prompt, 500) && typeof value.required === "boolean"
    && (value.inputType === "SHORT_TEXT" || value.inputType === "LONG_TEXT" || value.inputType === "SINGLE_SELECT" || value.inputType === "MULTI_SELECT")
    && Array.isArray(value.options) && value.options.every((option) => isObject(option) && isText(option.id, 64) && isText(option.label, 300));
}

function isOffer(value: unknown): value is SitePublicOffer {
  if (!isObject(value) || !isText(value.id, 64) || !isText(value.name, 200) || !isObject(value.pricing)) return false;
  const child = value.pricing.child;
  return isCount(value.pricing.adultPriceYen)
    && (child === null || (isObject(child) && isCount(child.priceYen) && isCount(child.minAge) && isCount(child.maxAge) && typeof child.adultRequired === "boolean"))
    && isCount(value.capacity, 1) && isCount(value.maxPartySize, 1) && isCount(value.minimumParticipants, 1) && isCount(value.minimumChargeableParticipants, 1)
    && isCount(value.durationMinutes, 1) && typeof value.startTime === "string" && /^\d{2}:\d{2}$/.test(value.startTime)
    && Array.isArray(value.weekdays) && value.weekdays.every((day) => isCount(day) && day <= 6)
    && isObject(value.cancellationPolicy) && isObject(value.cancellationTerms)
    && (value.acceptanceMode === "INSTANT" || value.acceptanceMode === "APPROVAL")
    && Array.isArray(value.bookingQuestions) && value.bookingQuestions.length <= 5 && value.bookingQuestions.every(isQuestion)
    && typeof value.bookingQuestionsFingerprint === "string" && /^[0-9a-f]{64}$/.test(value.bookingQuestionsFingerprint);
}

/** `/sale-terms`' answer, read as a closed shape: the browser trusts no response. Anything else is null. */
export function parseSalePublicTerms(value: unknown): SitePublicSaleTerms | null {
  if (!isObject(value) || !isObject(value.saleTerms)) return null;
  const terms = value.saleTerms;
  if (!Array.isArray(terms.offers) || terms.offers.length < 1 || terms.offers.length > 50 || !terms.offers.every(isOffer)) return null;
  if (!isText(terms.sellerDisplayName, 300) || (terms.consentVersion !== undefined && !isText(terms.consentVersion, 100))) return null;
  return terms as unknown as SitePublicSaleTerms;
}

/** Reads this site's current sale terms of `slug`. Null on any failure (the caller then asks the guest to try again). */
export async function readSaleTerms(siteOrigin: string, slug: string, fetcher: typeof fetch = fetch): Promise<SitePublicSaleTerms | null> {
  try {
    const response = await fetcher(`${new URL(siteOrigin).origin}/api/public/experiences/${encodeURIComponent(slug)}/sale-terms`, {
      method: "GET", headers: { accept: "application/json" }, cache: "no-store", credentials: "omit", redirect: "error",
      referrerPolicy: "same-origin", signal: AbortSignal.timeout(10_000),
    });
    return response.status === 200 ? parseSalePublicTerms(await response.json()) : null;
  } catch {
    return null;
  }
}

export type TermsChangeKind = "price" | "questions" | "cancellation" | "consent" | "seller" | "gone";
export interface TermsChange {
  readonly kind: TermsChangeKind;
  readonly text: string;
}

const yen = (amount: number, locale: Locale) => locale === "ja" ? jaYen(amount) : formatYen(amount, locale);
const quoted = (text: string, locale: Locale) => locale === "ja" ? `「${text}」` : `“${text}”`;

/**
 * 変わった所だけ。`offerId` は選んでいる枠。その枠が無くなっていれば `gone` だけを返す（日にちを選び直す）。
 * 規約の版（同意の文が指す版）が変わったときは `consent`。
 */
export function diffSaleTerms(previous: SitePublicSaleTerms, next: SitePublicSaleTerms, offerId: string | undefined, locale: Locale, defaultConsentVersion = ""): TermsChange[] {
  const ja = locale === "ja";
  const before = previous.offers.find((offer) => offer.id === offerId) ?? (offerId === undefined ? previous.offers[0] : undefined);
  const after = next.offers.find((offer) => offer.id === offerId) ?? (offerId === undefined ? next.offers[0] : undefined);
  if (before && !after) return [{ kind: "gone", text: ja ? "選んでいた開催枠は、なくなりました。" : "The session you chose is no longer offered." }];
  const changes: TermsChange[] = [];
  if (before && after) {
    if (before.pricing.adultPriceYen !== after.pricing.adultPriceYen) {
      changes.push({ kind: "price", text: ja ? `大人1名：${yen(before.pricing.adultPriceYen, locale)} → ${yen(after.pricing.adultPriceYen, locale)}` : `Adult: ${yen(before.pricing.adultPriceYen, locale)} → ${yen(after.pricing.adultPriceYen, locale)}` });
    }
    const childBefore = before.pricing.child?.priceYen ?? null;
    const childAfter = after.pricing.child?.priceYen ?? null;
    if (childBefore !== childAfter) {
      changes.push({ kind: "price", text: childBefore === null ? (ja ? `子ども1名の料金が加わりました：${yen(childAfter!, locale)}` : `A child price was added: ${yen(childAfter!, locale)}`)
        : childAfter === null ? (ja ? "子どもの料金は、なくなりました。" : "The child price was removed.")
          : (ja ? `子ども1名：${yen(childBefore, locale)} → ${yen(childAfter, locale)}` : `Child: ${yen(childBefore, locale)} → ${yen(childAfter, locale)}`) });
    }
    if (before.minimumChargeableParticipants !== after.minimumChargeableParticipants) {
      changes.push({ kind: "price", text: ja ? `最低請求人数：${before.minimumChargeableParticipants}名 → ${after.minimumChargeableParticipants}名` : `Minimum charge: ${before.minimumChargeableParticipants} → ${after.minimumChargeableParticipants} guests` });
    }
    if (before.bookingQuestionsFingerprint !== after.bookingQuestionsFingerprint) {
      const previousIds = new Set(before.bookingQuestions.map((question) => question.id));
      const nextIds = new Set(after.bookingQuestions.map((question) => question.id));
      const added = after.bookingQuestions.filter((question) => !previousIds.has(question.id));
      const removed = before.bookingQuestions.filter((question) => !nextIds.has(question.id));
      if (added.length === 0 && removed.length === 0) changes.push({ kind: "questions", text: ja ? "質問の内容が変わりました。" : "A question was changed." });
      for (const question of added) changes.push({ kind: "questions", text: ja ? `質問が加わりました：${quoted(question.prompt, locale)}` : `A question was added: ${quoted(question.prompt, locale)}` });
      for (const question of removed) changes.push({ kind: "questions", text: ja ? `質問がなくなりました：${quoted(question.prompt, locale)}` : `A question was removed: ${quoted(question.prompt, locale)}` });
    }
    if (cancellationSummary(before, locale) !== cancellationSummary(after, locale)) {
      changes.push({ kind: "cancellation", text: ja ? `取消の条件：${cancellationSummary(after, locale)}` : `Cancellation terms: ${cancellationSummary(after, locale)}` });
    }
  }
  // Who sells it, who to ask, who takes the money, and the sale plan: what the guest agrees to when they tick the box (#884).
  if (previous.sellerDisplayName !== next.sellerDisplayName) {
    changes.push({ kind: "seller", text: ja ? `販売者が変わりました：${previous.sellerDisplayName} → ${next.sellerDisplayName}` : `The seller changed: ${previous.sellerDisplayName} → ${next.sellerDisplayName}` });
  } else if ((previous.sellerDisclosureUrl ?? null) !== (next.sellerDisclosureUrl ?? null)) {
    changes.push({ kind: "seller", text: ja ? "販売者の情報が更新されました。" : "The seller’s information was updated." });
  }
  if ((previous.bookingContact ?? null) !== (next.bookingContact ?? null)) {
    changes.push({ kind: "seller", text: ja ? "予約についての連絡先が変わりました。" : "Who to contact about the booking changed." });
  }
  if ((previous.paymentCollectedBy ?? null) !== (next.paymentCollectedBy ?? null)) {
    changes.push({ kind: "seller", text: ja ? "代金を受け取る会社が変わりました。" : "Who receives your payment changed." });
  }
  if ((previous.salesPlanRevision ?? null) !== (next.salesPlanRevision ?? null)) {
    changes.push({ kind: "seller", text: ja ? "販売の条件が更新されました。" : "The sale terms were updated." });
  }
  if ((previous.consentVersion ?? defaultConsentVersion) !== (next.consentVersion ?? defaultConsentVersion)) {
    changes.push({ kind: "consent", text: ja ? "予約の条件が更新されました。" : "The booking terms were updated." });
  }
  return changes;
}

/**
 * 入力した回答のうち、新しい質問にも残り、答え方（選択肢）が今も有効なものを保つ。
 * 質問が消えたものと、選択肢が変わって選べなくなったものは外し、その質問の id を返す（画面で「もう一度答えて」と言う）。
 */
export function carryAnswers(
  answers: Readonly<Record<string, string | readonly string[] | undefined>>,
  nextQuestions: readonly Question[],
): { readonly answers: Record<string, string | string[]>; readonly reset: readonly string[] } {
  const kept: Record<string, string | string[]> = {};
  const reset: string[] = [];
  for (const [id, value] of Object.entries(answers)) {
    if (value === undefined || (typeof value === "string" ? value === "" : value.length === 0)) continue;
    const question = nextQuestions.find((candidate) => candidate.id === id);
    if (!question) continue;
    const optionIds = new Set(question.options.map((option) => option.id));
    if (question.inputType === "SINGLE_SELECT") {
      if (typeof value === "string" && optionIds.has(value)) kept[id] = value; else reset.push(id);
    } else if (question.inputType === "MULTI_SELECT") {
      if (Array.isArray(value) && value.every((item) => optionIds.has(item))) kept[id] = [...value]; else reset.push(id);
    } else if (typeof value === "string") kept[id] = value;
    else reset.push(id);
  }
  return { answers: kept, reset };
}
