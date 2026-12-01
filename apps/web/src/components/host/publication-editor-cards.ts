import { EDITOR_ITEMS, type EditorForm, type EditorItem } from "./publication-editor-items";
import type { EditorEntry } from "./publication-editor-layout";
import { itemFlag, type ItemFlag } from "./publication-item-state";
import { publicationEnglishTitle, type PublicationListing } from "./publication-language";
import { publicationFaqRows } from "./publication-faq";
import type { PublicationTermsForm } from "./publication-terms";
import { publicationBlockerDestination } from "./publication-workflow";
import { isRecord, japaneseManuscript, mapArea, mapCoordinate, stringRows, timelineItems, type Media, type Product } from "./publication-workspace-model";

/*
 * 体験の編集の左の一覧の、1項目1カード（#841）。題と今の値（2行まで）、公開に必要で未入力なら「未入力」、確認が要る項目は「確認」を文字で。
 * 値は文字だけ（写真だけ重ねた写真で見せる）。React を使わない純粋な関数なので、何が出るかを単体で確かめられる。
 */

export interface ExperienceEditorCard {
  /** An item, or 開催日 (the row that goes to the calendar). */
  readonly entry: EditorEntry;
  readonly label: string;
  /** The saved value in a line or two; null when there is none. */
  readonly value: string | null;
  /** What to say while there is no value. */
  readonly empty: string;
  /** A second muted line (集合案内: 公開ページには出ません). */
  readonly note?: string;
  readonly flag: ItemFlag | null;
  /** 写真: the first photos, overlapped. */
  readonly photos?: readonly string[];
  /** 開催日: where it goes. */
  readonly href?: string;
}

export type ManuscriptKey = "title" | "lead" | "description" | "language";

/** The English and the Japanese manuscript as written now (the draft), in the shape the editor and the checks read. */
export function draftManuscripts(content: Record<string, unknown>, title: string) {
  const japanese = japaneseManuscript(content);
  const english = {
    title: publicationEnglishTitle(content, title),
    lead: typeof content.lead === "string" ? content.lead : "",
    description: typeof content.description === "string" ? content.description : "",
    language: isRecord(content.facts) && typeof content.facts.language === "string" ? content.facts.language : "",
    highlights: stringRows(content.highlights),
    included: stringRows(content.included),
    notIncluded: stringRows(content.notIncluded),
    knowBeforeYouGo: stringRows(content.knowBeforeYouGo),
    notSuitableFor: stringRows(content.notSuitableFor),
  };
  return { english, japanese };
}

/** Which of 題名・紹介・説明・当日の言語 a language the page lists still lacks (the first of them is where 「原稿」 sends the host). */
export function missingManuscriptKeys(listing: PublicationListing, english: Record<ManuscriptKey, string>, japanese: Record<ManuscriptKey, string>): ManuscriptKey[] {
  return (["title", "lead", "description", "language"] as const).filter((key) => (listing.en && !english[key].trim()) || (listing.ja && !japanese[key].trim()));
}

export interface BlockerContext {
  readonly missingKeys: readonly ManuscriptKey[];
  /** The first cancellation entry needs the party size first (no sale terms yet and a policy chosen). */
  readonly cancellationNeedsParty: boolean;
}

export function blockerDestinationFor(code: string, context: BlockerContext) {
  return publicationBlockerDestination(code, { manuscript: context.missingKeys[0], firstCancellationNeedsParty: context.cancellationNeedsParty });
}

/** The editor item that fixes a saved publication reason, or null when it is fixed elsewhere (the calendar, settings, the payout account). */
export function blockerItemFor(code: string, context: BlockerContext): EditorItem | null {
  const target = blockerDestinationFor(code, context);
  return target?.kind === "item" ? target.item : null;
}

/** Whether a saved reason asks for this item (a missing manuscript asks for the ones that are empty). */
export function itemRequired(item: EditorItem, savedBlockers: readonly string[], context: BlockerContext): boolean {
  return savedBlockers.some((code) => blockerItemFor(code, context) === item)
    || (savedBlockers.includes("MANUSCRIPT_REQUIRED") && context.missingKeys.some((key) => key === item));
}

const CANCELLATION_LABEL: Record<PublicationTermsForm["cancellationPolicy"], string> = {
  "": "", NONE: "返金なし", FREE_UNTIL_24H: "開始24時間前まで無料", FREE_UNTIL_48H: "開始48時間前まで無料", CUSTOM: "期限と返金割合を設定済み",
};

