import { describe, expect, it, vi } from "vitest";
import type { SitePublicOffer, SitePublicSaleTerms } from "@/lib/experience/site-publications";
import { carryAnswers, diffSaleTerms, parseSalePublicTerms, readSaleTerms } from "./booking-terms-reread";

vi.mock("server-only", () => ({}));

const question = (id: string, patch: Partial<SitePublicOffer["bookingQuestions"][number]> = {}): SitePublicOffer["bookingQuestions"][number] => ({
  id, prompt: `Question ${id}`, description: null, required: false, inputType: "SHORT_TEXT", options: [], ...patch,
} as never);

const offer = (patch: Partial<SitePublicOffer> = {}): SitePublicOffer => ({
  id: "sample-am", name: "Morning", shortDescription: null,
  pricing: { currency: "JPY", taxIncluded: true, adultPriceYen: 5000, child: null },
  capacity: 6, maxPartySize: 6, minimumParticipants: 1, minimumChargeableParticipants: 1, durationMinutes: 90, startTime: "10:00", weekdays: [6],
  cancellationPolicy: { code: "FREE_UNTIL_24H", freeCancellationHoursBefore: 24 }, cancellationTerms: { cancellationWindowMinutesBeforeStart: 1440, refundBasisPoints: 10000 },
  acceptanceMode: "INSTANT", bookingQuestions: [], bookingQuestionsFingerprint: "0".repeat(64), ...patch,
} as SitePublicOffer);

const terms = (offers: SitePublicOffer[], patch: Partial<SitePublicSaleTerms> = {}): SitePublicSaleTerms => ({
  title: "Synthetic", currency: "JPY", sellerDisplayName: "Sample Seller", offers, conditionsVersion: null, ...patch,
} as SitePublicSaleTerms);

