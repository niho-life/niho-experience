import type { MapArea, MapCoordinate } from "@/components/MapboxLocationMap";
import { isManuscriptItem, MANUSCRIPT_FIELDS, type EditorForm, type EditorItem } from "./publication-editor-items";
import { withoutEmptyRows } from "./publication-language";
import { publicationFaqRows, type PublicationFaqRow } from "./publication-faq";
import { publicationTermsForm, type PublicationTermsForm } from "./publication-terms";

/*
 * 体験の編集（HostPublicationWorkspace）の型・定数・純粋な関数。画面の動きは変えず、2400行の本体から移しただけ (#841)。
 */
export type Status = "DRAFT" | "PUBLISHED" | "STOPPED" | "RESTART_REQUIRED" | "SUSPENDED";
export type SaleTerms = {
  offerPrices?: readonly { offerId: string; adultPriceYen: number }[] | null;
  childPricing: { priceYen: number; minAge: number; maxAge: number; adultRequired: boolean } | null;
  minimumParticipants: number;
  minimumChargeableParticipants: number;
  maxPartySize: number;
  cancellationPolicy: "FREE_UNTIL_24H" | "FREE_UNTIL_48H" | "NONE" | "CUSTOM";
  cancellationWindowMinutesBeforeStart: number | null;
  cancellationRefundBasisPoints: number;
  minimumAttendance: number | null;
  bookingQuestions: readonly unknown[];
  conditionsVersion: string | null;
  version: number;
  updatedAtUtc: string;
};
export type Media = { id: string; position: number; sourcePosition: number; placement: "GALLERY"; width: number; height: number; byteSize: number; altText: string; altTextJa: string; publicCredit: string | null; previewUrl: string };
export type Product = {
  id: string;
  version: string;
  status: Status;
  publicationNeedsUpdate: boolean;
  publicationBlockers: string[];
  /** The same reasons split in two (#705): what stops the public page, and what only stops bookings from opening. */
  pageBlockers?: string[];
  bookingBlockers?: string[];
  /** Bookings are actually being taken (a booking version, and not stopped or suspended). */
  bookingOpen?: boolean;
  acceptanceMode?: "INSTANT" | "APPROVAL";
  adminEnglishReview?: {
    reviewed: boolean;
    reviewedAtUtc: string | null;
    contentFingerprint: string;
    japaneseFingerprint: string | null;
    englishFingerprint: string | null;
  };
  draft: { slug: string; publicTitle: string; content: Record<string, unknown>; currency: "JPY"; unitAmount: number };
  sellerDisplayName: string | null;
  saleTerms: SaleTerms | null;
  salesPlan: {
    current: { revision: number; plan: "MANAGED_20" | "SUPPORTED_15" | "INDEPENDENT_10" | "NIHO_SUPPORT_15"; feeBasisPoints: 1000 | 1500 | 2000; agreementVersion: string; chargeMode?: "PLATFORM" | "CONNECT_DIRECT"; sellerParty?: "NIHO" | "PROVIDER"; acceptanceMode: "INSTANT" | "APPROVAL" };
    phase: "ACTIVE" | "EXPIRING_OLD_CHECKOUTS" | "RECONCILING";
    pending: { revision: number; plan: "SUPPORTED_15" | "INDEPENDENT_10" | "NIHO_SUPPORT_15"; feeBasisPoints: 1000 | 1500; agreementVersion: string; acceptanceMode: "INSTANT" | "APPROVAL" } | null;
    transitionCommandId: string | null;
    version: number;
  } | null;
  ownerSalesPlanAgreementVersion: string | null;
  /** 代理受領 (#725): present while the flag is on and the host has no seller profile. */
  agentSales?: import("./HostAgentSalesSection").AgentSalesOffer | null;
  independentSales?: import("./HostIndependentSalesSection").IndependentSalesOffer | null;
  /** 独立販売を選べる環境（flag が on）。`independentSales` が null でも true なら、自分の Stripe の登録から案内する（#891）。 */
  independentSalesAvailable?: boolean;
  /** NIHOサポート 15% (#507): present while the staging-only gate is on. */
  nihoSupportSales?: import("./HostNihoSupportSalesSection").NihoSupportSalesOffer | null;
  offers: { id: string; localStartTime: string; durationMinutes: number; capacity: number; recurrence: { kind: string; weekdays?: readonly string[] } }[];
  media: Media[];
};
export type ProductResponse = { product: Product; publicationConsentVersion?: string; managedSalesAvailable?: boolean };
export type TimelineItem = { time: string; title: string; text: string; photoIndex: number | null };
export type LocaleManuscript = { title: string; lead: string; description: string; language: string; highlights: string[]; included: string[]; notIncluded: string[]; knowBeforeYouGo: string[]; notSuitableFor: string[]; timeline: TimelineItem[]; faq?: PublicationFaqRow[] };

