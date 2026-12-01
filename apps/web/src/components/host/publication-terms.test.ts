import { describe, expect, it } from "vitest";
import { asPublicationPrice, normalizeNumberText, numberFieldProblem, publicationTermsForm, travelerCancellationText, publicationTermsPayload, type ExistingPublicationTerms, type PublicationTermsForm, withBlankOfferPricesFilled } from "./publication-terms";

const existing: NonNullable<ExistingPublicationTerms> = {
  offerPrices: [{ offerId: "dinner-evening", adultPriceYen: 3_500 }],
  childPricing: { priceYen: 1_200, minAge: 4, maxAge: 12, adultRequired: true },
  minimumParticipants: 2,
  minimumChargeableParticipants: 1,
  maxPartySize: 6,
  minimumAttendance: null,
  cancellationPolicy: "CUSTOM",
  cancellationWindowMinutesBeforeStart: 180,
  cancellationRefundBasisPoints: 3_750,
  bookingQuestions: [{ id: "diet", prompt: "食べられないものはありますか？" }],
  conditionsVersion: "conditions-v3",
};

const form: PublicationTermsForm = publicationTermsForm(existing, [{ id: "dinner-evening" }]);

describe("publication sale terms form payload", () => {
  it("edits offer and child prices and converts human cancellation units without losing stored values", () => {
    expect(form).toMatchObject({
      offerPrices: [{ offerId: "dinner-evening", adultPriceYen: "3500" }],
      childPricingEnabled: true,
      childPriceYen: "1200",
      cancellationWindowValue: "3",
      cancellationWindowUnit: "HOURS",
      cancellationRefundPercent: "37.5",
    });
    expect(publicationTermsPayload(form, existing)).toMatchObject({
      offerPrices: [{ offerId: "dinner-evening", adultPriceYen: 3_500 }],
      childPricing: existing.childPricing,
      bookingQuestions: existing.bookingQuestions,
      conditionsVersion: "conditions-v3",
      cancellationWindowMinutesBeforeStart: 180,
      cancellationRefundBasisPoints: 3_750,
    });
  });

  it("uses the explicit base price fallback when no offer-specific amount is entered", () => {
    const blank = publicationTermsForm(null, [{ id: "new-offer" }]);
    const payload = publicationTermsPayload({
      ...blank,
      minimumParticipants: "1",
      minimumChargeableParticipants: "1",
      maxPartySize: "8",
      cancellationPolicy: "NONE",
    }, null);
    expect(payload).toHaveProperty("offerPrices", []);
    expect(payload).toMatchObject({ childPricing: null, bookingQuestions: [], conditionsVersion: null });
  });

  it("explicitly clears saved offer prices when every amount is removed", () => {
    const saved = { ...existing, offerPrices: [{ offerId: "dinner-evening", adultPriceYen: 5_000 }] };
    const edited = publicationTermsForm(saved, [{ id: "dinner-evening" }]);
    expect(publicationTermsPayload({
      ...edited, offerPrices: [{ offerId: "dinner-evening", adultPriceYen: "" }],
    }, saved)).toHaveProperty("offerPrices", []);
  });

  it("accepts explicit free prices and rejects every ¥1–49 price", () => {
    expect(asPublicationPrice("0")).toBe(0);
    expect(asPublicationPrice("50")).toBe(50);
    for (const price of ["1", "25", "49"]) expect(asPublicationPrice(price)).toBeNull();

    expect(publicationTermsPayload({ ...form, offerPrices: [{ offerId: "dinner-evening", adultPriceYen: "0" }] }, existing)).not.toBeNull();
    expect(publicationTermsPayload({ ...form, childPriceYen: "49" }, existing)).toBeNull();
  });

  it("requires every active offer price when any offer-specific price is entered", () => {
    expect(publicationTermsPayload({
      ...form,
      offerPrices: [{ offerId: "morning", adultPriceYen: "3000" }, { offerId: "evening", adultPriceYen: "" }],
    }, existing)).toBeNull();
  });
});

describe("枠別料金 priced for some slots only", () => {
  const form = (prices: string[]) => ({
    ...publicationTermsForm(null, prices.map((_, at) => ({ id: `offer-${at}` }))),
    offerPrices: prices.map((adultPriceYen, at) => ({ offerId: `offer-${at}`, adultPriceYen })),
  });

  it("gives the slots left empty the adult price, so the terms can be saved", () => {
    const filled = withBlankOfferPricesFilled(form(["6000", "", ""]), "4500");
    expect(filled.offerPrices.map((price) => price.adultPriceYen)).toEqual(["6000", "4500", "4500"]);
  });

  it("leaves the form alone when no slot or every slot has a price, or the adult price is not valid yet", () => {
    const none = form(["", ""]);
    const every = form(["6000", "5000"]);
    const some = form(["6000", ""]);
    expect(withBlankOfferPricesFilled(none, "4500")).toBe(none);
    expect(withBlankOfferPricesFilled(every, "4500")).toBe(every);
    expect(withBlankOfferPricesFilled(some, "30")).toBe(some);
    expect(withBlankOfferPricesFilled(some, "")).toBe(some);
  });
});