const SALES_PLAN_NAME: Readonly<Record<string, string>> = { NIHO_SUPPORT_15: "NIHOサポート 15%", INDEPENDENT_10: "独立販売 10%" };

const PLAN_REASONS = ["SALES_PLAN_REQUIRED", "SELLER_REQUIRED", "SUPPORT_CONSENT_REQUIRED", "FEE_SETTINGS_REQUIRED"];

/**
 * 販売プランのカードの値：選んだ売り方の名前。前の契約の名前は言わず「選びました」。選んでいなければ null（「売り方を選ぶ」を出す）。
 * ただし、前の契約（販売プランが無い）で、売り方・サポート・手数料の理由が1つも無い体験は、サーバーが売れると確かめたもの：「前の契約のまま」。
 */
export function salesPlanValue(product: Pick<Product, "salesPlan"> & Partial<Pick<Product, "publicationBlockers" | "pageBlockers" | "bookingBlockers">>): string | null {
  const plan = product.salesPlan;
  if (plan) return SALES_PLAN_NAME[plan.current.plan ?? ""] ?? "選びました";
  const reasons = [...(product.publicationBlockers ?? []), ...(product.pageBlockers ?? []), ...(product.bookingBlockers ?? [])];
  return reasons.some((code) => PLAN_REASONS.includes(code)) ? null : "前の契約のまま";
}

const RECURRENCE_WORD: Record<string, string> = { DAILY: "毎日", WEEKENDS: "土日", SELECTED_WEEKDAYS: "曜日指定" };

/** 「土日 18:00 から2時間」 — one slot in a few words. */
export function offerSummary(offer: Product["offers"][number]): string {
  const duration = offer.durationMinutes % 60 === 0 ? `${offer.durationMinutes / 60}時間` : `${offer.durationMinutes}分`;
  return `${RECURRENCE_WORD[offer.recurrence.kind] ?? "毎週"} ${offer.localStartTime} から${duration}`;
}

export interface EditorCardInput {
  readonly product: Product;
  readonly saved: EditorForm<Media>;
  readonly locale: "en" | "ja";
  readonly listing: PublicationListing;
  readonly savedBlockers: readonly string[];
  readonly blockerContext: BlockerContext;
  /** The terms the page is edited against (what is saved, or the first entry kept in the browser). */
  readonly scheduledTerms: PublicationTermsForm;
  readonly memberNames: readonly string[];
  /** The host's members can be chosen here (OWNER). */
  readonly membersEditable: boolean;
  readonly guide: { readonly state: "loading" | "error" | "empty" | "filled"; readonly summary: string };
  readonly owner: boolean;
  readonly saleAvailable: boolean;
  readonly classification: { readonly shown: boolean; readonly hasValues: boolean };
  readonly embed: { readonly enabled: boolean; readonly available: boolean };
  readonly calendarHref: string;
}

const count = (rows: readonly unknown[]) => (rows.length ? `${rows.length}つ` : null);

