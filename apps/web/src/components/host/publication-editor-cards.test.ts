import { describe, expect, it } from "vitest";
import { salesPlanValue, availableEditorItems, blockerItemFor, buildEditorCards, draftManuscripts, itemRequired, missingManuscriptKeys, offerSummary, requiredEmptyItems, type EditorCardInput } from "./publication-editor-cards";
import type { EditorItem } from "./publication-editor-items";
import { defaultEditorItem } from "./publication-editor-layout";
import { publicationTermsForm } from "./publication-terms";
import type { Media, Product } from "./publication-workspace-model";

const photo = (id: string): Media => ({ id, position: 0, sourcePosition: 0, placement: "GALLERY", width: 1, height: 1, byteSize: 1, altText: "a", altTextJa: "あ", publicCredit: null, previewUrl: `/${id}.jpg` });
const terms = publicationTermsForm({
  offerPrices: null, childPricing: { priceYen: 12000, minAge: 3, maxAge: 12, adultRequired: true }, minimumParticipants: 1, minimumChargeableParticipants: 1, maxPartySize: 8,
  cancellationPolicy: "FREE_UNTIL_24H", cancellationWindowMinutesBeforeStart: null, cancellationRefundBasisPoints: 10000, minimumAttendance: null, bookingQuestions: [], conditionsVersion: "v1", version: 1, updatedAtUtc: "2026-12-01T00:00:00Z",
} as never, []);

function setup(over: Partial<EditorCardInput> = {}, content: Record<string, unknown> = {}, productOver: Partial<Product> = {}): EditorCardInput {
  const product = {
    id: "p", version: "1", status: "PUBLISHED", publicationNeedsUpdate: false, publicationBlockers: [], saleTerms: null, offers: [{ id: "o", localStartTime: "18:00", durationMinutes: 120, capacity: 8, recurrence: { kind: "WEEKENDS" } }],
    media: [photo("a"), photo("b"), photo("c"), photo("d")],
    draft: { slug: "dinner", publicTitle: "Community Dinner", currency: "JPY", unitAmount: 30000, content: {} },
    ...productOver,
  } as Product;
  const saved = {
    slug: "dinner", title: "Community Dinner", unitAmount: "30000", terms, media: product.media,
    content: {
      lead: "A long table", description: "Cook together", facts: { language: "English" }, highlights: ["One", "Two", "Three"], included: ["Dinner", "Drinks"], notIncluded: [], knowBeforeYouGo: ["Allergies"], notSuitableFor: [], timeline: [],
      ja: { title: "夕ごはん", lead: "長い食卓", description: "一緒に作る", language: "日本語", highlights: [], included: [], notIncluded: [], knowBeforeYouGo: [], notSuitableFor: [], timeline: [] },
      meetingPointDisclosure: "AFTER_BOOKING", meetingOverview: "Near the station", ...content,
    },
  };
  const listing = { en: true, ja: true };
  const missing = missingManuscriptKeys(listing, draftManuscripts(saved.content, saved.title).english, draftManuscripts(saved.content, saved.title).japanese);
  return {
    product, saved, locale: "en", listing, savedBlockers: [], blockerContext: { missingKeys: missing, cancellationNeedsParty: false }, scheduledTerms: terms,
    memberNames: [], membersEditable: true, guide: { state: "empty", summary: "" }, owner: true, saleAvailable: true,
    classification: { shown: true, hasValues: false }, embed: { enabled: true, available: true }, calendarHref: "/host/calendar?experience=p", ...over,
  };
}

const byEntry = (cards: ReturnType<typeof buildEditorCards>) => Object.fromEntries(cards.map((card) => [card.entry, card]));