describe("販売条件の読み直し（#884）", () => {
  it("/sale-terms の答えは、閉じた形のときだけ読む（ブラウザーは返事の形を信じない）", () => {
    expect(parseSalePublicTerms({ saleTerms: terms([offer()]) })?.offers[0]?.id).toBe("sample-am");
    for (const bad of [null, [], {}, { saleTerms: null }, { saleTerms: { ...terms([offer()]), offers: [] } }, { saleTerms: terms([{ ...offer(), id: 7 } as never]) },
      { saleTerms: terms([offer({ bookingQuestionsFingerprint: "x" })]) }, { saleTerms: terms([offer({ pricing: { currency: "JPY", taxIncluded: true, adultPriceYen: -1, child: null } })]) },
      { saleTerms: terms([offer({ bookingQuestions: [{ id: "q" } as never] })]) }, { saleTerms: { ...terms([offer()]), sellerDisplayName: 3 } }]) {
      expect(parseSalePublicTerms(bad)).toBeNull();
    }
  });

  it("読めなかったとき（通信の失敗・404・形が違う）は null。例外は出さない", async () => {
    const answer = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    expect((await readSaleTerms("https://x.example", "sample-tea", answer(200, { saleTerms: terms([offer()]) })))?.offers).toHaveLength(1);
    expect(await readSaleTerms("https://x.example", "sample-tea", answer(404, {}))).toBeNull();
    expect(await readSaleTerms("https://x.example", "sample-tea", answer(200, { saleTerms: {} }))).toBeNull();
    expect(await readSaleTerms("https://x.example", "sample-tea", (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch)).toBeNull();
    expect(await readSaleTerms("not a url", "sample-tea", answer(200, {}))).toBeNull();
  });

  it("変わった所だけを言う（大人の料金）", () => {
    const changes = diffSaleTerms(terms([offer()]), terms([offer({ pricing: { currency: "JPY", taxIncluded: true, adultPriceYen: 6000, child: null } })]), "sample-am", "ja");
    expect(changes).toEqual([{ kind: "price", text: "大人1名：¥5,000 → ¥6,000" }]);
    expect(diffSaleTerms(terms([offer()]), terms([offer({ pricing: { currency: "JPY", taxIncluded: true, adultPriceYen: 6000, child: null } })]), "sample-am", "en")[0]?.text).toBe("Adult: ¥5,000 → ¥6,000");
  });

  it("何も変わっていなければ、何も言わない", () => {
    expect(diffSaleTerms(terms([offer()]), terms([offer()]), "sample-am", "ja")).toEqual([]);
  });

  it("子どもの料金・最低請求人数・取消の条件・質問の追加と削除を、それぞれ言う", () => {
    const child = { priceYen: 3000, minAge: 4, maxAge: 12, adultRequired: true };
    expect(diffSaleTerms(terms([offer()]), terms([offer({ pricing: { currency: "JPY", taxIncluded: true, adultPriceYen: 5000, child } })]), "sample-am", "ja")[0]?.text).toBe("子ども1名の料金が加わりました：¥3,000");
    expect(diffSaleTerms(terms([offer()]), terms([offer({ minimumChargeableParticipants: 2 })]), "sample-am", "ja")[0]?.text).toBe("最低請求人数：1名 → 2名");
    const strict = offer({ cancellationPolicy: { code: "NONE", freeCancellationHoursBefore: null } as never, cancellationTerms: { cancellationWindowMinutesBeforeStart: null, refundBasisPoints: 0 } });
    expect(diffSaleTerms(terms([offer()]), terms([strict]), "sample-am", "ja").map((change) => change.kind)).toEqual(["cancellation"]);
    const fingerprint = "1".repeat(64);
    const added = diffSaleTerms(terms([offer()]), terms([offer({ bookingQuestions: [question("diet", { prompt: "食物アレルギー" })], bookingQuestionsFingerprint: fingerprint })]), "sample-am", "ja");
    expect(added).toEqual([{ kind: "questions", text: "質問が加わりました：「食物アレルギー」" }]);
    const removed = diffSaleTerms(terms([offer({ bookingQuestions: [question("diet", { prompt: "Diet" })], bookingQuestionsFingerprint: fingerprint })]), terms([offer()]), "sample-am", "en");
    expect(removed).toEqual([{ kind: "questions", text: "A question was removed: “Diet”" }]);
  });

  it("規約の版が変わったら言う。選んでいた枠がなくなったら、それだけ言う", () => {
    expect(diffSaleTerms(terms([offer()], { consentVersion: "v1" }), terms([offer()], { consentVersion: "v2" }), "sample-am", "ja")).toEqual([{ kind: "consent", text: "予約の条件が更新されました。" }]);
    expect(diffSaleTerms(terms([offer()]), terms([offer()], { consentVersion: "v2" }), "sample-am", "en", "v1")).toEqual([{ kind: "consent", text: "The booking terms were updated." }]);
    expect(diffSaleTerms(terms([offer()], { consentVersion: "v1" }), terms([offer({ id: "other" })], { consentVersion: "v2" }), "sample-am", "ja")).toEqual([{ kind: "gone", text: "選んでいた開催枠は、なくなりました。" }]);
  });

  it("販売者・販売者の情報・連絡先・代金を受け取る会社・販売の条件が変わったら、それも言う（同意するものが変わるため）", () => {
    const before = terms([offer()], { sellerDisplayName: "A 社", bookingContact: "PROVIDER", salesPlanRevision: 1 });
    expect(diffSaleTerms(before, terms([offer()], { sellerDisplayName: "B 社", bookingContact: "PROVIDER", salesPlanRevision: 1 }), "sample-am", "ja")).toEqual([{ kind: "seller", text: "販売者が変わりました：A 社 → B 社" }]);
    expect(diffSaleTerms(before, terms([offer()], { sellerDisplayName: "A 社", bookingContact: "NIHO_SUPPORT", salesPlanRevision: 1 }), "sample-am", "en")).toEqual([{ kind: "seller", text: "Who to contact about the booking changed." }]);
    expect(diffSaleTerms(before, terms([offer()], { sellerDisplayName: "A 社", bookingContact: "PROVIDER", salesPlanRevision: 2 }), "sample-am", "ja")).toEqual([{ kind: "seller", text: "販売の条件が更新されました。" }]);
    expect(diffSaleTerms(before, terms([offer()], { sellerDisplayName: "A 社", bookingContact: "PROVIDER", salesPlanRevision: 1, paymentCollectedBy: "C 社" }), "sample-am", "ja")[0]?.text).toBe("代金を受け取る会社が変わりました。");
    expect(diffSaleTerms(before, terms([offer()], { sellerDisplayName: "A 社", bookingContact: "PROVIDER", salesPlanRevision: 1, sellerDisclosureUrl: "https://seller.example.test/new" }), "sample-am", "ja")[0]?.text).toBe("販売者の情報が更新されました。");
    expect(diffSaleTerms(before, before, "sample-am", "ja")).toEqual([]);
  });

  it("入力した回答は、新しい質問にも残るものだけ保ち、答えられなくなったものは外して知らせる", () => {
    const next = [
      question("story", { inputType: "LONG_TEXT" }),
      question("diet", { inputType: "SINGLE_SELECT", options: [{ id: "veg", label: "Veg" }, { id: "none", label: "None" }] as never }),
      question("allergy", { inputType: "MULTI_SELECT", options: [{ id: "nuts", label: "Nuts" }] as never }),
    ];
    const carried = carryAnswers({ story: "Hello", diet: "meat", allergy: ["nuts", "egg"], removed: "x", empty: "" }, next);
    expect(carried.answers).toEqual({ story: "Hello" });
    expect([...carried.reset].sort()).toEqual(["allergy", "diet"]);
    expect(carryAnswers({ diet: "veg", allergy: ["nuts"] }, next)).toEqual({ answers: { diet: "veg", allergy: ["nuts"] }, reset: [] });
    expect(carryAnswers({}, next)).toEqual({ answers: {}, reset: [] });
  });
});