export const blankContent = {
  lead: "", description: "", facts: { language: "" }, highlights: [], included: [], notIncluded: [],
  knowBeforeYouGo: [], notSuitableFor: [], timeline: [], meetingOverview: null,
  meetingPointDisclosure: "AFTER_BOOKING", meetingPoint: null, publicMapPoint: null, publicMapArea: null,
};
export const blankJapanese: LocaleManuscript = { title: "", lead: "", description: "", language: "", highlights: [], included: [], notIncluded: [], knowBeforeYouGo: [], notSuitableFor: [], timeline: [] };
export const emptyTerms = publicationTermsForm(null, []);
export const STATUS_COPY: Record<Status, string> = { DRAFT: "下書き", PUBLISHED: "公開中", STOPPED: "停止中", RESTART_REQUIRED: "再公開が必要", SUSPENDED: "運営停止中" };

export function contentFrom(product: Product): Record<string, unknown> {
  return {
    ...blankContent, ...product.draft.content,
    facts: { ...blankContent.facts, ...(isRecord(product.draft.content.facts) ? product.draft.content.facts : {}) },
    ja: { ...blankJapanese, ...(isRecord(product.draft.content.ja) ? product.draft.content.ja : {}) },
    timeline: Array.isArray(product.draft.content.timeline) ? product.draft.content.timeline : [],
    translation: isRecord(product.draft.content.translation) ? product.draft.content.translation : { sourceFingerprint: null, confirmedSourceFingerprint: null },
  };
}
export function savedEditorForm(product: Product): EditorForm<Media> {
  return {
    slug: product.draft.slug, title: product.draft.publicTitle, unitAmount: String(product.draft.unitAmount),
    content: contentFrom(product), terms: publicationTermsForm(product.saleTerms, product.offers), media: product.media,
  };
}

export function hrefForPublishedDraft(product: Product) {
  if (product.status !== "PUBLISHED" || product.publicationNeedsUpdate) return null;
  return `${product.draft.content.japaneseOnly === true ? "/ja" : ""}/experiences/${encodeURIComponent(product.draft.slug)}`;
}