describe("体験の編集の1項目1カード", () => {
  it("has a card for each of the 22 items (when every flag is on) and one more for 開催日", () => {
    const cards = buildEditorCards(setup());
    expect(cards).toHaveLength(23);
    expect(availableEditorItems(cards)).toHaveLength(22);
    expect(byEntry(cards).schedule).toMatchObject({ label: "開催日", value: "土日 18:00 から2時間", href: "/host/calendar?experience=p", flag: null });
  });

  it("shows the saved value in the chosen language, as short text", () => {
    const en = byEntry(buildEditorCards(setup()));
    expect(en.title).toMatchObject({ value: "Community Dinner", flag: null });
    expect(en.highlights?.value).toBe("3つ");
    expect(en.included?.value).toBe("Dinner・Drinks");
    expect(en.meeting?.value).toBe("Near the station・予約が確定してから案内");
    expect(en.photos).toMatchObject({ value: "4枚", photos: ["/a.jpg", "/b.jpg", "/c.jpg"] });
    expect(en.price?.value).toBe("大人1人 ¥30,000 ・ 子ども ¥12,000");
    expect(en.party?.value).toBe("1〜8人");
    expect(en.cancellation?.value).toBe("開始24時間前まで無料");
    expect(en.questions?.value).toBe("なし");
    expect(en.listing?.value).toBe("英語・日本語");
    expect(en.address?.value).toBe("/experiences/dinner");
    const ja = byEntry(buildEditorCards(setup({ locale: "ja" })));
    expect(ja.title?.value).toBe("夕ごはん");
    expect(ja.lead?.value).toBe("長い食卓");
    expect(ja.meeting?.value).toBe("予約が確定してから案内");
  });

  it("says 未入力 for a needed item with no value, and 確認 for a needed item that has one", () => {
    const blockers = ["PHOTOS_REQUIRED", "PRICE_REQUIRED", "SCHEDULE_REQUIRED", "MANUSCRIPT_REQUIRED", "SLUG_IN_USE"];
    const cards = byEntry(buildEditorCards(setup({ savedBlockers: blockers }, { lead: "" }, { media: [], offers: [] })));
    expect(cards.photos).toMatchObject({ value: null, flag: "empty" });
    expect(cards.schedule).toMatchObject({ value: null, flag: "empty" });
    expect(cards.lead).toMatchObject({ value: null, flag: "empty" });
    expect(cards.price).toMatchObject({ flag: "check" });
    expect(cards.address).toMatchObject({ flag: "check" });
    expect(cards.title?.flag).toBeNull();
    expect(requiredEmptyItems(Object.values(cards))).toEqual(["photos", "lead"]);
  });

  it("flags nothing for an optional item that is empty, and lists the guide as never on the public page", () => {
    const cards = byEntry(buildEditorCards(setup({}, { highlights: [], timeline: [] })));
    expect(cards.highlights).toMatchObject({ value: null, empty: "追加する", flag: null });
    expect(cards.timeline).toMatchObject({ value: null, flag: null });
    expect(cards.guide).toMatchObject({ value: null, note: "公開ページには出ません", flag: null, empty: "追加する" });
    expect(byEntry(buildEditorCards(setup({ owner: false }))).guide?.empty).toBe("まだありません");
    expect(byEntry(buildEditorCards(setup({ guide: { state: "filled", summary: "駅の改札前" } }))).guide?.value).toBe("駅の改札前");
    expect(byEntry(buildEditorCards(setup({ guide: { state: "loading", summary: "" } }))).guide?.value).toBe("読み込んでいます…");
  });

  it("leaves out the items a flag turns off: 販売プラン, 分類, 埋め込み", () => {
    const cards = buildEditorCards(setup({ saleAvailable: false, classification: { shown: false, hasValues: false }, embed: { enabled: false, available: false } }));
    expect(availableEditorItems(cards)).toHaveLength(19);
    expect(availableEditorItems(cards)).not.toContain("sales");
    expect(availableEditorItems(cards)).not.toContain("classification");
    expect(availableEditorItems(cards)).not.toContain("embed");
  });

  it("names the members chosen, or what to do when the OWNER has not chosen", () => {
    expect(byEntry(buildEditorCards(setup({ memberNames: ["鎌倉 太郎", "江ノ島 花子"] }))).members?.value).toBe("鎌倉 太郎・江ノ島 花子");
    expect(byEntry(buildEditorCards(setup())).members).toMatchObject({ value: null, empty: "メンバーを選ぶ" });
    expect(byEntry(buildEditorCards(setup({ membersEditable: false }))).members?.empty).toBe("メンバーを確認");
  });

  it("opens the first needed item when nothing is chosen, and the photos otherwise", () => {
    const needy = buildEditorCards(setup({ savedBlockers: ["MANUSCRIPT_REQUIRED", "PHOTOS_REQUIRED"] }, { lead: "" }, { media: [] }));
    expect(defaultEditorItem({ requiredEmpty: requiredEmptyItems(needy), available: availableEditorItems(needy) })).toBe("photos");
    const ready = buildEditorCards(setup());
    expect(defaultEditorItem({ requiredEmpty: requiredEmptyItems(ready), available: availableEditorItems(ready) })).toBe("photos");
  });
});

