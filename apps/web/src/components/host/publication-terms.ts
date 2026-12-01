export type CancellationWindowUnit = "MINUTES" | "HOURS" | "DAYS";

export type PublicationTermsForm = {
  offerPrices: readonly { offerId: string; adultPriceYen: string }[];
  childPricingEnabled: boolean;
  childPriceYen: string;
  childMinAge: string;
  childMaxAge: string;
  childAdultRequired: boolean;
  minimumParticipants: string;
  minimumChargeableParticipants: string;
  maxPartySize: string;
  minimumAttendance: string;
  cancellationPolicy: "" | "CUSTOM" | "NONE" | "FREE_UNTIL_24H" | "FREE_UNTIL_48H";
  cancellationWindowValue: string;
  cancellationWindowUnit: CancellationWindowUnit;
  cancellationRefundPercent: string;
};

export type PublicationOffer = { readonly id: string };

export type ExistingPublicationTerms = {
  offerPrices?: readonly { offerId: string; adultPriceYen: number }[] | null;
  childPricing: { priceYen: number; minAge: number; maxAge: number; adultRequired: boolean } | null;
  minimumParticipants: number;
  minimumChargeableParticipants: number;
  maxPartySize: number;
  minimumAttendance: number | null;
  cancellationPolicy: "CUSTOM" | "NONE" | "FREE_UNTIL_24H" | "FREE_UNTIL_48H";
  cancellationWindowMinutesBeforeStart: number | null;
  cancellationRefundBasisPoints: number;
  bookingQuestions: readonly unknown[];
  conditionsVersion: string | null;
} | null;

/**
 * 数字の欄の受け取り方（#867）：全角の数字・カンマ・空白・小数点を半角にして、カンマと空白を除く。
 * 受け付ける値の範囲（料金は0円か50円以上、人数・年齢は整数、返金割合は0〜100）と、保存する形は変えない。
 */
export function normalizeNumberText(value: string): string {
  return value.normalize("NFKC").replace(/[,\s]/g, "");
}