export function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
export function mapCoordinate(value: unknown): MapCoordinate | null {
  if (!isRecord(value) || typeof value.lat !== "number" || !Number.isFinite(value.lat) || typeof value.lng !== "number" || !Number.isFinite(value.lng)) return null;
  return value.lat < -90 || value.lat > 90 || value.lng < -180 || value.lng > 180 ? null : { lat: value.lat, lng: value.lng };
}
export function mapArea(value: unknown): MapArea | null {
  const point = mapCoordinate(value);
  if (!point || !isRecord(value) || !Number.isSafeInteger(value.radiusMeters) || Number(value.radiusMeters) < 50 || Number(value.radiusMeters) > 10_000) return null;
  return { ...point, radiusMeters: Number(value.radiusMeters) };
}
export function lines(value: unknown): string { return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").join("\n") : ""; }
/** The Japanese manuscript being edited: `content.ja`, or the draft `content.jaDraft` while the page is English-only. */
export function japaneseManuscript(content: Record<string, unknown>): LocaleManuscript {
  const stored = content.englishOnly === true ? content.jaDraft : content.ja;
  const source = isRecord(stored) ? stored : {};
  // FAQ is optional: no key unless rows exist, so a pre-FAQ manuscript keeps its exact shape and fingerprint.
  const faq = publicationFaqRows(source.faq);
  return {
    ...(faq.length ? { faq } : {}),
    title: typeof source.title === "string" ? source.title : "", lead: typeof source.lead === "string" ? source.lead : "",
    description: typeof source.description === "string" ? source.description : "", language: typeof source.language === "string" ? source.language : "",
    highlights: Array.isArray(source.highlights) ? source.highlights.filter((item): item is string => typeof item === "string") : [],
    included: Array.isArray(source.included) ? source.included.filter((item): item is string => typeof item === "string") : [],
    notIncluded: Array.isArray(source.notIncluded) ? source.notIncluded.filter((item): item is string => typeof item === "string") : [],
    knowBeforeYouGo: Array.isArray(source.knowBeforeYouGo) ? source.knowBeforeYouGo.filter((item): item is string => typeof item === "string") : [],
    notSuitableFor: Array.isArray(source.notSuitableFor) ? source.notSuitableFor.filter((item): item is string => typeof item === "string") : [],
    timeline: Array.isArray(source.timeline) ? source.timeline.filter((item): item is TimelineItem => isRecord(item)
      && typeof item.time === "string" && typeof item.title === "string" && typeof item.text === "string"
      && (item.photoIndex === null || Number.isSafeInteger(item.photoIndex))).map((item) => ({
        time: item.time, title: item.title, text: item.text, photoIndex: item.photoIndex as number | null,
      })) : [],
  };
}
export function timelineItems(value: unknown): TimelineItem[] {
  return Array.isArray(value) ? value.filter((item): item is TimelineItem => isRecord(item)
    && typeof item.time === "string" && typeof item.title === "string" && typeof item.text === "string"
    && (item.photoIndex === null || Number.isSafeInteger(item.photoIndex))).map((item) => ({
      time: item.time, title: item.title, text: item.text, photoIndex: item.photoIndex as number | null,
    })) : [];
}
export function mediaForm(items: readonly Media[]) {
  return items.map(({ id, altText, altTextJa, publicCredit }) => ({ id, altText, altTextJa, publicCredit }));
}
export function storedMedia(value: unknown, fallback: Media[]): Media[] {
  return Array.isArray(value) && value.every((item) => isRecord(item)
    && typeof item.id === "string" && item.placement === "GALLERY"
    && typeof item.altText === "string" && typeof item.altTextJa === "string") ? value as Media[] : fallback;
}
export function storedTerms(value: unknown, fallback: PublicationTermsForm): PublicationTermsForm {
  if (!isRecord(value)) return fallback;
  const restoredPrices = new Map((Array.isArray(value.offerPrices) ? value.offerPrices : []).filter(isRecord)
    .map((price) => [String(price.offerId ?? ""), typeof price.adultPriceYen === "string" ? price.adultPriceYen : ""]));
  return {
    ...fallback,
    ...value,
    offerPrices: fallback.offerPrices.map((price) => ({ ...price, adultPriceYen: restoredPrices.get(price.offerId) ?? price.adultPriceYen })),
  } as PublicationTermsForm;
}
export function base64UrlUtf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}
export function parseBaseline(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(value);
    return isRecord(parsed) ? parsed : null;
  } catch { return null; }
}

export function saveLocal(namespace: string, productId: string, form: unknown) {
  try { window.sessionStorage.setItem(`${namespace}:${productId}`, JSON.stringify(form)); } catch { /* Storage may be disabled; live component state still protects input. */ }
}
export function clearLocal(namespace: string, productId: string) { try { window.sessionStorage.removeItem(`${namespace}:${productId}`); } catch { /* Best effort. */ } }

export const ROW_KEYS = ["highlights", "included", "notIncluded", "knowBeforeYouGo", "notSuitableFor"] as const;
/** The draft content as saved: the rows of both languages without the empty ones the host left while typing. */
export function withoutEmptyRowsIn(source: Record<string, unknown>, item?: EditorItem): Record<string, unknown> {
  const clean = (record: Record<string, unknown>) => {
    const next: Record<string, unknown> = { ...record };
    const keys = item && isManuscriptItem(item) ? ROW_KEYS.filter((key) => (MANUSCRIPT_FIELDS[item] as readonly string[]).includes(key)) : item ? [] : ROW_KEYS;
    for (const key of keys) {
      const rows = next[key];
      if (Array.isArray(rows)) next[key] = withoutEmptyRows(rows.filter((row): row is string => typeof row === "string"));
    }
    return next;
  };
  const next = clean(source);
  if (isRecord(next.ja)) next.ja = clean(next.ja);
  if (isRecord(next.jaDraft)) next.jaDraft = clean(next.jaDraft);
  return next;
}
export function stringRows(value: unknown): string[] { return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []; }

export function offerLabel(offer: Product["offers"][number]): string {
  const recurrence = offer.recurrence.kind === "DAILY" ? "毎日"
    : offer.recurrence.kind === "WEEKENDS" ? "土日"
      : offer.recurrence.kind === "SELECTED_WEEKDAYS" ? "曜日指定" : "毎週";
  return `${offer.localStartTime}開始・${offer.durationMinutes}分・定員${offer.capacity}人（${recurrence}）`;
}