describe("公開条件から項目へ", () => {
  const context = { missingKeys: ["lead", "description"] as const, cancellationNeedsParty: false };
  it("sends a missing manuscript to the first item still empty, and marks every empty one", () => {
    expect(blockerItemFor("MANUSCRIPT_REQUIRED", context)).toBe("lead");
    expect(blockerItemFor("PHOTOS_REQUIRED", context)).toBe("photos");
    expect(blockerItemFor("CANCELLATION_TERMS_REQUIRED", { ...context, cancellationNeedsParty: true })).toBe("party");
    expect(blockerItemFor("CONNECT_NOT_READY", context)).toBeNull();
    for (const item of ["lead", "description"] as EditorItem[]) expect(itemRequired(item, ["MANUSCRIPT_REQUIRED"], context), item).toBe(true);
    expect(itemRequired("title", ["MANUSCRIPT_REQUIRED"], context)).toBe(false);
    expect(itemRequired("lead", [], context)).toBe(false);
  });

  it("writes a slot in a few words", () => {
    expect(offerSummary({ id: "o", localStartTime: "18:00", durationMinutes: 90, capacity: 4, recurrence: { kind: "DAILY" } })).toBe("毎日 18:00 から90分");
    expect(offerSummary({ id: "o", localStartTime: "10:30", durationMinutes: 180, capacity: 4, recurrence: { kind: "SELECTED_WEEKDAYS" } })).toBe("曜日指定 10:30 から3時間");
  });
});

describe("販売プランのカード（#891）", () => {
  const plan = (value: string) => ({ salesPlan: { current: { plan: value } } }) as unknown as Pick<Product, "salesPlan">;
  it("names the plan chosen, and has no value (so it says 「売り方を選ぶ」) while none is", () => {
    expect(salesPlanValue({ salesPlan: null, publicationBlockers: ["SELLER_REQUIRED"] })).toBeNull();
    expect(salesPlanValue({ salesPlan: null, publicationBlockers: ["SALES_PLAN_REQUIRED"] })).toBeNull();
    expect(salesPlanValue({ salesPlan: null, bookingBlockers: ["SUPPORT_CONSENT_REQUIRED"] })).toBeNull();
    // 前の契約で、理由が1つも無い：サーバーが売れると確かめたので、「売り方を選ぶ」とは言わない。
    expect(salesPlanValue({ salesPlan: null, publicationBlockers: ["SCHEDULE_REQUIRED"] })).toBe("前の契約のまま");
    expect(salesPlanValue(plan("NIHO_SUPPORT_15"))).toBe("NIHOサポート 15%");
    expect(salesPlanValue(plan("INDEPENDENT_10"))).toBe("独立販売 10%");
    expect(salesPlanValue(plan("SUPPORTED_15"))).toBe("選びました");
    const none = byEntry(buildEditorCards(setup({ savedBlockers: ["SELLER_REQUIRED"] }, {}, { salesPlan: null, publicationBlockers: ["SELLER_REQUIRED"] } as Partial<Product>)));
    expect(none.sales).toMatchObject({ value: null, empty: "売り方を選ぶ", flag: "empty" });
    const legacy = byEntry(buildEditorCards(setup({}, {}, { salesPlan: null, publicationBlockers: [] } as Partial<Product>)));
    expect(legacy.sales).toMatchObject({ value: "前の契約のまま", flag: null });
    const chosen = byEntry(buildEditorCards(setup({}, {}, { salesPlan: { current: { plan: "NIHO_SUPPORT_15" } } } as unknown as Partial<Product>)));
    expect(chosen.sales).toMatchObject({ value: "NIHOサポート 15%", flag: null });
  });
});