function asNumber(value: string): number | null {
  const text = normalizeNumberText(value);
  if (!/^\d+$/.test(text)) return null;
  const parsed = Number(text);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export type NumberFieldKind = "price" | "count" | "percent";

/** 数字の欄が受け付けない理由を、欄の下に出す言葉で。空欄・正しい値は null（空欄は「足りない」で扱う）。 */
export function numberFieldProblem(kind: NumberFieldKind, raw: string): string | null {
  const text = normalizeNumberText(raw);
  if (text === "") return null;
  if (kind === "percent") return refundBasisPoints(raw) === null ? "0〜100 の数字で入力してください（小数点以下は2桁まで）。" : null;
  if (!/^\d+$/.test(text)) return kind === "price" ? "金額は数字で入力してください（例：30000）。" : "数字で入力してください（例：8）。";
  if (!Number.isSafeInteger(Number(text))) return "大きすぎます。もっと小さい数字にしてください。";
  if (kind === "price" && asPublicationPrice(raw) === null) return "50円以上で入力してください。無料にするときは 0 を入力します。";
  return null;
}

/** ¥0 is an explicit free price. Stripe-backed paid prices start at ¥50. */
export function asPublicationPrice(value: string): number | null {
  const parsed = asNumber(value);
  return parsed !== null && (parsed === 0 || parsed >= 50) ? parsed : null;
}

/**
 * 枠別料金: the server takes a price for every slot or for none. When the host priced only some slots, the ones left empty
 * take the adult price as it stands at this save, which is what an empty slot means to the host.
 */
export function withBlankOfferPricesFilled(value: PublicationTermsForm, basePrice: string): PublicationTermsForm {
  const entered = value.offerPrices.filter((price) => price.adultPriceYen !== "").length;
  const base = asPublicationPrice(basePrice);
  if (entered === 0 || entered === value.offerPrices.length || base === null) return value;
  return { ...value, offerPrices: value.offerPrices.map((price) => (price.adultPriceYen === "" ? { ...price, adultPriceYen: String(base) } : price)) };
}

function refundBasisPoints(raw: string): number | null {
  const value = normalizeNumberText(raw);
  if (!/^(?:0|[1-9]\d{0,2})(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  const basisPoints = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(basisPoints) && basisPoints <= 10_000 ? basisPoints : null;
}

function cancellationMinutes(value: string, unit: CancellationWindowUnit): number | null {
  const parsed = asNumber(value);
  if (parsed === null) return null;
  const multiplier = unit === "DAYS" ? 1_440 : unit === "HOURS" ? 60 : 1;
  const minutes = parsed * multiplier;
  return Number.isSafeInteger(minutes) && minutes <= 2_147_483_647 ? minutes : null;
}

function cancellationWindowForm(minutes: number | null): { value: string; unit: CancellationWindowUnit } {
  if (minutes === null) return { value: "", unit: "HOURS" };
  if (minutes > 0 && minutes % 1_440 === 0) return { value: String(minutes / 1_440), unit: "DAYS" };
  if (minutes > 0 && minutes % 60 === 0) return { value: String(minutes / 60), unit: "HOURS" };
  return { value: String(minutes), unit: "MINUTES" };
}

export function publicationTermsForm(existing: ExistingPublicationTerms, offers: readonly PublicationOffer[]): PublicationTermsForm {
  const cancellation = cancellationWindowForm(existing?.cancellationWindowMinutesBeforeStart ?? null);
  const prices = new Map((existing?.offerPrices ?? []).map((price) => [price.offerId, price.adultPriceYen]));
  return {
    offerPrices: offers.map((offer) => ({ offerId: offer.id, adultPriceYen: prices.has(offer.id) ? String(prices.get(offer.id)) : "" })),
    childPricingEnabled: existing?.childPricing !== null && existing?.childPricing !== undefined,
    childPriceYen: existing?.childPricing ? String(existing.childPricing.priceYen) : "",
    childMinAge: existing?.childPricing ? String(existing.childPricing.minAge) : "",
    childMaxAge: existing?.childPricing ? String(existing.childPricing.maxAge) : "",
    childAdultRequired: existing?.childPricing?.adultRequired ?? true,
    minimumParticipants: existing ? String(existing.minimumParticipants) : "",
    minimumChargeableParticipants: existing ? String(existing.minimumChargeableParticipants) : "",
    maxPartySize: existing ? String(existing.maxPartySize) : "",
    minimumAttendance: existing?.minimumAttendance === null || existing?.minimumAttendance === undefined ? "" : String(existing.minimumAttendance),
    cancellationPolicy: existing?.cancellationPolicy ?? "",
    cancellationWindowValue: cancellation.value,
    cancellationWindowUnit: cancellation.unit,
    cancellationRefundPercent: existing ? String(existing.cancellationRefundBasisPoints / 100) : "",
  };
}

/** Build explicit host inputs while carrying forward fields this form does not edit. */
export function publicationTermsPayload(value: PublicationTermsForm, existing: ExistingPublicationTerms): Record<string, unknown> | null {
  const minimumParticipants = asNumber(value.minimumParticipants);
  const minimumChargeableParticipants = asNumber(value.minimumChargeableParticipants);
  const maxPartySize = asNumber(value.maxPartySize);
  const minimumAttendance = value.minimumAttendance === "" ? null : asNumber(value.minimumAttendance);
  if (minimumParticipants === null || minimumChargeableParticipants === null || maxPartySize === null
    || value.cancellationPolicy === "" || (value.minimumAttendance !== "" && minimumAttendance === null)) return null;

  const enteredOfferPrices = value.offerPrices.filter((price) => price.adultPriceYen !== "");
  if (enteredOfferPrices.length > 0 && enteredOfferPrices.length !== value.offerPrices.length) return null;
  const offerPrices = enteredOfferPrices.map((price) => ({ offerId: price.offerId, adultPriceYen: asPublicationPrice(price.adultPriceYen) }));
  if (offerPrices.some((price) => price.adultPriceYen === null)) return null;

  let childPricing = null;
  if (value.childPricingEnabled) {
    const priceYen = asPublicationPrice(value.childPriceYen);
    const minAge = asNumber(value.childMinAge);
    const maxAge = asNumber(value.childMaxAge);
    if (priceYen === null || minAge === null || maxAge === null) return null;
    childPricing = { priceYen, minAge, maxAge, adultRequired: value.childAdultRequired };
  }

  const payload: Record<string, unknown> = {
    offerPrices,
    childPricing,
    minimumParticipants,
    minimumChargeableParticipants,
    maxPartySize,
    minimumAttendance,
    cancellationPolicy: value.cancellationPolicy,
    bookingQuestions: existing?.bookingQuestions ?? [],
    conditionsVersion: existing?.conditionsVersion ?? null,
  };
  if (value.cancellationPolicy === "CUSTOM") {
    const minutes = cancellationMinutes(value.cancellationWindowValue, value.cancellationWindowUnit);
    const refund = refundBasisPoints(value.cancellationRefundPercent);
    if (minutes === null || refund === null) return null;
    payload.cancellationWindowMinutesBeforeStart = minutes;
    payload.cancellationRefundBasisPoints = refund;
  }
  return payload;
}

/**
 * 取消条件が、旅行者の画面に出る言葉（#891）。公開ページ・予約フォームの文（`Policy.tsx`、`BookingForm.tsx`、`ExperiencePageContent.tsx`）と同じ。
 * 期限と返金割合を決めた条件（CUSTOM）は、分に直して「N分前までの取消でP％返金」（英語は「P% refund for cancellations up to N minutes before start」）。
 * 決まっていない・正しくないときは null。ホストの「旅行者にどう見えるか」の例と、「同意して始める」の確認の要約に使う。
 */
export function travelerCancellationText(form: Pick<PublicationTermsForm, "cancellationPolicy" | "cancellationWindowValue" | "cancellationWindowUnit" | "cancellationRefundPercent">, locale: "ja" | "en" = "ja"): string | null {
  switch (form.cancellationPolicy) {
    case "": return null;
    case "NONE": return locale === "ja" ? "返金不可" : "Non-refundable";
    case "FREE_UNTIL_24H": return locale === "ja" ? "開始24時間前までキャンセル無料" : "Free cancellation until 24 hours before the start";
    case "FREE_UNTIL_48H": return locale === "ja" ? "開始48時間前までキャンセル無料" : "Free cancellation until 48 hours before the start";
    case "CUSTOM": {
      const minutes = cancellationMinutes(form.cancellationWindowValue, form.cancellationWindowUnit);
      const basisPoints = refundBasisPoints(form.cancellationRefundPercent);
      if (minutes === null || basisPoints === null) return null;
      const percent = (basisPoints / 100).toLocaleString(locale === "ja" ? "ja-JP" : "en-US");
      return locale === "ja" ? `${minutes}分前までの取消で${percent}％返金` : `${percent}% refund for cancellations up to ${minutes} minutes before start`;
    }
  }
}