/** Every card of the screen, in no particular order (the layout sorts them into groups). */
export function buildEditorCards(input: EditorCardInput): ExperienceEditorCard[] {
  const { product, saved, locale, listing, savedBlockers, blockerContext: context, scheduledTerms } = input;
  const content = saved.content;
  const japanese = japaneseManuscript(content);
  const shown = locale === "ja" ? { ...japanese, faq: japanese.faq ?? [] } : {
    title: publicationEnglishTitle(content, saved.title),
    lead: typeof content.lead === "string" ? content.lead : "",
    description: typeof content.description === "string" ? content.description : "",
    language: isRecord(content.facts) && typeof content.facts.language === "string" ? content.facts.language : "",
    highlights: stringRows(content.highlights), included: stringRows(content.included), notIncluded: stringRows(content.notIncluded),
    knowBeforeYouGo: stringRows(content.knowBeforeYouGo), notSuitableFor: stringRows(content.notSuitableFor),
    timeline: timelineItems(content.timeline), faq: publicationFaqRows(content.faq),
  };
  const mapPublic = content.meetingPointDisclosure === "PUBLIC";
  const placed = !!(mapCoordinate(content.publicMapPoint) || mapArea(content.publicMapArea) || content.meetingOverview);
  const overview = locale === "en" && typeof content.meetingOverview === "string" ? content.meetingOverview : "";
  const adult = product.draft.unitAmount === 0 ? "大人1人 無料" : `大人1人 ¥${product.draft.unitAmount.toLocaleString("ja-JP")}`;
  const child = scheduledTerms.childPricingEnabled && scheduledTerms.childPriceYen !== "" ? ` ・ 子ども ¥${Number(scheduledTerms.childPriceYen).toLocaleString("ja-JP")}` : "";
  const questions = product.saleTerms?.bookingQuestions.length ?? 0;

  const make = (item: EditorItem, value: string | null, empty: string, extra: Partial<ExperienceEditorCard> = {}): ExperienceEditorCard => {
    const text = value !== null && value.trim() === "" ? null : value;
    return { entry: item, label: EDITOR_ITEMS[item].label, value: text, empty, flag: itemFlag({ required: itemRequired(item, savedBlockers, context), empty: text === null }), ...extra };
  };

  const guideValue = input.guide.state === "loading" ? "読み込んでいます…" : input.guide.state === "error" ? "読み込めませんでした" : input.guide.state === "filled" ? input.guide.summary : null;
  const cards: ExperienceEditorCard[] = [
    make("photos", saved.media.length ? `${saved.media.length}枚` : null, "写真を追加", { photos: saved.media.slice(0, 3).map((photo) => photo.previewUrl) }),
    make("title", shown.title, "体験名を書く"),
    make("lead", shown.lead, "ひとこと紹介を書く"),
    make("description", shown.description, "詳しい説明を書く"),
    make("highlights", count(shown.highlights), "追加する"),
    make("members", input.memberNames.length ? input.memberNames.join("・") : null, input.membersEditable ? "メンバーを選ぶ" : "メンバーを確認"),
    make("timeline", count(shown.timeline), "追加する"),
    make("included", shown.included.length ? shown.included.join("・") : shown.notIncluded.length ? `含まれないもの ${shown.notIncluded.length}つ` : null, "追加する"),
    make("meeting", placed ? [overview, mapPublic ? "予約前から公開" : "予約が確定してから案内"].filter(Boolean).join("・") : null, "集合場所を設定"),
    make("guide", guideValue, input.owner ? "追加する" : "まだありません", { note: "公開ページには出ません", ...(input.guide.state === "loading" || input.guide.state === "error" ? { flag: null } : {}) }),
    make("language", shown.language, "当日の言語を入力"),
    make("notes", count([...shown.knowBeforeYouGo, ...shown.notSuitableFor]), "追加する"),
    make("faq", count(shown.faq ?? []), "追加する"),
    make("price", `${adult}${child}`, "料金を入力"),
    make("party", scheduledTerms.minimumParticipants && scheduledTerms.maxPartySize ? `${scheduledTerms.minimumParticipants}〜${scheduledTerms.maxPartySize}人` : null, "人数を設定"),
    make("cancellation", CANCELLATION_LABEL[scheduledTerms.cancellationPolicy], "取消条件を選ぶ"),
    make("questions", questions ? `${questions}件` : "なし", ""),
    ...(input.saleAvailable ? [make("sales", salesPlanValue(product), "売り方を選ぶ")] : []),
    make("listing", [listing.en ? "英語" : null, listing.ja ? "日本語" : null].filter(Boolean).join("・"), ""),
    make("address", `${content.japaneseOnly === true ? "/ja" : ""}/experiences/${saved.slug}`, "アドレスを入力"),
    ...(input.classification.shown ? [make("classification", input.classification.hasValues ? "カテゴリー・エリアなど" : null, "分類を設定")] : []),
    ...(input.embed.enabled ? [make("embed", input.embed.available ? "埋め込みコード" : null, "埋め込みを確認")] : []),
  ];
  const slots = product.offers.map(offerSummary);
  const slotValue = slots.length ? (slots.length > 1 ? `${slots[0]} ほか${slots.length - 1}件` : slots[0]!) : null;
  cards.push({
    entry: "schedule", label: "開催日", value: slotValue, empty: "開催日を追加する", href: input.calendarHref,
    flag: itemFlag({ required: savedBlockers.includes("SCHEDULE_REQUIRED"), empty: slotValue === null }),
  });
  return cards;
}

/** Items the screen shows right now (those with a card). */
export function availableEditorItems(cards: readonly ExperienceEditorCard[]): EditorItem[] {
  return cards.flatMap((card) => (card.entry === "schedule" ? [] : [card.entry]));
}

/** The items a page needs and has not got yet (flag 「未入力」). */
export function requiredEmptyItems(cards: readonly ExperienceEditorCard[]): EditorItem[] {
  return cards.flatMap((card) => (card.entry !== "schedule" && card.flag === "empty" ? [card.entry] : []));
}