describe("全角の数字の受け取り（#867）", () => {
  it("makes full-width digits, commas, periods and spaces half-width, and drops commas and spaces", () => {
    expect(normalizeNumberText("３５００")).toBe("3500");
    expect(normalizeNumberText("３，５００")).toBe("3500");
    expect(normalizeNumberText("3,500")).toBe("3500");
    expect(normalizeNumberText(" ３５　００ ")).toBe("3500");
    expect(normalizeNumberText("５０．５")).toBe("50.5");
  });

  it("judges after making it half-width, and keeps the accepted range and the saved form as they were", () => {
    expect(asPublicationPrice("３５００")).toBe(3500);
    expect(asPublicationPrice("０")).toBe(0);
    expect(asPublicationPrice("４９")).toBeNull();
    expect(asPublicationPrice("５０")).toBe(50);
    expect(asPublicationPrice("-1")).toBeNull();
    expect(asPublicationPrice("3500円")).toBeNull();
    const form: PublicationTermsForm = { ...publicationTermsForm(null, []), minimumParticipants: "１", minimumChargeableParticipants: "１", maxPartySize: "８", cancellationPolicy: "CUSTOM", cancellationWindowValue: "２", cancellationWindowUnit: "DAYS", cancellationRefundPercent: "５０．５", childPricingEnabled: true, childPriceYen: "１２，０００", childMinAge: "３", childMaxAge: "１２" };
    expect(publicationTermsPayload(form, null)).toMatchObject({
      minimumParticipants: 1, minimumChargeableParticipants: 1, maxPartySize: 8,
      cancellationWindowMinutesBeforeStart: 2880, cancellationRefundBasisPoints: 5050,
      childPricing: { priceYen: 12000, minAge: 3, maxAge: 12 },
    });
  });

  it("says why a number is not taken, under its own field, and says nothing for an empty or a good one", () => {
    expect(numberFieldProblem("price", "")).toBeNull();
    expect(numberFieldProblem("price", "３５００")).toBeNull();
    expect(numberFieldProblem("price", "30000円")).toBe("金額は数字で入力してください（例：30000）。");
    expect(numberFieldProblem("price", "10")).toBe("50円以上で入力してください。無料にするときは 0 を入力します。");
    expect(numberFieldProblem("price", "0")).toBeNull();
    expect(numberFieldProblem("count", "８")).toBeNull();
    expect(numberFieldProblem("count", "八")).toBe("数字で入力してください（例：8）。");
    expect(numberFieldProblem("count", "1.5")).toBe("数字で入力してください（例：8）。");
    expect(numberFieldProblem("percent", "５０．５")).toBeNull();
    expect(numberFieldProblem("percent", "101")).toBe("0〜100 の数字で入力してください（小数点以下は2桁まで）。");
    expect(numberFieldProblem("percent", "50%")).toBe("0〜100 の数字で入力してください（小数点以下は2桁まで）。");
  });
});

describe("取消条件が、旅行者の画面に出る言葉 (#891)", () => {
  const base = { cancellationPolicy: "" as const, cancellationWindowValue: "", cancellationWindowUnit: "HOURS" as const, cancellationRefundPercent: "" };
  it("says the same words as the public page and the booking form, in Japanese and English", () => {
    expect(travelerCancellationText({ ...base, cancellationPolicy: "FREE_UNTIL_24H" })).toBe("開始24時間前までキャンセル無料");
    expect(travelerCancellationText({ ...base, cancellationPolicy: "FREE_UNTIL_48H" }, "en")).toBe("Free cancellation until 48 hours before the start");
    expect(travelerCancellationText({ ...base, cancellationPolicy: "NONE" })).toBe("返金不可");
    expect(travelerCancellationText({ ...base, cancellationPolicy: "NONE" }, "en")).toBe("Non-refundable");
  });

  it("turns a custom rule into minutes and a percent, as the traveler reads it, also from full-width digits", () => {
    const custom = { ...base, cancellationPolicy: "CUSTOM" as const, cancellationWindowValue: "2", cancellationWindowUnit: "DAYS" as const, cancellationRefundPercent: "50" };
    expect(travelerCancellationText(custom)).toBe("2880分前までの取消で50％返金");
    expect(travelerCancellationText(custom, "en")).toBe("50% refund for cancellations up to 2880 minutes before start");
    expect(travelerCancellationText({ ...custom, cancellationWindowValue: "３", cancellationWindowUnit: "HOURS", cancellationRefundPercent: "７５．５" })).toBe("180分前までの取消で75.5％返金");
  });

  it("says nothing while the rule is not decided or not valid", () => {
    expect(travelerCancellationText(base)).toBeNull();
    expect(travelerCancellationText({ ...base, cancellationPolicy: "CUSTOM" })).toBeNull();
    expect(travelerCancellationText({ ...base, cancellationPolicy: "CUSTOM", cancellationWindowValue: "x", cancellationRefundPercent: "50" })).toBeNull();
    expect(travelerCancellationText({ ...base, cancellationPolicy: "CUSTOM", cancellationWindowValue: "2", cancellationRefundPercent: "101" })).toBeNull();
  });
});
