"use client";

import Link from "next/link";
import { ProductMemberSelection, useProductMemberSelection } from "./ProductMemberSelection";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HOST_SURFACE, consoleButtonClass } from "./host-ui";
import { MapboxLocationMap, type MapArea, type MapCoordinate } from "@/components/MapboxLocationMap";
import { HostPageBody, PageHead } from "./ui";
import { HostIcon } from "./HostIcon";
import { HostPublishProgress, progressProductsFrom } from "./HostPublishProgress";
import { HostAgentSalesSection } from "./HostAgentSalesSection";
import { HostIndependentSalesSection } from "./HostIndependentSalesSection";
import { HostNihoSupportSalesSection } from "./HostNihoSupportSalesSection";
import { HostSharedPhotoOffer } from "./HostSharedPhoto";
import { HostConfirmDialog } from "./HostConfirmDialog";
import { HostErrorMessage } from "./HostProviderRequired";
import { withProvider } from "@/lib/host/routes";
import { PROVIDER_REQUIRED_CODE, PROVIDER_REQUIRED_MESSAGE, hostApiPath } from "@/lib/host/api-path";
import {
  asPublicationPrice,
  publicationTermsForm,
  publicationTermsPayload,
  withBlankOfferPricesFilled,
  type PublicationTermsForm,
} from "./publication-terms";
import { publicationBlockerDestination, publicationCanPublish } from "./publication-workflow";
import { HostExperienceEditorLayout, HostExperienceItemEditor, type ExperienceEditorCard } from "./HostExperienceEditorLayout";
import { copyEditorItem, EDITOR_ITEMS, editorItems, isEditorItemChanged, isManuscriptItem, isTermsItem, MANUSCRIPT_FIELDS, reapplyEditorItems, withoutPhotoReferences, type EditorForm, type EditorItem, type EditorSection } from "./publication-editor-items";
import { useExperienceEditorNavigation } from "./use-experience-editor-navigation";
import "./host-experience-editor.css";
import { PUBLICATION_ACTION_NOTICE, PUBLICATION_ACTION_PATH, publicationConfirmCopy, publicationStages, publicationStatusLabel, splitBlockers, type PublicationAction } from "./publication-stages";
import { canonicalPublicationJson as canonicalJson, confirmPublicationEnglish, englishIsConfirmed, englishPublicationManuscript, liveEnglishStaleNote, publicationManuscriptFingerprint } from "./publication-confirmation";
import { photoRightsConfirmed, type PhotoRightsConfirmation } from "./photo-rights";
import { HostBookingLinkCopy } from "./HostBookingLinkCopy";
import { HostBookingGuideFields, useHostBookingGuide } from "./HostBookingGuides";
import { HostGuestChangeSetting } from "./HostGuestChangeSetting";
import { providerBookingLinkAvailable } from "@/lib/provider-booking-link";
import { EMBED_JAPANESE_ONLY, EMBED_NOT_PUBLISHED, embedIntro } from "@/host/embed-copy";
import { ProductClassificationFields, useProductClassification } from "./ProductClassificationPanel";
import { HostInfoTip } from "./HostInfoTip";
import { EDITOR_INPUT, EditorCheckList, EditorChoice, EditorDialog, EditorField, EditorRows, EditorSubheading, EditorSwitch, EditorUnitField } from "./HostEditorParts";
import { BLANK_JAPANESE_MANUSCRIPT, fillUnlistedAlt, languageSyncFollower, languageSyncOutOfSync, manuscriptHasContent, publicationEnglishTitle, publicationListing, readLanguageSync, savedLanguageSync, withLanguageSync, withPublicationListing, withoutEmptyRows, type PublicationListing } from "./publication-language";
import { publicationSlugFromTitle, publicationSlugRetry } from "./publication-slug";
import { PUBLICATION_FAQ_LIMITS, publicationContentFaqProblem, publicationFaqProblem, publicationFaqRows, withPublicationFaq, type PublicationFaqRow } from "./publication-faq";

type Status = "DRAFT" | "PUBLISHED" | "STOPPED" | "RESTART_REQUIRED" | "SUSPENDED";
type SaleTerms = {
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
type Media = { id: string; position: number; sourcePosition: number; placement: "GALLERY"; width: number; height: number; byteSize: number; altText: string; altTextJa: string; publicCredit: string | null; previewUrl: string };
type Product = {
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
  /** NIHOサポート 15% (#507): present while the staging-only gate is on. */
  nihoSupportSales?: import("./HostNihoSupportSalesSection").NihoSupportSalesOffer | null;
  offers: { id: string; localStartTime: string; durationMinutes: number; capacity: number; recurrence: { kind: string; weekdays?: readonly string[] } }[];
  media: Media[];
};
type ProductResponse = { product: Product; publicationConsentVersion?: string; managedSalesAvailable?: boolean };
type TimelineItem = { time: string; title: string; text: string; photoIndex: number | null };
type LocaleManuscript = { title: string; lead: string; description: string; language: string; highlights: string[]; included: string[]; notIncluded: string[]; knowBeforeYouGo: string[]; notSuitableFor: string[]; timeline: TimelineItem[]; faq?: PublicationFaqRow[] };
type Props = {
  membersProviderId?: string;
  /**
   * The host this screen is for (#709). Sent as `?providerId=` on every host API call (lib/host/api-path.ts), so an owner of two
   * or more hosts never gets 409. Not set in admin-draft (the admin API names the provider in its path).
   */
  providerId?: string | null;
  productId?: string;
  create?: boolean;
  owner?: boolean;
  paymentConsentHref?: string;
  /** The button to the payment consent: NIHO's page by default; 設定 › 受取口座 with Experience host accounts. */
  paymentConsentLabel?: string;
  mode?: "host" | "admin-draft";
  apiBase?: string;
  experiencesBase?: string;
  createHref?: string;
  /** 予約リンクをコピー (#531): the public site's origin the copied link points to; without it the button is not shown. */
  publicSiteOrigin?: string;
  /** 自分のサイトに貼る (#638): EXPERIENCE_EMBED_ENABLED, read on the server. Off by default and never in admin-draft. */
  embedEnabled?: boolean;
  /** A provider selection fallback is visible on every top-level screen. */
  pageNotice?: string;
};

const blankContent = {
  lead: "", description: "", facts: { language: "" }, highlights: [], included: [], notIncluded: [],
  knowBeforeYouGo: [], notSuitableFor: [], timeline: [], meetingOverview: null,
  meetingPointDisclosure: "AFTER_BOOKING", meetingPoint: null, publicMapPoint: null, publicMapArea: null,
};
const blankJapanese: LocaleManuscript = { title: "", lead: "", description: "", language: "", highlights: [], included: [], notIncluded: [], knowBeforeYouGo: [], notSuitableFor: [], timeline: [] };
const emptyTerms = publicationTermsForm(null, []);
const STATUS_COPY: Record<Status, string> = { DRAFT: "下書き", PUBLISHED: "公開中", STOPPED: "停止中", RESTART_REQUIRED: "再公開が必要", SUSPENDED: "運営停止中" };
const readError: Record<string, string> = {
  [PROVIDER_REQUIRED_CODE]: PROVIDER_REQUIRED_MESSAGE,
  SESSION_ENDED: "ログイン状態が切れました。入力はこのブラウザーに保持しています。再ログインして再読み込みしてください。",
  SESSION_REFRESH_REQUIRED: "ログイン状態を更新できませんでした。入力を保持しました。再読み込みしてください。",
  FORBIDDEN: "この商品を操作する権限がありません。入力は保持しています。",
  SELLER_SETUP_REQUIRED: "販売者または受取口座の設定を完了してから商品を保存してください。入力は保持しています。",
  SELLER_PROFILE_AMBIGUOUS: "販売者の選択が必要です。NIHO側の本人情報を確認してください。入力は保持しています。",
  OPERATIONS_SUSPENDED: "運営がこの商品の販売を停止しています。運営停止は本人の操作では解除できません。入力は保持しています。",
  PUBLICATION_BLOCKED: "公開条件を満たしていません。必要項目と開催枠を確認してください。",
  VERSION_CONFLICT: "別の更新が先に保存されました。最新状態を確認できます。入力は保持しています。",
  UNAVAILABLE: "保存結果を確認できませんでした。入力は保持しています。最新状態を読み直してから続けてください。",
  TRANSLATION_UNAVAILABLE: "英語案を作成できませんでした。入力はそのまま保持しています。",
  PAYOUT_CHECK_UNAVAILABLE: "Stripeで販売者の受取口座を確認できませんでした。時間をおいて再度お試しください。",
  READINESS_UNAVAILABLE: "Stripeの状態を確認できませんでした。時間をおいて再度お試しください。",
  SELLER_EXISTS: "販売者プロフィールがあるホストは、この選択はできません。",
  CONNECT_NOT_READY: "自分の Stripe アカウントの状態を確認できませんでした。設定の受取口座を確認してください。",
  DIRECT_SELLER_REQUIRED: "独立 10% に切り替えるには、自分の Standard Stripe アカウントを販売用として登録してください。",
  LEGACY_BOOKING_HOLD: "旧条件の決済を確認中です。確認が終わってからプランを変更してください。",
  BOOKINGS_MUST_BE_STOPPED: "販売プランを変える前に、予約受付を停止してください。",
  APPROVAL_REQUESTS_PENDING: "決済リンクをまだ送っていない申込があります。事務局が申込への対応を終えてから変更してください。",
  PLAN_NOT_AVAILABLE: "この販売プランは現在選べません。ページを読み込み直し、「独立 10%」か「NIHOサポート 15%」を選んでください。",
  SELLER_MISMATCH: "この体験の販売者が、登録した販売者と一致しません。",
  SELLER_DISCLOSURE_REQUIRED: "先に「販売者表示」で、特定商取引法に基づく表記を保存してください。",
  CONSENT_OUTDATED: "同意の内容が更新されました。ページを読み込み直して、もう一度ご確認ください。",
  CONSENT_REQUIRED: "同意にチェックを入れてください。",
};

const BLOCKER_COPY: Record<string, string> = {
  ACCOUNT_NOT_USABLE: "ログインしているアカウントが利用できる状態か確認してください。",
  CANCELLATION_TERMS_REQUIRED: "取消期限と返金割合を入力してください。",
  AGENT_CONSENT_REQUIRED: "「サポート 15%（NIHO が代金を受け取る）」への同意を、もう一度確認してください。",
  NIHO_SUPPORT_CONSENT_REQUIRED: "「NIHOサポート 15%」への同意を、もう一度確認してください。",
  SELLER_DISCLOSURE_REQUIRED: "「販売者表示」の保存が必要です。保存した名前と体験の販売者名が一致しているか確認してください。",
  CONNECT_NOT_READY: "販売者の受取口座を確認してください。",
  CONSENT_OUTDATED: "掲載条件が更新されました。最新の条件を確認して公開してください。",
  FEE_SETTINGS_REQUIRED: "運営側の手数料設定が完了するまで公開できません。",
  SUPPORT_CONSENT_REQUIRED: "NIHOサポートの利用範囲と合計手数料を確認し、現在の条件に同意してください。",
  MANUSCRIPT_REQUIRED: "日本語原稿と確認済みの英語原稿を完成させてください（日本語のみで公開する場合は、日本語原稿を完成させてください）。",
  NOTIFICATION_ADDRESS_REQUIRED: "設定の通知で、連絡用メールアドレスを確認してください。確認のメールのリンクを開くと、公開できます。",
  OPERATIONS_SUSPENDED: "運営停止中のため再開できません。",
  PROVIDER_SUSPENDED: "運営がこのホストの公開と受付を止めています。運営が解除するまで、公開も再開もできません。",
  OWNER_NOT_CURRENT: "最新のOWNER権限を確認できません。ログインし直してください。",
  PAYMENT_REUSE_CONSENT_REQUIRED: "受取口座で売上を受け取ることへの同意を確認してください。",
  PHOTOS_REQUIRED: "商品写真を追加し、日本語と英語の説明を入力してください。",
  PRICE_REQUIRED: "有効な商品価格を入力してください。",
  PUBLIC_CONTENT_INVALID: "公開原稿の入力内容を確認してください。",
  READINESS_EXPIRED: "販売者と受取口座の確認が期限切れです。販売者本人がHost画面で最新状態を確認した後、再度読み込んでください。",
  READINESS_MISSING: "販売者の最新状態を確認できません。販売者本人がHost画面で最新状態を確認した後、再度読み込んでください。",
  SCHEDULE_REQUIRED: "販売できる開催枠をカレンダーに追加してください。",
  SELLER_MISMATCH: "販売者情報と受取口座が、登録されている販売者と一致しません。",
  SELLER_REQUIRED: "予約を受けるには、受取口座の登録が必要です。",
  SALES_PLAN_REQUIRED: "「料金・予約」で、「独立 10%（自分の Stripe で販売）」を選んでください。",
  SLUG_IN_USE: "この公開URLはすでに使われています。別のURLを入力してください。",
};

function apiErrorMessage(body: unknown, status: number): string {
  const error = typeof body === "object" && body !== null && "error" in body ? (body as { error?: unknown }).error : null;
  const code = typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : "";
  if (code === "PUBLICATION_BLOCKED" && typeof error === "object" && error !== null && "blockers" in error && Array.isArray((error as { blockers: unknown }).blockers)) {
    const blockers = ((error as { blockers: unknown[] }).blockers).filter((item): item is string => typeof item === "string");
    const details = blockers.map((item) => BLOCKER_COPY[item]).filter(Boolean);
    if (details.length) return details.join(" ");
  }
  return readError[code] ?? (status === 404 ? "商品が見つかりません。" : "処理できませんでした。入力を保持しています。時間をおいて再試行してください。");
}
function writeOutcomeNeedsReconciliation(status: number): boolean {
  return status === 408 || status === 409 || status >= 500;
}

function contentFrom(product: Product): Record<string, unknown> {
  return {
    ...blankContent, ...product.draft.content,
    facts: { ...blankContent.facts, ...(isRecord(product.draft.content.facts) ? product.draft.content.facts : {}) },
    ja: { ...blankJapanese, ...(isRecord(product.draft.content.ja) ? product.draft.content.ja : {}) },
    timeline: Array.isArray(product.draft.content.timeline) ? product.draft.content.timeline : [],
    translation: isRecord(product.draft.content.translation) ? product.draft.content.translation : { sourceFingerprint: null, confirmedSourceFingerprint: null },
  };
}
function savedEditorForm(product: Product): EditorForm<Media> {
  return {
    slug: product.draft.slug, title: product.draft.publicTitle, unitAmount: String(product.draft.unitAmount),
    content: contentFrom(product), terms: publicationTermsForm(product.saleTerms, product.offers), media: product.media,
  };
}

function hrefForPublishedDraft(product: Product) {
  if (product.status !== "PUBLISHED" || product.publicationNeedsUpdate) return null;
  return `${product.draft.content.japaneseOnly === true ? "/ja" : ""}/experiences/${encodeURIComponent(product.draft.slug)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function mapCoordinate(value: unknown): MapCoordinate | null {
  if (!isRecord(value) || typeof value.lat !== "number" || !Number.isFinite(value.lat) || typeof value.lng !== "number" || !Number.isFinite(value.lng)) return null;
  return value.lat < -90 || value.lat > 90 || value.lng < -180 || value.lng > 180 ? null : { lat: value.lat, lng: value.lng };
}
function mapArea(value: unknown): MapArea | null {
  const point = mapCoordinate(value);
  if (!point || !isRecord(value) || !Number.isSafeInteger(value.radiusMeters) || Number(value.radiusMeters) < 50 || Number(value.radiusMeters) > 10_000) return null;
  return { ...point, radiusMeters: Number(value.radiusMeters) };
}
function lines(value: unknown): string { return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").join("\n") : ""; }
/** The Japanese manuscript being edited: `content.ja`, or the draft `content.jaDraft` while the page is English-only. */
function japaneseManuscript(content: Record<string, unknown>): LocaleManuscript {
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
function timelineItems(value: unknown): TimelineItem[] {
  return Array.isArray(value) ? value.filter((item): item is TimelineItem => isRecord(item)
    && typeof item.time === "string" && typeof item.title === "string" && typeof item.text === "string"
    && (item.photoIndex === null || Number.isSafeInteger(item.photoIndex))).map((item) => ({
      time: item.time, title: item.title, text: item.text, photoIndex: item.photoIndex as number | null,
    })) : [];
}
function mediaForm(items: readonly Media[]) {
  return items.map(({ id, altText, altTextJa, publicCredit }) => ({ id, altText, altTextJa, publicCredit }));
}
function storedMedia(value: unknown, fallback: Media[]): Media[] {
  return Array.isArray(value) && value.every((item) => isRecord(item)
    && typeof item.id === "string" && item.placement === "GALLERY"
    && typeof item.altText === "string" && typeof item.altTextJa === "string") ? value as Media[] : fallback;
}
function storedTerms(value: unknown, fallback: PublicationTermsForm): PublicationTermsForm {
  if (!isRecord(value)) return fallback;
  const restoredPrices = new Map((Array.isArray(value.offerPrices) ? value.offerPrices : []).filter(isRecord)
    .map((price) => [String(price.offerId ?? ""), typeof price.adultPriceYen === "string" ? price.adultPriceYen : ""]));
  return {
    ...fallback,
    ...value,
    offerPrices: fallback.offerPrices.map((price) => ({ ...price, adultPriceYen: restoredPrices.get(price.offerId) ?? price.adultPriceYen })),
  } as PublicationTermsForm;
}
function base64UrlUtf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}
function parseBaseline(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(value);
    return isRecord(parsed) ? parsed : null;
  } catch { return null; }
}

function saveLocal(namespace: string, productId: string, form: unknown) {
  try { window.sessionStorage.setItem(`${namespace}:${productId}`, JSON.stringify(form)); } catch { /* Storage may be disabled; live component state still protects input. */ }
}
function clearLocal(namespace: string, productId: string) { try { window.sessionStorage.removeItem(`${namespace}:${productId}`); } catch { /* Best effort. */ } }

const ROW_KEYS = ["highlights", "included", "notIncluded", "knowBeforeYouGo", "notSuitableFor"] as const;
/** The draft content as saved: the rows of both languages without the empty ones the host left while typing. */
function withoutEmptyRowsIn(source: Record<string, unknown>, item?: EditorItem): Record<string, unknown> {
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
function stringRows(value: unknown): string[] { return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []; }

function offerLabel(offer: Product["offers"][number]): string {
  const recurrence = offer.recurrence.kind === "DAILY" ? "毎日"
    : offer.recurrence.kind === "WEEKENDS" ? "土日"
      : offer.recurrence.kind === "SELECTED_WEEKDAYS" ? "曜日指定" : "毎週";
  return `${offer.localStartTime}開始・${offer.durationMinutes}分・定員${offer.capacity}人（${recurrence}）`;
}

function Field({ label, value, onChange, onBlur, multiline = false, rows = 3, placeholder }: { label: string; value: string; onChange: (value: string) => void; onBlur?: () => void; multiline?: boolean; rows?: number; placeholder?: string }) {
  const common = "mt-1 w-full rounded-xl border border-line bg-white px-3 py-2 text-ink outline-none focus-visible:border-moss focus-visible:ring-2 focus-visible:ring-moss/20";
  return <label className="block text-sm font-bold text-ink-soft">{label}{multiline ? <textarea value={value} onChange={(event) => onChange(event.target.value)} onBlur={onBlur} rows={rows} placeholder={placeholder} className={`${common} resize-y font-normal`} /> : <input value={value} onChange={(event) => onChange(event.target.value)} onBlur={onBlur} placeholder={placeholder} className={`${common} font-normal`} />}</label>;
}

function ParticipantField({ label, value, onChange, min = 1, max }: {
  label: string; value: string; onChange: (value: string) => void; min?: number; max: number;
}) {
  const numeric = Number(value);
  const current = Number.isSafeInteger(numeric) ? numeric : 0;
  return <div className="flex min-h-16 flex-wrap items-center justify-between gap-2 border-b border-line py-2">
    <span className="text-sm font-semibold">{label}</span>
    <div className="flex items-center gap-1.5">
      <button type="button" aria-label={`${label}を減らす`} disabled={!value || current < min} className={consoleButtonClass("secondary", "sm", "size-11 rounded-full")}
        onClick={() => onChange(current <= min ? "" : String(current - 1))}>−</button>
      <input aria-label={label} inputMode="numeric" value={value} onChange={(event) => onChange(event.target.value)}
        className="w-16 min-h-11 rounded-lg border border-line text-center text-base tabular-nums focus-visible:outline-moss" />
      <button type="button" aria-label={`${label}を増やす`} disabled={current >= max} className={consoleButtonClass("secondary", "sm", "size-11 rounded-full")}
        onClick={() => onChange(String(Math.min(max, Math.max(min, current + 1))))}>＋</button>
    </div>
  </div>;
}

function MeetingCoordinatesEditor({ value, onChange, radius, onRadiusChange, approximate }: {
  value: MapCoordinate | null;
  onChange: (value: MapCoordinate | null) => void;
  radius: number;
  onRadiusChange: (radius: number) => void;
  approximate: boolean;
}) {
  const sourceLat = value?.lat ?? null;
  const sourceLng = value?.lng ?? null;
  const [coordinates, setCoordinates] = useState(() => ({
    sourceLat,
    sourceLng,
    lat: sourceLat === null ? "" : String(sourceLat),
    lng: sourceLng === null ? "" : String(sourceLng),
  }));
  if (coordinates.sourceLat !== sourceLat || coordinates.sourceLng !== sourceLng) {
    setCoordinates({
      sourceLat,
      sourceLng,
      lat: sourceLat === null ? "" : String(sourceLat),
      lng: sourceLng === null ? "" : String(sourceLng),
    });
  }
  const { lat, lng } = coordinates;
  const edit = (nextLat: string, nextLng: string) => {
    const parsedLat = Number(nextLat);
    const parsedLng = Number(nextLng);
    if (nextLat.trim() === "" || nextLng.trim() === "") { onChange(null); return; }
    if (Number.isFinite(parsedLat) && parsedLat >= -90 && parsedLat <= 90 && Number.isFinite(parsedLng) && parsedLng >= -180 && parsedLng <= 180) {
      onChange({ lat: parsedLat, lng: parsedLng });
    }
  };
  const input = "mt-1 w-full rounded-xl border border-line bg-white px-3 py-2 font-normal text-ink outline-none focus-visible:border-moss focus-visible:ring-2 focus-visible:ring-moss/20";
  return <div className="space-y-3">
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block text-sm font-bold text-ink-soft">緯度<input inputMode="decimal" value={lat} onChange={(event) => setCoordinates((current) => ({ ...current, lat: event.target.value }))} onBlur={() => edit(lat, lng)} className={input} /></label>
      <label className="block text-sm font-bold text-ink-soft">経度<input inputMode="decimal" value={lng} onChange={(event) => setCoordinates((current) => ({ ...current, lng: event.target.value }))} onBlur={() => edit(lat, lng)} className={input} /></label>
    </div>
    {approximate ? <label className="block text-sm font-bold text-ink-soft">公開する半径: {radius} m
      <input type="range" min={50} max={10_000} step={50} value={radius} disabled={!value} onChange={(event) => onRadiusChange(Number(event.target.value))} className="mt-2 w-full accent-moss disabled:opacity-45" />
    </label> : null}
  </div>;
}

export function HostPublicationWorkspace({
  productId,
  membersProviderId,
  providerId = null,
  create = false,
  owner = false,
  paymentConsentHref,
  paymentConsentLabel = "NIHOで受取口座を確認",
  mode = "host",
  apiBase = "/host/api/products",
  experiencesBase = "/host/experiences",
  createHref = "/host/experiences/new",
  publicSiteOrigin,
  embedEnabled = false,
  pageNotice,
}: Props) {
  const router = useRouter();
  const api = useCallback((path: string) => hostApiPath(path, providerId), [providerId]);
  /** A link to another host screen keeps the host this one is for (the address carries `?providerId=`). */
  const page = useCallback((path: string) => withProvider(path, providerId), [providerId]);
  const adminDraft = mode === "admin-draft";
  /** The 代理登録 form. A host creates from the dialog on the list instead. */
  const adminCreate = create && adminDraft;
  const hostCreate = create && !adminDraft;
  // A host's unsent work is kept per host (#709): a new experience typed for one host never comes back under another.
  const storageNamespace = adminDraft ? `admin-product-draft:${apiBase}` : providerId ? `experience-product-draft:${providerId}` : "experience-product-draft";
  const [products, setProducts] = useState<Product[]>([]);
  const [product, setProduct] = useState<Product | null>(null);
  const [consentVersion, setConsentVersion] = useState("");
  const [slug, setSlug] = useState("");
  const [title, setTitle] = useState("");
  const [unitAmount, setUnitAmount] = useState("");
  const [managedSalesAvailable, setManagedSalesAvailable] = useState(false);
  const [createManagedSales, setCreateManagedSales] = useState(false);
  const [createManagedAcceptanceMode, setCreateManagedAcceptanceMode] = useState<"" | "INSTANT" | "APPROVAL">("");
  const [createManagedPrivateGroup, setCreateManagedPrivateGroup] = useState(false);
  const [createManagedAgreementConfirmed, setCreateManagedAgreementConfirmed] = useState(false);
  const managedDraftReady = managedSalesAvailable && (createManagedAcceptanceMode === "INSTANT" || createManagedAcceptanceMode === "APPROVAL") && createManagedAgreementConfirmed;
  const [content, setContent] = useState<Record<string, unknown>>(blankContent);
  const [terms, setTerms] = useState<PublicationTermsForm>(emptyTerms);
  const [baseline, setBaseline] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [conflictProduct, setConflictProduct] = useState<Product | null>(null);
  const [photoAlt, setPhotoAlt] = useState("");
  const [photoAltJa, setPhotoAltJa] = useState("");
  const [photoCredit, setPhotoCredit] = useState("");
  const [mediaDraft, setMediaDraft] = useState<Media[]>([]);
  const [photoRights, setPhotoRights] = useState<PhotoRightsConfirmation<File> | null>(null);
  const [selectedPhoto, setSelectedPhoto] = useState<File | null>(null);
  // The photo came from Android's share sheet (#177 P3): the file input cannot show it, so its name is shown beside it.
  const [sharedPhotoName, setSharedPhotoName] = useState<string | null>(null);
  const rightsConfirmed = photoRightsConfirmed(photoRights, selectedPhoto, product?.id ?? null, "GALLERY");
  const [translationBusy, setTranslationBusy] = useState(false);
  const [restoredInput, setRestoredInput] = useState(false);
  const [initialTerms, setInitialTerms] = useState<PublicationTermsForm | null>(null);
  const [knownPublicHref, setKnownPublicHref] = useState<string | null>(null);
  const [nextItemNotice, setNextItemNotice] = useState<EditorItem | null>(null);
  const [timelineIndex, setTimelineIndex] = useState<number | null>(null);
  const draggedPhoto = useRef<string | null>(null);
  /** null: the default, English when it is published and Japanese when it is not. */
  const [editorLocale, setEditorLocale] = useState<"ja" | "en" | null>(null);
  // 通常 host mode only: the editor's own screen state.
  const [activePhotoId, setActivePhotoId] = useState<string | null>(null);
  const [photoDialog, setPhotoDialog] = useState<null | "gallery">(null);
  const [createOpen, setCreateOpen] = useState(create && !adminDraft);
  const [createListing, setCreateListing] = useState<PublicationListing>({ en: true, ja: false });
  const [listingNotice, setListingNotice] = useState("");
  const [createTitle, setCreateTitle] = useState("");
  const [createPrice, setCreatePrice] = useState("");
  /** Which tab's translation waits for its confirmation: the one that would be replaced. */
  const [translateConfirm, setTranslateConfirm] = useState<"en" | "ja" | null>(null);
  const [translationItem, setTranslationItem] = useState<EditorItem | null>(null);
  const [mediaNeedsPublication, setMediaNeedsPublication] = useState(false);
  const [removedPhotoPositions, setRemovedPhotoPositions] = useState<readonly number[]>([]);
  const [discardConfirm, setDiscardConfirm] = useState(false);
  const [blockerDialog, setBlockerDialog] = useState(false);
  /** Which button's reasons the blocker dialog lists: the page's, or the start of bookings'. */
  const [blockerScope, setBlockerScope] = useState<"page" | "booking">("booking");
  const [menuOpen, setMenuOpen] = useState(false);
  const [slugEditing, setSlugEditing] = useState(false);
  /** null: open when a slot already has its own price. */
  const [perOfferOpen, setPerOfferOpen] = useState<boolean | null>(null);
  /** The Japanese manuscript's fingerprint now (computed after each edit); null until the first one. */
  const [japaneseFingerprint, setJapaneseFingerprint] = useState<string | null>(null);
  const [englishFingerprint, setEnglishFingerprint] = useState<string | null>(null);
  const [sellerConfirmationMethod, setSellerConfirmationMethod] = useState<"" | "VERBAL" | "WRITTEN">("");
  const [sellerConfirmed, setSellerConfirmed] = useState(false);
  const [publicationPhotoRightsConfirmed, setPublicationPhotoRightsConfirmed] = useState(false);
  const [ownerSalesPlan, setOwnerSalesPlan] = useState<"SUPPORTED_15" | "INDEPENDENT_10">("SUPPORTED_15");
  const [ownerSalesPlanAccepted, setOwnerSalesPlanAccepted] = useState(false);
  const [salesPlanCommandId, setSalesPlanCommandId] = useState<string | null>(null);
  const [agentConsentAccepted, setAgentConsentAccepted] = useState(false);
  const [agentCommandId, setAgentCommandId] = useState<string | null>(null);
  const [independentConsentAccepted, setIndependentConsentAccepted] = useState(false);
  const [independentCommandId, setIndependentCommandId] = useState<string | null>(null);
  const [nihoSupportConsentAccepted, setNihoSupportConsentAccepted] = useState(false);
  const [nihoSupportCommandId, setNihoSupportCommandId] = useState<string | null>(null);
  const [nihoSupportAcceptanceMode, setNihoSupportAcceptanceMode] = useState<"INSTANT" | "APPROVAL">("INSTANT");
  const [createDraftRestored, setCreateDraftRestored] = useState(false);
  /** 公開・停止 waiting for its confirmation in the page's dialog. */
  const [stateConfirm, setStateConfirm] = useState<"publish" | PublicationAction | null>(null);
  const stateConfirmStay = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const japaneseSourceRef = useRef<LocaleManuscript>(blankJapanese);
  const englishDraftRef = useRef<{ title: string; content: Record<string, unknown> }>({ title: "", content: blankContent });
  const memberSelection = useProductMemberSelection(!adminDraft && productId && membersProviderId ? { productId, providerId: membersProviderId } : null);

  const baselineForm = useMemo(() => parseBaseline(baseline), [baseline]);
  // jsonb may return object keys in a different order; only content changes are unsaved.
  const draftFormJson = useMemo(() => canonicalJson({ slug, title, unitAmount, content }), [slug, title, unitAmount, content]);
  const baselineDraftJson = baselineForm ? canonicalJson({ slug: baselineForm.slug, title: baselineForm.title, unitAmount: baselineForm.unitAmount, content: baselineForm.content }) : "";
  const draftDirty = !!product && (!baselineForm || draftFormJson !== baselineDraftJson);
  const workspaceTermsDirty = !!product && (!baselineForm || JSON.stringify(terms) !== JSON.stringify(baselineForm.terms));
  const listing = publicationListing(content);
  // A language that is not published takes the published one's photo descriptions when it has none (the upload API wants both).
  const workspaceEffectiveMedia = adminDraft ? mediaDraft : fillUnlistedAlt(mediaDraft, listing);
  // What the host changed (shown as unsaved)…
  const mediaEdited = !!product && (!baselineForm || JSON.stringify(mediaForm(mediaDraft)) !== JSON.stringify(baselineForm.media));
  // …and what a save sends, the filled descriptions included. A page that only needs the fill is not shown as unsaved:
  // the next save, or 「同意して公開」, writes it.
  const workspaceMediaDirty = mediaEdited || (!!product && workspaceEffectiveMedia !== mediaDraft);
  // 分類 is saved on its own route, but the host edits it with the page: it counts as one of the unsaved changes.
  const classification = useProductClassification(!adminDraft && productId ? { kind: "host", productId, providerId } : null);
  const workspaceClassificationDirty = !adminDraft && !!product && classification.dirty;
  const workspaceMemberSelectionDirty = !adminDraft && !!product && memberSelection.dirty;
  const bookingGuide = useHostBookingGuide({ productId: !adminDraft ? product?.id : undefined, providerId, owner, firstPhotoId: product?.media[0]?.id });
  const editorDraft: EditorForm<Media> = { slug, title, unitAmount, content, terms, media: mediaDraft };
  const editorSaved = product ? savedEditorForm(product) : null;
  const editorBaseline = editorSaved && initialTerms && !product?.saleTerms ? { ...editorSaved, terms: initialTerms } : editorSaved;
  const hostDraftDirty = !!editorSaved && editorItems.some((item) => isEditorItemChanged(item, editorDraft, editorSaved));
  const dirty = adminCreate ? Boolean(slug || title || unitAmount)
    : adminDraft ? !!product && (draftDirty || workspaceTermsDirty || mediaEdited)
      : hostDraftDirty || workspaceClassificationDirty || workspaceMemberSelectionDirty;
  const needsSave = dirty || workspaceMediaDirty;
  function applyEditorForm(form: EditorForm<Media>) {
    setSlug(form.slug); setTitle(form.title); setUnitAmount(form.unitAmount);
    setContent(form.content); setTerms(form.terms); setMediaDraft(form.media);
    japaneseSourceRef.current = japaneseManuscript(form.content);
    englishDraftRef.current = { title: publicationEnglishTitle(form.content, form.title), content: form.content };
  }
  const draftItemChanged = (item: EditorItem) => {
    if (!editorBaseline) return false;
    if (item === "guide") return bookingGuide.dirty;
    if (item === "members") return workspaceMemberSelectionDirty;
    if (item === "classification") return workspaceClassificationDirty;
    return isEditorItemChanged(item, editorDraft, editorBaseline);
  };
  const navigation = useExperienceEditorNavigation({
    enabled: !adminDraft && !!productId && !create,
    locked: busy || bookingGuide.busy || translationBusy,
    hasDraft: dirty || bookingGuide.dirty,
    itemDirty: draftItemChanged,
    discardItem: discardEditorItem,
    leave: () => { if (product) clearLocal(storageNamespace, product.id); },
  });

  const updateContent = useCallback((key: string, value: unknown) => setContent((current) => ({ ...current, [key]: value })), []);

  // 英語と日本語のずれ: the Japanese manuscript's fingerprint now, computed after each edit (an older answer is dropped).
  const japaneseKey = useMemo(() => canonicalJson(japaneseManuscript(withoutEmptyRowsIn(content))), [content]);
  useEffect(() => {
    if (adminDraft || !product) return;
    let active = true;
    void publicationManuscriptFingerprint(JSON.parse(japaneseKey) as unknown).then((value) => { if (active) setJapaneseFingerprint(value); }).catch(() => { if (active) setJapaneseFingerprint(null); });
    return () => { active = false; };
  }, [adminDraft, japaneseKey, product]);

  const englishKey = useMemo(() => canonicalJson(englishPublicationManuscript(title.trim(), withoutEmptyRowsIn(content))), [content, title]);
  useEffect(() => {
    if (adminDraft || !product) return;
    let active = true;
    void publicationManuscriptFingerprint(JSON.parse(englishKey) as unknown).then((value) => { if (active) setEnglishFingerprint(value); }).catch(() => { if (active) setEnglishFingerprint(null); });
    return () => { active = false; };
  }, [adminDraft, englishKey, product]);

  function updateJapanese(key: keyof LocaleManuscript, value: string | string[] | TimelineItem[]) {
    const next = { ...japaneseSourceRef.current, [key]: value } as LocaleManuscript;
    japaneseSourceRef.current = next;
    // 日本語のみの商品は、公開上の商品名＝日本語の商品名（英語の商品名は無い）。
    if (key === "title" && typeof value === "string" && content.japaneseOnly === true) setTitle(value);
    setContent((current) => ({ ...current, [current.englishOnly === true ? "jaDraft" : "ja"]: next, translation: { sourceFingerprint: null, confirmedSourceFingerprint: null } }));
  }

  /** 掲載言語 (host): the unpublished language keeps its draft. At least one language stays published. */
  function changeListing(next: PublicationListing) {
    if (!next.en && !next.ja) { setListingNotice("掲載言語は1つ以上必要です"); return; }
    setListingNotice("");
    const converted = withPublicationListing({ content, title }, next);
    setTitle(converted.title);
    setContent(converted.content);
    japaneseSourceRef.current = japaneseManuscript(converted.content);
    englishDraftRef.current = { title: publicationEnglishTitle(converted.content, converted.title), content: converted.content };
  }

  /** 「日本語のみで公開する」（#59）。英語の原稿・確認が要らなくなり、英語のページは作られない。 */
  function changeJapaneseOnly(on: boolean) {
    if (on) setTitle(japaneseManuscript(content).title);
    else setTitle(englishDraftRef.current.title);
    setContent((current) => {
      const rest = Object.fromEntries(Object.entries(current).filter(([key]) => key !== "japaneseOnly"));
      return { ...rest, ...(on ? { japaneseOnly: true } : {}), translation: { sourceFingerprint: null, confirmedSourceFingerprint: null } };
    });
  }

  function updateFaq(locale: "en" | "ja", rows: PublicationFaqRow[]) {
    if (locale === "ja") {
      const next = withPublicationFaq(japaneseSourceRef.current, rows);
      japaneseSourceRef.current = next;
      setContent((current) => ({ ...current, [current.englishOnly === true ? "jaDraft" : "ja"]: next, translation: { sourceFingerprint: null, confirmedSourceFingerprint: null } }));
      return;
    }
    englishDraftRef.current = { ...englishDraftRef.current, content: withPublicationFaq(englishDraftRef.current.content, rows) };
    setContent((current) => withPublicationFaq({ ...current, translation: { ...(isRecord(current.translation) ? current.translation : {}), confirmedSourceFingerprint: null, confirmedEnglishFingerprint: null } }, rows));
  }

  function updateEnglishTitle(value: string) {
    englishDraftRef.current = { ...englishDraftRef.current, title: value };
    // A Japanese-only page's public title is the Japanese one: its English title is only a draft.
    if (content.japaneseOnly !== true) setTitle(value);
    setContent((current) => ({ ...current, ...(current.japaneseOnly === true ? { enTitleDraft: value } : {}), translation: { ...(isRecord(current.translation) ? current.translation : {}), confirmedSourceFingerprint: null, confirmedEnglishFingerprint: null } }));
  }

  function updateEnglishContent(key: string, value: unknown) {
    englishDraftRef.current = { ...englishDraftRef.current, content: { ...englishDraftRef.current.content, [key]: value } };
    setContent((current) => ({ ...current, [key]: value, translation: { ...(isRecord(current.translation) ? current.translation : {}), confirmedSourceFingerprint: null, confirmedEnglishFingerprint: null } }));
  }

  function updateTimeline(locale: "en" | "ja", index: number, key: keyof TimelineItem, value: string | number | null) {
    const current = locale === "ja" ? japaneseManuscript(content).timeline : timelineItems(content.timeline);
    const next = current.map((item, at) => at === index ? { ...item, [key]: value } as TimelineItem : item);
    if (locale === "ja") updateJapanese("timeline", next);
    else updateEnglishContent("timeline", next);
  }

  function addTimeline(locale: "en" | "ja") {
    const current = locale === "ja" ? japaneseManuscript(content).timeline : timelineItems(content.timeline);
    const next = [...current, { time: "", title: "", text: "", photoIndex: null }];
    if (locale === "ja") updateJapanese("timeline", next);
    else updateEnglishContent("timeline", next);
  }

  function removeTimeline(locale: "en" | "ja", index: number) {
    const current = locale === "ja" ? japaneseManuscript(content).timeline : timelineItems(content.timeline);
    const next = current.filter((_, at) => at !== index);
    if (locale === "ja") updateJapanese("timeline", next);
    else updateEnglishContent("timeline", next);
  }

  const refresh = useCallback(async (restoreLocal = true, preserveEditorDraft = false) => {
    const response = await fetch(api(`${apiBase}/${encodeURIComponent(productId ?? "")}`), { cache: "no-store", credentials: "same-origin" });
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) throw new Error(apiErrorMessage(body, response.status));
    const result = body as ProductResponse;
    if (!isRecord(result) || !isRecord(result.product)) throw new Error("商品を読み込めませんでした。");
    const current = result.product;
    if (preserveEditorDraft) {
      // A write may have succeeded even when its response was lost. Keep the live form untouched;
      // the fetched version is only a comparison point until the owner chooses to replace it.
      setConflictProduct(current);
      return current;
    }
    setProduct(current); setConsentVersion(result.publicationConsentVersion ?? "");
    setNihoSupportAcceptanceMode(current.salesPlan?.pending?.plan === "NIHO_SUPPORT_15"
      ? current.salesPlan.pending.acceptanceMode
      : current.salesPlan?.current.acceptanceMode ?? "INSTANT");
    if (!adminDraft) {
      const href = hrefForPublishedDraft(current);
      if (href || current.status !== "PUBLISHED") setKnownPublicHref(href);
    }
    if (adminDraft) {
      setSellerConfirmed(false);
      setSellerConfirmationMethod("");
      setPublicationPhotoRightsConfirmed(false);
    }
    const restored = (() => { try { const saved = window.sessionStorage.getItem(`${storageNamespace}:${current.id}`); return saved ? JSON.parse(saved) as Record<string, unknown> : null; } catch { return null; } })();
    const nextContent = contentFrom(current);
    japaneseSourceRef.current = japaneseManuscript(nextContent);
    englishDraftRef.current = { title: publicationEnglishTitle(nextContent, current.draft.publicTitle), content: nextContent };
    const nextTerms = publicationTermsForm(current.saleTerms, current.offers);
    const serverForm = { slug: current.draft.slug, title: current.draft.publicTitle, unitAmount: String(current.draft.unitAmount), content: nextContent, terms: nextTerms, media: mediaForm(current.media) };
    if (restoreLocal && restored && isRecord(restored) && typeof restored.slug === "string" && typeof restored.title === "string" && isRecord(restored.content) && isRecord(restored.terms)) {
      const restoredTerms = storedTerms(restored.terms, nextTerms);
      const restoredMedia = storedMedia(restored.media, current.media);
      const restoredForm = { slug: restored.slug, title: restored.title, unitAmount: String(restored.unitAmount ?? ""), content: restored.content, terms: restoredTerms, media: mediaForm(restoredMedia) };
      setSlug(restoredForm.slug); setTitle(restoredForm.title); setUnitAmount(restoredForm.unitAmount); setContent(restoredForm.content); setTerms(restoredTerms); setMediaDraft(restoredMedia);
      setBaseline(JSON.stringify(serverForm));
      if (canonicalJson(restoredForm) !== canonicalJson(serverForm)) {
        if (adminDraft) setNotice("保存していない入力を復元しました。");
        else setRestoredInput(true);
      }
      if (!adminDraft && !current.saleTerms && isRecord(restored.initialTerms)) setInitialTerms(storedTerms(restored.initialTerms, nextTerms));
      japaneseSourceRef.current = japaneseManuscript(restored.content);
      englishDraftRef.current = { title: publicationEnglishTitle(restored.content, restored.title), content: restored.content };
    } else {
      if (!adminDraft) { setRestoredInput(false); setInitialTerms(null); }
      setSlug(current.draft.slug); setTitle(current.draft.publicTitle); setUnitAmount(String(current.draft.unitAmount)); setContent(nextContent); setTerms(nextTerms); setMediaDraft(current.media);
      setBaseline(JSON.stringify(serverForm));
      japaneseSourceRef.current = japaneseManuscript(nextContent);
      englishDraftRef.current = { title: publicationEnglishTitle(nextContent, current.draft.publicTitle), content: nextContent };
    }
    setError(""); setConflictProduct(null);
    return current;
  }, [adminDraft, api, apiBase, productId, storageNamespace]);

  useEffect(() => {
    if (create) return;
    if (!productId) return;
    let active = true;
    queueMicrotask(() => { if (active) void refresh().catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : "商品を読み込めませんでした。"); }); });
    return () => { active = false; };
  }, [create, productId, refresh]);

  useEffect(() => {
    if (!adminCreate) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      try {
        const saved = window.sessionStorage.getItem(`${storageNamespace}:new`);
        if (saved) {
          const draft = JSON.parse(saved) as Record<string, unknown>;
          if (typeof draft.slug === "string") setSlug(draft.slug);
          if (typeof draft.title === "string") setTitle(draft.title);
          if (typeof draft.unitAmount === "string") setUnitAmount(draft.unitAmount);
          if (isRecord(draft.content)) {
            setContent(draft.content);
            japaneseSourceRef.current = japaneseManuscript(draft.content);
            englishDraftRef.current = { title: typeof draft.title === "string" ? draft.title : "", content: draft.content };
          }
          if (isRecord(draft.terms)) setTerms(storedTerms(draft.terms, emptyTerms));
          setNotice("作成前の入力を復元しました。");
        }
      } catch { /* Keep the live form usable when session storage is unavailable. */ }
      setCreateDraftRestored(true);
    });
    return () => { active = false; };
  }, [adminCreate, storageNamespace]);

  useEffect(() => {
    if (!adminCreate || !createDraftRestored) return;
    try { window.sessionStorage.setItem(`${storageNamespace}:new`, JSON.stringify({ slug, title, unitAmount, content, terms })); }
    catch { /* The current form still protects input in memory. */ }
  }, [adminCreate, content, createDraftRestored, slug, storageNamespace, terms, title, unitAmount]);

  useEffect(() => {
    if (adminCreate) {
      let active = true;
      queueMicrotask(() => { if (active) void fetch(api(apiBase), { cache: "no-store", credentials: "same-origin" }).then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(apiErrorMessage(body, response.status));
        if (active && isRecord(body)) {
          if (typeof body.publicationConsentVersion === "string") setConsentVersion(body.publicationConsentVersion);
          setManagedSalesAvailable(body.managedSalesAvailable === true);
        }
      }).catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : "販売者情報を読み込めませんでした。"); }); });
      return () => { active = false; };
    }
    if (productId) return;
    let active = true;
    queueMicrotask(() => { if (active) void fetch(api(apiBase), { cache: "no-store", credentials: "same-origin" }).then(async (response) => {
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(apiErrorMessage(body, response.status));
      if (active && isRecord(body) && Array.isArray(body.products)) setProducts(body.products as Product[]);
    }).catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : "商品を読み込めませんでした。"); }); });
    return () => { active = false; };
  }, [adminCreate, api, apiBase, productId]);

  useEffect(() => {
    if (!product) return;
    if (dirty) saveLocal(storageNamespace, product.id, { slug, title, unitAmount, content, terms, media: mediaDraft, ...(initialTerms ? { initialTerms } : {}) });
    else if (!adminDraft) clearLocal(storageNamespace, product.id);
  }, [adminDraft, content, dirty, initialTerms, mediaDraft, product, slug, storageNamespace, terms, title, unitAmount]);

  // A host's notice is one line above the save bar and goes by itself; an error stays.
  useEffect(() => {
    if (adminDraft || !notice) return;
    const timer = window.setTimeout(() => setNotice(""), 4000);
    return () => window.clearTimeout(timer);
  }, [adminDraft, notice]);

  useEffect(() => {
    if (navigation.item === "photos" || navigation.item === "timeline" || navigation.item === "address") return;
    queueMicrotask(() => { setActivePhotoId(null); setTimelineIndex(null); setSlugEditing(false); });
  }, [navigation.item]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointer = (event: PointerEvent) => { if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setMenuOpen(false); };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onPointer); document.removeEventListener("keydown", onKey); };
  }, [menuOpen]);

  useEffect(() => {
    if (!dirty && !bookingGuide.dirty) return;
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [bookingGuide.dirty, dirty]);

  async function createProduct(event: React.FormEvent) {
    event.preventDefault(); if (busy || !slug.trim() || !title.trim() || asPublicationPrice(unitAmount) === null) return;
    if (adminDraft && createManagedSales && !managedDraftReady) {
      setError("完全代行の受付方法と、ホストとの書面での合意を確認してください。");
      return;
    }
    const faqProblem = publicationContentFaqProblem(content);
    if (faqProblem) { setError(faqProblem); return; }
    setBusy(true); setError(""); setNotice("");
    const draftContent = { ...blankContent, ...content };
    try {
      const managedSales = adminDraft && createManagedSales
        ? {
          enabled: true, acceptanceMode: createManagedAcceptanceMode, privateGroup: createManagedPrivateGroup,
          sellerConfirmationMethod: "WRITTEN",
        }
        : undefined;
      const response = await fetch(api(apiBase), { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug: slug.trim(), publicTitle: title.trim(), content: draftContent, currency: "JPY", unitAmount: asPublicationPrice(unitAmount), ...(managedSales ? { managedSales } : {}) }) });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(apiErrorMessage(body, response.status));
      const created = (body as ProductResponse).product;
      saveLocal(storageNamespace, created.id, { slug, title, unitAmount, content: draftContent, terms, media: [] });
      try { window.sessionStorage.removeItem(`${storageNamespace}:new`); } catch { /* Best effort. */ }
      router.replace(page(`${experiencesBase}/${encodeURIComponent(created.id)}`));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "作成結果を確認できませんでした。入力を保持しています。");
      // A lost response can still have created the product. Reconcile by the unique seller slug before retry.
      try {
        const listResponse = await fetch(api(apiBase), { cache: "no-store", credentials: "same-origin" });
        const listBody = await listResponse.json().catch(() => null);
        const found = isRecord(listBody) && Array.isArray(listBody.products) ? (listBody.products as Product[]).find((item) => item.draft.slug === slug.trim()) : undefined;
        if (found) {
          saveLocal(storageNamespace, found.id, { slug, title, unitAmount, content: draftContent, terms, media: found.media });
          try { window.sessionStorage.removeItem(`${storageNamespace}:new`); } catch { /* Best effort. */ }
          router.replace(page(`${experiencesBase}/${encodeURIComponent(found.id)}`));
        }
      } catch { /* Keep the entered form; an explicit retry can reconcile again. */ }
    } finally { setBusy(false); }
  }

  /** Saves what changed. Resolves with the saved product, or null when something could not be saved (the reason is in `error`). */
  async function saveAll(event?: React.FormEvent, options: { confirmManuscripts?: boolean; item?: EditorItem; syncLanguage?: { source: "en" | "ja"; fingerprint: string } } = {}): Promise<Product | null> {
    event?.preventDefault();
    if (!product || busy) return null;
    if (conflictProduct) { setError("別の更新と競合しています。入力を保持したまま、最新状態を確認してから保存してください。"); return null; }
    const item = options.item;
    const scoped = !adminDraft && editorSaved !== null;
    const previous = editorSaved ?? editorDraft;
    const retryBase = item === "photos" && removedPhotoPositions.length
      ? { ...previous, content: withoutPhotoReferences(previous.content, new Set(removedPhotoPositions)) } : previous;
    const target = item ? copyEditorItem(item, retryBase, editorDraft) : scoped ? previous : editorDraft;
    const selectedContent = options.syncLanguage ? withLanguageSync(target.content, options.syncLanguage.source, options.syncLanguage.fingerprint)
      : item && isManuscriptItem(item) && !restoredInput && target.content.languageSync !== editorDraft.content.languageSync
        ? { ...target.content, languageSync: editorDraft.content.languageSync }
        : target.content;
    const { slug, title, unitAmount } = target;
    const content = selectedContent;
    const initial = scoped && !product.saleTerms && isTermsItem(item ?? null);
    const setupBase = { ...target, terms: initialTerms ?? previous.terms };
    const candidateTerms = item && initial ? copyEditorItem(item, setupBase, editorDraft).terms : target.terms;
    const terms = initial && candidateTerms.minimumParticipants && candidateTerms.maxPartySize && !candidateTerms.minimumChargeableParticipants
      ? { ...candidateTerms, minimumChargeableParticipants: "1" } : candidateTerms;
    const termsDirty = scoped ? item !== undefined && isTermsItem(item) && canonicalJson(terms) !== canonicalJson(previous.terms) : workspaceTermsDirty;
    const classificationDirty = item === "classification" && workspaceClassificationDirty;
    const memberSelectionDirty = item === "members" && workspaceMemberSelectionDirty;
    const effectiveMedia = scoped ? fillUnlistedAlt(target.media, publicationListing(content)) : workspaceEffectiveMedia;
    const mediaDirty = scoped ? (item === "photos" || item === "listing" || !item)
      && (canonicalJson(mediaForm(effectiveMedia)) !== canonicalJson(mediaForm(previous.media))) : workspaceMediaDirty;
    const amount = asPublicationPrice(unitAmount);
    // 枠別料金を一部の枠だけ入れたときは、空欄の枠に大人1人の料金を入れて保存する（サーバーは全枠か無しかを求める）。
    const termsToSave = adminDraft ? terms : withBlankOfferPricesFilled(terms, unitAmount);
    const saleTerms = publicationTermsPayload(termsToSave, product.saleTerms);
    // 「同意して公開」 can ask for the draft to be saved as it stands, so manuscripts saved before without a confirmation get one (保存＝確認).
    const scopedDraftChanged = canonicalJson({ slug, title, unitAmount, content }) !== canonicalJson({
      slug: previous.slug, title: previous.title, unitAmount: previous.unitAmount, content: previous.content,
    });
    const saveDraft = (scoped ? scopedDraftChanged : draftDirty)
      || (options.confirmManuscripts === true && !adminDraft)
      || (item === "photos" && product.status === "PUBLISHED" && (mediaDirty || mediaNeedsPublication));
    if (saveDraft && amount === null) { setError("料金は無料なら0円、有料なら50円以上の整数で入力してください。"); return null; }
    const faqProblem = saveDraft ? publicationContentFaqProblem(content) : null;
    if (faqProblem) { setError(`${faqProblem}入力はこのブラウザーに保持しています。`); return null; }
    // The first sale terms PUT needs both the party and cancellation fields. Store each accepted input
    // locally until the whole required payload can be sent, without setting a policy the host has not chosen.
    const stageInitialTerms = initial && termsDirty && !saleTerms && (!terms.minimumParticipants || !terms.minimumChargeableParticipants || !terms.maxPartySize || !terms.cancellationPolicy);
    if (!saveDraft && !mediaDirty && !termsDirty && !classificationDirty && !memberSelectionDirty) return product;
    if (!stageInitialTerms && termsDirty && !saleTerms && !saveDraft && !mediaDirty && !classificationDirty && !memberSelectionDirty) {
      setError("料金・取消条件はまだ保存できません。人数と、確定した取消期限・返金割合を入力してください。入力はこのブラウザーに保持しています。");
      return null;
    }
    if (adminDraft) {
      setSellerConfirmed(false);
      setSellerConfirmationMethod("");
      setPublicationPhotoRightsConfirmed(false);
    }
    setBusy(true); setError(""); setNotice(""); setNextItemNotice(null);
    let shouldReconcile = false;
    let current = product;
    let mediaSaved = false;
    let draftSaved = false;
    let termsSaved = false;
    let publicationUpdated = false;
    const updateSavedState = (saved: Product, completed: readonly EditorItem[] = []) => {
      if (!scoped) return;
      const latest = savedEditorForm(saved);
      const comparison = termsSaved && initialTerms && !product.saleTerms ? { ...previous, terms: initialTerms } : previous;
      let merged = reapplyEditorItems(editorDraft, comparison, latest, completed);
      if (stageInitialTerms && item) merged = copyEditorItem(item, merged, { ...target, terms });
      if (stageInitialTerms) setInitialTerms(terms);
      else if (termsSaved) setInitialTerms(null);
      applyEditorForm(merged);
      setBaseline(JSON.stringify({ ...latest, media: mediaForm(latest.media) }));
      if (!editorItems.some((entry) => isEditorItemChanged(entry, merged, latest))) setRestoredInput(false);
      const href = hrefForPublishedDraft(saved);
      if (href || saved.status !== "PUBLISHED") setKnownPublicHref(href);
    };
    try {
      if (mediaDirty) {
        shouldReconcile = true;
        const mediaResponse = await fetch(api(`${apiBase}/${encodeURIComponent(current.id)}/media`), {
          method: "PUT", credentials: "same-origin", headers: { "content-type": "application/json" },
          body: JSON.stringify({ version: current.version, media: mediaForm(effectiveMedia) }),
        });
        const mediaBody: unknown = await mediaResponse.json().catch(() => null);
        if (!mediaResponse.ok) {
          shouldReconcile = writeOutcomeNeedsReconciliation(mediaResponse.status);
          throw new Error(apiErrorMessage(mediaBody, mediaResponse.status));
        }
        if (!isRecord(mediaBody) || !isRecord(mediaBody.product)) throw new Error("写真の保存結果を確認できませんでした。");
        current = (mediaBody as ProductResponse).product;
        shouldReconcile = false;
        mediaSaved = true;
        setProduct(current); if (!scoped) setMediaDraft(current.media);
      }
      let savedContent: Record<string, unknown> | null = null;
      if (saveDraft) {
        // 保存＝確認: empty rows are dropped and, on a page in both languages, the English is confirmed against the Japanese just before saving.
        let draftContent = content;
        if (!adminDraft) {
          draftContent = withoutEmptyRowsIn(content, item);
          if (content.japaneseOnly !== true) {
            // An English-only page sends an empty Japanese manuscript (its Japanese is only a draft in jaDraft).
            const englishOnly = content.englishOnly === true;
            const japaneseNow: Record<string, unknown> = englishOnly ? { ...BLANK_JAPANESE_MANUSCRIPT } : japaneseManuscript(draftContent);
            if (englishOnly) draftContent = { ...draftContent, ja: japaneseNow };
            const englishNow = englishPublicationManuscript(title.trim(), draftContent);
            try {
              const translation = await confirmPublicationEnglish(() => ({ japanese: japaneseNow, english: englishPublicationManuscript(title.trim(), draftContent) }), { allowEmptyJapanese: englishOnly });
              draftContent = { ...draftContent, translation };
            } catch { /* Missing or invalid text: the server's blockers say what is still needed when publishing. */ }
            if (!englishOnly) {
              const japaneseWritten = manuscriptHasContent(japaneseNow);
              const englishWritten = manuscriptHasContent({ title, lead: draftContent.lead, description: draftContent.description });
              const [japaneseFingerprintNow, englishFingerprintNow] = await Promise.all([publicationManuscriptFingerprint(japaneseNow), publicationManuscriptFingerprint(englishNow)]);
              const sync = savedLanguageSync({ content, japaneseWritten, englishWritten, japaneseFingerprint: japaneseFingerprintNow, englishFingerprint: englishFingerprintNow });
              draftContent = withLanguageSync(draftContent, sync.source, sync.fingerprint);
            }
          }
        }
        const draft = { slug: slug.trim(), publicTitle: title.trim(), content: draftContent, currency: "JPY", unitAmount: amount! };
        savedContent = draftContent;
        shouldReconcile = true;
        const response = await fetch(api(`${apiBase}/${encodeURIComponent(current.id)}`), { method: "PATCH", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ version: current.version, draft }) });
        const body: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          shouldReconcile = writeOutcomeNeedsReconciliation(response.status);
          throw new Error(apiErrorMessage(body, response.status));
        }
        if (!isRecord(body) || !isRecord(body.product)) throw new Error("商品情報の保存結果を確認できませんでした。");
        current = (body as ProductResponse).product;
        shouldReconcile = false;
        draftSaved = true;
        setProduct(current);
        if (!scoped && savedContent && savedContent !== content) {
          // What was saved is the draft without its empty rows plus the confirmation: the form shows exactly that.
          japaneseSourceRef.current = japaneseManuscript(savedContent);
          englishDraftRef.current = { title: publicationEnglishTitle(savedContent, title), content: savedContent };
          setContent(savedContent);
        }
        publicationUpdated = Boolean((body as { publicationUpdated?: boolean }).publicationUpdated);
      }
      let saved = current;
      if (termsDirty && saleTerms) {
        shouldReconcile = true;
        const termsResponse = await fetch(api(`${apiBase}/${encodeURIComponent(saved.id)}/sale-terms`), { method: "PUT", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ version: saved.version, saleTerms }) });
        const termsBody: unknown = await termsResponse.json().catch(() => null);
        if (!termsResponse.ok) {
          shouldReconcile = writeOutcomeNeedsReconciliation(termsResponse.status);
          throw new Error(apiErrorMessage(termsBody, termsResponse.status));
        }
        if (!isRecord(termsBody) || !isRecord(termsBody.product)) throw new Error("料金・販売条件の保存結果を確認できませんでした。");
        saved = (termsBody as ProductResponse).product;
        shouldReconcile = false;
        setProduct(saved);
        current = saved;
        termsSaved = true;
        publicationUpdated = Boolean((termsBody as { publicationUpdated?: boolean }).publicationUpdated);
      }
      const baselineContent = contentFrom(saved);
      const savedTerms = publicationTermsForm(saved.saleTerms, saved.offers);
      if (scoped) {
        const completed = item && !(termsDirty && !saleTerms && !stageInitialTerms) ? [item] : [];
        if (item === "listing" || (!item && mediaSaved)) completed.push("photos");
        updateSavedState(saved, completed);
      } else {
        setMediaDraft(saved.media);
        setBaseline(JSON.stringify({ slug: saved.draft.slug, title: saved.draft.publicTitle, unitAmount: String(saved.draft.unitAmount), content: baselineContent, terms: savedTerms, media: mediaForm(saved.media) }));
        if (termsSaved) setTerms(savedTerms);
        clearLocal(storageNamespace, saved.id);
      }
      setConflictProduct(null);
      if (item === "photos") { setMediaNeedsPublication(false); setRemovedPhotoPositions([]); }
      // 分類 and then 迎える人 use their existing routes; failures leave later input live and keep earlier saves.
      const classificationFailed = classificationDirty ? !(await classification.save()) : false;
      // 迎える人 has its own optimistic contract. It is saved after the product and classification; a failure keeps its live choices.
      const memberSelectionFailed = !classificationFailed && memberSelectionDirty ? !(await memberSelection.save()) : false;
      if (classificationFailed) setError("分類を保存できませんでした。ほかの変更は保存しています。時間をおいて、もう一度保存してください。");
      else if (memberSelectionFailed) setError("体験に出すメンバー以外の変更は保存しました。メンバーの選択は保持しています。内容を確かめて、もう一度保存してください。");
      else if (stageInitialTerms) {
        setNotice("このブラウザーに入力を保存しました。人数と取消条件がそろうと、販売条件を保存できます。");
        setNextItemNotice(!terms.minimumParticipants || !terms.minimumChargeableParticipants || !terms.maxPartySize ? "party" : "cancellation");
      }
      else if (termsDirty && !saleTerms) {
        if (item === "price" && draftSaved) setError("大人1人の料金は保存しました。子ども料金・枠別料金は入力途中のため、まだ保存されていません。");
        else setNotice("原稿・写真を保存しました。料金・取消条件は入力途中のため、まだ保存されていません。");
      }
      else if (scoped && publicationUpdated) setNotice("保存しました。公開ページも更新しました");
      else if (publicationUpdated) setNotice("保存しました。掲載内容も更新しました。");
      else if (scoped) setNotice("保存しました");
      else if (saved.publicationNeedsUpdate) setNotice("下書きを保存しました。掲載中の内容は維持されています。公開条件を整えると変更を反映できます。");
      else setNotice("下書きを保存しました。");
      return classificationFailed || memberSelectionFailed || (termsDirty && !saleTerms && !stageInitialTerms) ? null : saved;
    } catch (reason) {
      const reasonText = reason instanceof Error ? reason.message : "保存結果を確認できませんでした。最新状態を読み直してください。";
      if (scoped && (mediaSaved || mediaNeedsPublication) && item === "photos" && !draftSaved) {
        // The media response is already authoritative. Keep a retry for publishing the saved photos.
        updateSavedState(current, mediaSaved ? ["photos"] : []);
        if (mediaSaved) {
          const remaining = new Set(current.media.map((photo) => photo.id));
          setRemovedPhotoPositions((positions) => [...positions, ...previous.media.filter((photo) => !remaining.has(photo.id)).map((photo) => photo.sourcePosition)]);
        }
        setMediaNeedsPublication(true);
        setError(`写真は保存しました。公開ページへの反映はまだです。 ${reasonText}`);
      } else if (scoped && draftSaved && item === "price") {
        updateSavedState(current);
        setError(`大人1人の料金は保存しました。子ども料金・枠別料金はまだ保存されていません。 ${reasonText}`);
      } else setError(reasonText);
      // Only an uncertain write outcome or an explicit version conflict needs reconciliation.
      // Fetch a comparison snapshot without hydrating the live form from storage or the server.
      if (shouldReconcile) {
        try { await refresh(true, true); } catch { /* The in-memory form and local draft remain untouched. */ }
      }
      return null;
    } finally { setBusy(false); }
  }

  async function reapplyDraftOnLatest() {
    if (!product || !conflictProduct || busy) return;
    if (!window.confirm("現在の入力を最新の商品状態に適用し直します。競合した項目は、次の保存でこの入力に更新されます。続けますか？")) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(api(`${apiBase}/${encodeURIComponent(product.id)}`), { cache: "no-store", credentials: "same-origin" });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(apiErrorMessage(body, response.status));
      if (!isRecord(body) || !isRecord(body.product)) throw new Error("最新の商品状態を読み込めませんでした。");
      const latest = body.product as Product;
      const latestContent = contentFrom(latest);
      const latestTerms = publicationTermsForm(latest.saleTerms, latest.offers);
      const latestBaseline = {
        slug: latest.draft.slug,
        title: latest.draft.publicTitle,
        unitAmount: String(latest.draft.unitAmount),
        content: latestContent,
        terms: latestTerms,
        media: mediaForm(latest.media),
      };
      const localDraft = !adminDraft && editorSaved
        ? reapplyEditorItems(editorDraft, editorSaved, savedEditorForm(latest))
        : { slug, title, unitAmount, content, terms, media: mediaDraft };
      if (!adminDraft) applyEditorForm(localDraft);
      const localComparable = { ...localDraft, media: mediaForm(mediaDraft) };
      setProduct(latest);
      const href = hrefForPublishedDraft(latest);
      if (!adminDraft && (href || latest.status !== "PUBLISHED")) setKnownPublicHref(href);
      setConsentVersion(isRecord(body) && typeof body.publicationConsentVersion === "string" ? body.publicationConsentVersion : consentVersion);
      setBaseline(JSON.stringify(latestBaseline));
      if (canonicalJson(localComparable) === canonicalJson(latestBaseline)) clearLocal(storageNamespace, latest.id);
      else saveLocal(storageNamespace, latest.id, localDraft);
      setConflictProduct(null);
      setNotice("最新の保存状態を基準に、入力を保持しました。保存すると競合した項目をこの入力で更新します。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "最新状態を確認できませんでした。入力は保持しています。");
    } finally { setBusy(false); }
  }

  function discardEditorItem(item: EditorItem) {
    if (!editorBaseline) return;
    if (item === "guide") bookingGuide.reset();
    else if (item === "classification") classification.reset();
    else if (item === "members" && memberSelection.data) memberSelection.setSelected(memberSelection.data.selected);
    else if (item === "photos") applyEditorForm({ ...editorDraft, media: editorBaseline.media });
    else applyEditorForm(copyEditorItem(item, editorDraft, editorBaseline));
    if (item === "price") setPerOfferOpen(null);
    if (item === "photos") { setActivePhotoId(null); setSelectedPhoto(null); setPhotoRights(null); setSharedPhotoName(null); setPhotoAlt(""); setPhotoAltJa(""); setPhotoCredit(""); }
    setListingNotice("");
    setError("");
  }

  async function replaceDraftWithLatest() {
    if (!product || busy) return;
    if (!window.confirm("保存していない入力を破棄し、最新の保存内容に置き換えます。続けますか？")) return;
    await discardToLatest();
  }

  /** Reload the saved product and its auxiliary fields after an explicit discard or conflict resolution. */
  async function discardToLatest() {
    if (!product || busy) return;
    setBusy(true);
    setNotice("");
    try {
      const latest = await refresh(false);
      clearLocal(storageNamespace, latest.id);
      if (!adminDraft) { bookingGuide.reset(); await classification.reload(); await memberSelection.reload(false); }
      setError("");
      setNotice("最新の保存内容を読み込みました。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "最新状態を読み込めませんでした。入力は保持しています。");
    } finally { setBusy(false); }
  }

  async function changeState(action: "publish" | PublicationAction) {
    if (conflictProduct) { setError("別の更新との競合を解決してから、公開・停止を行ってください。"); return; }
    const hasUnsaved = adminDraft ? dirty : editorItems.some(draftItemChanged);
    if (!product || hasUnsaved || busy) { if (hasUnsaved) setError("公開・停止の前に、入力を保存してください。"); return; }
    if (action === "publish" && product.publicationBlockers.length > 0) {
      setError("保存済みの内容に未完了の公開条件があります。「次にすること」を確認してください。");
      return;
    }
    if (action === "publish" && adminDraft && (!sellerConfirmed || !publicationPhotoRightsConfirmed || !sellerConfirmationMethod)) {
      setError("販売者への確認方法、販売者確認済み、写真掲載権利確認済みをすべて確認してください。");
      return;
    }
    // The page's own dialog (HostConfirmDialog), not the browser's confirm(): nothing happens until its button is pressed.
    setStateConfirm(action);
  }

  async function runStateChange(action: "publish" | PublicationAction) {
    if (!product || (adminDraft ? dirty : editorItems.some(draftItemChanged)) || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      if (adminDraft && action === "stop") throw new Error("事務局は公開済み商品の停止を操作できません。");
      const publishBody = adminDraft
        ? { version: product.version, accepted: true, sellerConfirmationMethod, photoRightsConfirmed: true, consentVersion }
        : { version: product.version, consentVersion, accepted: true };
      // While bookings are open, a change to the page is sold as shown: it goes the way of 予約の受付を始める (the same call the
      // store treats as a re-publish of the open sale), so the current conditions are agreed to; the page alone would reuse the
      // consent given earlier and be refused with CONSENT_OUTDATED once the conditions have moved on.
      const wire: "publish" | PublicationAction = action === "publish-page" && (product.bookingOpen ?? product.status === "PUBLISHED") && !adminDraft ? "open-booking" : action;
      // 予約の受付を始める takes the same consent as the old one-step publish; the page alone and the stops take only the version.
      const body_ = wire === "publish" ? publishBody : wire === "open-booking" ? { version: product.version, consentVersion, accepted: true } : { version: product.version };
      const response = await fetch(api(`${apiBase}/${encodeURIComponent(product.id)}/${wire === "publish" ? "publish" : PUBLICATION_ACTION_PATH[wire]}`), { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body_) });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(apiErrorMessage(body, response.status));
      if (adminDraft) {
        setNotice("事務局の代理公開として公開しました。");
        router.push(page(experiencesBase));
        router.refresh();
        return;
      }
      const saved = (body as ProductResponse).product;
      setProduct(saved); setNotice(action === "publish" ? "公開しました。" : PUBLICATION_ACTION_NOTICE[action]);
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "処理結果を確認できませんでした。入力は保持しています。");
      try { await refresh(); } catch { /* State remains unchanged locally; retry after refresh. */ }
    } finally { setBusy(false); }
  }

  async function confirmAdminEnglish() {
    if (!adminDraft || !product || dirty || busy || translationBusy) {
      if (dirty) setError("英語原稿の確認前に入力を保存してください。");
      return;
    }
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(api(`${apiBase}/${encodeURIComponent(product.id)}/english-review`), {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: product.version, reviewed: true }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(apiErrorMessage(body, response.status));
      if (!isRecord(body) || !isRecord(body.product)) throw new Error("英語原稿の確認結果を読み取れませんでした。");
      setProduct((body as ProductResponse).product);
      setNotice(product.draft.content.japaneseOnly === true ? "現在の日本語原稿を事務局レビューとして確認しました。" : "現在の日英原稿を事務局レビューとして確認しました。");
      await refresh(false);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "英語原稿を確認できませんでした。"); }
    finally { setBusy(false); }
  }

  async function generateEnglish() {
    if (!product || translationBusy || busy) return;
    const japanese = japaneseSourceRef.current;
    if (!japanese.title.trim() || !japanese.lead.trim() || !japanese.description.trim()) { setError("日本語の商品名・紹介文・説明を入力してください。"); return; }
    const faqProblem = publicationFaqProblem(publicationFaqRows(japanese.faq), "日本語");
    if (faqProblem) { setError(faqProblem); return; }
    const snapshot = canonicalJson(japanese);
    const englishSnapshot = canonicalJson(englishDraftRef.current);
    setTranslationBusy(true); setError(""); setNotice("");
    try {
      if (adminDraft) throw new Error("代理登録では英語原稿を手入力し、事務局レビューとして確認してください。");
      const response = await fetch(api(`${apiBase}/${encodeURIComponent(product.id)}/translation`), { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ japanese }) });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(apiErrorMessage(body, response.status));
      const result = body as { sourceFingerprint?: unknown; english?: unknown };
      if (canonicalJson(japaneseSourceRef.current) !== snapshot) { setNotice("翻訳中に日本語原稿が変更されたため、結果を破棄しました。もう一度生成してください。"); return; }
      if (canonicalJson(englishDraftRef.current) !== englishSnapshot) { setNotice("翻訳中に英語原稿が編集されたため、結果を破棄しました。入力した英語は保持しています。"); return; }
      if (typeof result.sourceFingerprint !== "string" || !isRecord(result.english)) throw new Error("翻訳結果を確認できませんでした。原稿は変更していません。");
      const english = result.english as unknown as LocaleManuscript;
      const japaneseOnlyPage = content.japaneseOnly === true;
      const sourceFingerprint = result.sourceFingerprint;
      // The translation keeps the Japanese FAQ rows (the server checks the count); none removes the English FAQ.
      const apply = (base: Record<string, unknown>) => withPublicationFaq({
        ...base, lead: english.lead, description: english.description, facts: { language: english.language },
        highlights: english.highlights, included: english.included, notIncluded: english.notIncluded,
        knowBeforeYouGo: english.knowBeforeYouGo, notSuitableFor: english.notSuitableFor, timeline: english.timeline,
        // A Japanese-only page keeps the English title as a draft; its public title stays the Japanese one.
        ...(japaneseOnlyPage ? { enTitleDraft: english.title } : {}),
        translation: { sourceFingerprint, confirmedSourceFingerprint: null, confirmedEnglishFingerprint: null },
        // The English now follows this Japanese: the 「ずれ」 notice goes away.
        languageSync: { englishSourceFingerprint: sourceFingerprint },
      }, publicationFaqRows(english.faq));
      const item = translationItem;
      if (isManuscriptItem(item)) {
        const translated = { ...editorDraft, title: japaneseOnlyPage ? title : english.title, content: apply(content) };
        applyEditorForm(copyEditorItem(item, editorDraft, translated, editorDraft));
      } else {
        englishDraftRef.current = { title: english.title, content: apply(englishDraftRef.current.content) };
        if (!japaneseOnlyPage) setTitle(english.title);
        setContent(apply);
        setRestoredInput(true);
      }
      setNotice("日本語から翻訳しました。内容を確かめてから保存してください。");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "翻訳できませんでした。日本語原稿は保持しています。"); }
    finally { setTranslationBusy(false); }
  }

  /** 「英語から翻訳」: the English manuscript goes in, the Japanese comes back into the Japanese manuscript being edited. */
  async function generateJapanese() {
    if (!product || translationBusy || busy || adminDraft) return;
    const cleaned = withoutEmptyRowsIn(content);
    const english = englishPublicationManuscript(publicationEnglishTitle(content, title).trim(), cleaned);
    if (["title", "lead", "description"].some((key) => typeof english[key] !== "string" || !english[key].trim())) { setError("英語の体験名・ひとこと紹介・詳しい説明を入力してください。"); return; }
    const faqProblem = publicationFaqProblem(publicationFaqRows(english.faq), "英語");
    if (faqProblem) { setError(faqProblem); return; }
    const snapshot = canonicalJson(english);
    const japaneseSnapshot = canonicalJson(japaneseSourceRef.current);
    const currentEnglish = () => canonicalJson(englishPublicationManuscript(englishDraftRef.current.title.trim(), withoutEmptyRowsIn(englishDraftRef.current.content)));
    setTranslationBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(api(`${apiBase}/${encodeURIComponent(product.id)}/translation`), { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ english }) });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(apiErrorMessage(body, response.status));
      const result = body as { sourceFingerprint?: unknown; japanese?: unknown };
      if (currentEnglish() !== snapshot) { setNotice("翻訳中に英語原稿が変更されたため、結果を破棄しました。もう一度翻訳してください。"); return; }
      if (canonicalJson(japaneseSourceRef.current) !== japaneseSnapshot) { setNotice("翻訳中に日本語原稿が編集されたため、結果を破棄しました。入力した日本語は保持しています。"); return; }
      if (typeof result.sourceFingerprint !== "string" || !isRecord(result.japanese)) throw new Error("翻訳結果を確認できませんでした。原稿は変更していません。");
      const next = japaneseManuscript({ ja: result.japanese });
      const sourceFingerprint = result.sourceFingerprint;
      const translated = {
        ...editorDraft, title: content.japaneseOnly === true ? next.title : title,
        content: withLanguageSync({ ...content, [content.englishOnly === true ? "jaDraft" : "ja"]: next, translation: { sourceFingerprint: null, confirmedSourceFingerprint: null } }, "en", sourceFingerprint),
      };
      const item = translationItem;
      if (isManuscriptItem(item)) applyEditorForm(copyEditorItem(item, editorDraft, translated, editorDraft));
      else { applyEditorForm(translated); setRestoredInput(true); }
      setNotice("英語から翻訳しました。内容を確かめてから保存してください。");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "翻訳できませんでした。英語原稿は保持しています。"); }
    finally { setTranslationBusy(false); }
  }

  async function confirmEnglish() {
    if (adminDraft || translationBusy || busy) return;
    setError(""); setNotice("");
    try {
      const confirmation = await confirmPublicationEnglish(() => ({
        japanese: japaneseSourceRef.current,
        english: englishPublicationManuscript(englishDraftRef.current.title, englishDraftRef.current.content),
      }));
      setContent((current) => ({ ...current, translation: confirmation }));
      setNotice("現在の日英原稿を確認しました。保存後に公開できます。");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "確認できませんでした。原稿は保持しています。"); }
  }

  /** 体験を作成 (host): the dialog asks the language, the name and the adult price; the address is made from the name. */
  async function createHostProduct(event: React.FormEvent) {
    event.preventDefault();
    const name = createTitle.trim();
    const price = asPublicationPrice(createPrice);
    if (busy || !name || price === null) return;
    setBusy(true); setError(""); setNotice("");
    // English-only: the Japanese stays empty. Japanese-only: the name is the Japanese title. Both: the same name until it is written in each.
    const draftContent = createListing.ja
      ? { ...blankContent, ...(createListing.en ? {} : { japaneseOnly: true }), ja: { ...blankJapanese, title: name } }
      : { ...blankContent, englishOnly: true };
    let address = publicationSlugFromTitle(name);
    const post = (slugValue: string) => fetch(api(apiBase), { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug: slugValue, publicTitle: name, content: draftContent, currency: "JPY", unitAmount: price }) });
    try {
      let response = await post(address);
      if (response.status === 409) { address = publicationSlugRetry(address); response = await post(address); }
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(apiErrorMessage(body, response.status));
      router.replace(page(`${experiencesBase}/${encodeURIComponent((body as ProductResponse).product.id)}`));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "作成結果を確認できませんでした。入力を保持しています。");
      // A lost response can still have created the product. Reconcile by the unique seller slug before retry.
      try {
        const listResponse = await fetch(api(apiBase), { cache: "no-store", credentials: "same-origin" });
        const listBody = await listResponse.json().catch(() => null);
        const found = isRecord(listBody) && Array.isArray(listBody.products) ? (listBody.products as Product[]).find((item) => item.draft.slug === address) : undefined;
        if (found) router.replace(page(`${experiencesBase}/${encodeURIComponent(found.id)}`));
      } catch { /* Keep the entered form; an explicit retry can reconcile again. */ }
    } finally { setBusy(false); }
  }

  function closeCreateDialog() {
    if (!createOpen) return;
    setCreateOpen(false);
    if (hostCreate) router.replace(page(experiencesBase));
  }

  /**
   * 「ページを公開する」 / 「予約の受付を始める」 (#706): save first when there is something unsaved, then either say what is still
   * missing or ask for the confirmation. The page alone needs only the page's reasons (while bookings are open it needs the
   * booking's too: the store moves the page and the sale together); starting bookings needs both.
   */
  async function requestPublish(action: Extract<PublicationAction, "publish-page" | "open-booking">) {
    if (!product || busy || conflictProduct || product.status === "SUSPENDED") return;
    let current = product;
    // Manuscripts that were saved without a confirmation (the old 「英語を確認」) get it from this press: no edit is needed for it.
    const confirmManuscripts = content.japaneseOnly !== true && (current.publicationBlockers ?? []).includes("MANUSCRIPT_REQUIRED");
    const pending = editorItems.find(draftItemChanged);
    if (pending) { navigation.request(pending); return; }
    if (workspaceMediaDirty || confirmManuscripts) {
      const savedProduct = await saveAll(undefined, { confirmManuscripts });
      if (!savedProduct) return;
      current = savedProduct;
    }
    const split = splitBlockers(current);
    const selling = current.bookingOpen ?? current.status === "PUBLISHED";
    const needs = action === "open-booking" || selling ? [...split.page, ...split.booking] : split.page;
    if (needs.length > 0) { setBlockerScope(action === "open-booking" ? "booking" : "page"); setBlockerDialog(true); return; }
    setStateConfirm(action);
  }

  /** 「日本語から翻訳」(into the English tab) or 「英語から翻訳」(into the Japanese tab): always explains the target and replacement before translating. */
  function requestTranslation(into: "en" | "ja", item: EditorItem | null = null) {
    setTranslationItem(item);
    setTranslateConfirm(into);
  }

  async function switchManagedSalesPlan() {
    const state = product?.salesPlan;
    if (!product || !state || busy) return;
    const pending = state.pending;
    if (pending ? !state.transitionCommandId : !ownerSalesPlanAccepted || ownerSalesPlan === state.current.plan) return;
    const agreementVersion = pending?.agreementVersion ?? product.ownerSalesPlanAgreementVersion;
    if (!agreementVersion) return;
    const commandId = state.transitionCommandId ?? salesPlanCommandId ?? crypto.randomUUID();
    const targetPlan = pending?.plan ?? ownerSalesPlan;
    const readBack = async () => {
      const updated = await refresh(false, dirty);
      if (dirty) setProduct((current) => current ? { ...current, salesPlan: updated.salesPlan } : current);
      if (updated.salesPlan?.phase === "ACTIVE" && updated.salesPlan.current.plan === targetPlan) {
        setSalesPlanCommandId(null); setOwnerSalesPlanAccepted(false);
      }
    };
    setSalesPlanCommandId(commandId); setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(api(`${apiBase}/${encodeURIComponent(product.id)}/sales-plan`), {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ commandId, expectedVersion: state.version, plan: targetPlan, agreementVersion }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(apiErrorMessage(body, response.status));
      await readBack();
      setNotice("販売プランを切り替えました。URL・商品・開催枠・在庫は引き継ぎ、以後の新規予約は選択した料率で本人のStripe口座に決済します。");
    } catch (reason) {
      await readBack().catch(() => undefined);
      setError(reason instanceof Error ? reason.message : "切替結果を確認できませんでした。同じ操作として再確認してください。");
    } finally { setBusy(false); }
  }

  /** 「サポート 15%（NIHO が代金を受け取る）」を選ぶ (#725). The same command ID is kept until the result is read back. */
  async function chooseAgentSales() {
    const offer = product?.agentSales;
    if (!product || !offer || busy || !agentConsentAccepted) return;
    const commandId = agentCommandId ?? crypto.randomUUID();
    setAgentCommandId(commandId); setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(api(`${apiBase}/${encodeURIComponent(product.id)}/agent-sales`), {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ commandId, expectedStateVersion: product.salesPlan?.version ?? null, agreementVersion: offer.agreementVersion, accepted: true }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (response.status === 401 && typeof body === "object" && body !== null && (body as { error?: { code?: unknown; href?: unknown } }).error?.code === "REAUTH_REQUIRED") {
        const href = (body as { error: { href?: unknown } }).error.href;
        if (typeof href === "string" && href.startsWith("/")) { window.location.assign(href); return; }
      }
      if (!response.ok) { if (response.status !== 408 && response.status < 500) setAgentCommandId(null); throw new Error(apiErrorMessage(body, response.status)); }
      setAgentCommandId(null); setAgentConsentAccepted(false);
      await refresh(false, dirty);
      setNotice("「サポート 15%（NIHO が代金を受け取る）」を選びました。予約の受付は、公開の手順から始められます。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "結果を確認できませんでした。もう一度お試しください。");
    } finally { setBusy(false); }
  }

  /** 「NIHOサポート 15%」を選ぶ (#507). The same command ID is kept until the result is read back. */
  async function chooseNihoSupportSales() {
    const offer = product?.nihoSupportSales;
    const stopped = product?.salesPlan?.pending?.plan === "NIHO_SUPPORT_15" && product.salesPlan.transitionCommandId !== null && product.salesPlan.phase !== "ACTIVE";
    if (!product || !offer || busy || (!stopped && !nihoSupportConsentAccepted)) return;
    const commandId = (stopped ? product.salesPlan?.transitionCommandId : null) ?? nihoSupportCommandId ?? crypto.randomUUID();
    const agreementVersion = stopped ? product.salesPlan!.pending!.agreementVersion : offer.agreementVersion;
    setNihoSupportCommandId(commandId); setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(api(`${apiBase}/${encodeURIComponent(product.id)}/niho-support-sales`), {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ commandId, expectedStateVersion: product.salesPlan?.version ?? null, agreementVersion, accepted: true,
          acceptanceMode: stopped ? product.salesPlan!.pending!.acceptanceMode : nihoSupportAcceptanceMode }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (response.status === 401 && typeof body === "object" && body !== null && (body as { error?: { code?: unknown; href?: unknown } }).error?.code === "REAUTH_REQUIRED") {
        const href = (body as { error: { href?: unknown } }).error.href;
        if (typeof href === "string" && href.startsWith("/")) { window.location.assign(href); return; }
      }
      if (!response.ok) { if (response.status !== 408 && response.status < 500) setNihoSupportCommandId(null); throw new Error(apiErrorMessage(body, response.status)); }
      setNihoSupportCommandId(null); setNihoSupportConsentAccepted(false);
      await refresh(false, dirty);
      setNotice("「NIHOサポート 15%」を選びました。予約の受付は、公開の手順から始められます。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "結果を確認できませんでした。もう一度お試しください。");
    } finally { setBusy(false); }
  }

  /** 「独立 10%（自分の Stripe で販売）」を選ぶ・代理受領から切り替える (3c-2, #726). The same command ID is kept until the result is read back. */
  async function chooseIndependentSales() {
    const offer = product?.independentSales;
    const stopped = product?.salesPlan?.pending?.plan === "INDEPENDENT_10" && product.salesPlan.transitionCommandId !== null && product.salesPlan.phase !== "ACTIVE";
    if (!product || !offer || busy || (!stopped && !independentConsentAccepted)) return;
    // A switch that stopped half way is finished with its own command and the terms it began with; a new choice keeps one command until it is read back.
    const commandId = (stopped ? product.salesPlan?.transitionCommandId : null) ?? independentCommandId ?? crypto.randomUUID();
    const agreementVersion = stopped ? product.salesPlan!.pending!.agreementVersion : offer.agreementVersion;
    setIndependentCommandId(commandId); setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(api(`${apiBase}/${encodeURIComponent(product.id)}/independent-sales`), {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ commandId, expectedStateVersion: product.salesPlan?.version ?? null, agreementVersion, accepted: true }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (response.status === 401 && typeof body === "object" && body !== null && (body as { error?: { code?: unknown; href?: unknown } }).error?.code === "REAUTH_REQUIRED") {
        const href = (body as { error: { href?: unknown } }).error.href;
        if (typeof href === "string" && href.startsWith("/")) { window.location.assign(href); return; }
      }
      if (!response.ok) { if (response.status !== 408 && response.status < 500) setIndependentCommandId(null); throw new Error(apiErrorMessage(body, response.status)); }
      setIndependentCommandId(null); setIndependentConsentAccepted(false);
      await refresh(false, dirty);
      setNotice("「独立 10%（自分の Stripe で販売）」を選びました。予約の受付は、公開の手順から始められます。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "結果を確認できませんでした。もう一度お試しください。");
    } finally { setBusy(false); }
  }

  async function uploadPhoto(): Promise<boolean> {
    if (!product || !selectedPhoto || !rightsConfirmed || busy || conflictProduct) return false;
    setBusy(true); setError(""); setNotice("");
    try {
      // A Japanese-only page asks for one description: the upload API wants both, so the English one is the same sentence.
      const altEnglish = !adminDraft && !listing.en ? photoAltJa : photoAlt;
      const response = await fetch(api(`${apiBase}/${encodeURIComponent(product.id)}/media`), { method: "POST", credentials: "same-origin", headers: { "content-type": selectedPhoto.type, "x-experience-photo-rights-confirmed": "true", "x-experience-photo-alt-text-utf8-base64url": base64UrlUtf8(altEnglish), "x-experience-photo-alt-text-ja-utf8-base64url": base64UrlUtf8(!adminDraft && !listing.ja ? photoAlt : photoAltJa), "x-experience-media-placement": "GALLERY", ...(photoCredit.trim() ? { "x-experience-photo-credit-utf8-base64url": base64UrlUtf8(photoCredit.trim()) } : {}) }, body: selectedPhoto });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) throw new Error(apiErrorMessage(body, response.status));
      const next = (body as ProductResponse).product;
      setProduct(next);
      if (adminDraft) setMediaDraft(next.media);
      else {
        // Upload commits immediately. Keep the sheet's unsaved changes independently of that write.
        const known = new Set(product.media.map((photo) => photo.id));
        const added = next.media.filter((photo) => !known.has(photo.id));
        setMediaDraft([...mediaDraft, ...added]);
        const saved = savedEditorForm(next);
        setBaseline(JSON.stringify({ ...saved, media: mediaForm(next.media) }));
      }
      if (!adminDraft && next.status === "PUBLISHED") setMediaNeedsPublication(true);
      setNotice(adminDraft ? "体験写真を追加しました。保存すると公開中の商品にも反映されます。" : "写真を追加しました。");
      setSelectedPhoto(null); setSharedPhotoName(null); setPhotoRights(null); setPhotoAlt(""); setPhotoAltJa(""); setPhotoCredit("");
      return true;
    } catch (reason) { setError(reason instanceof Error ? reason.message : "写真を追加できませんでした。選択した写真と入力を保持しています。"); return false; }
    finally { setBusy(false); }
  }

  if (adminCreate) return <HostPageBody><PageHead title="商品の代理登録" /><form onSubmit={createProduct} className={`${HOST_SURFACE} space-y-5 p-4 md:p-6`}>
    <p className="text-sm text-ink-soft">{adminDraft ? "選択した運営登録済み販売者へ、非公開の商品下書きを作成します。販売者へ確認後、通常公開と同じ条件を満たす未公開draftだけを事務局判断で代理公開できます。" : "新しい商品をExperienceに下書き保存します。公開前の入力は公開されません。"}</p>
    {error ? <p role="alert" className="rounded-xl bg-rose-50 p-3 text-rose-900"><HostErrorMessage text={error} /></p> : null}
    <Field label="公開URL用の英数字slug" value={slug} onChange={setSlug} placeholder="kamakura-community-dinner" />
    <Field label="商品名（公開用）" value={title} onChange={setTitle} />
    <Field label="大人1人の基本料金（税込・円）" value={unitAmount} onChange={setUnitAmount} />
    {adminDraft ? <fieldset className="space-y-3 rounded-xl border border-line p-4">
      <legend className="px-1 font-extrabold">販売方式</legend>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={createManagedSales} disabled={!managedSalesAvailable} onChange={(event) => setCreateManagedSales(event.target.checked)} className="mt-1" />
        <span><strong>この体験をNIHO完全代行（20%）で販売する</strong><br />NIHO名義で決済し、ホストの受取口座登録は不要です。</span>
      </label>
      {createManagedSales ? <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-bold sm:col-span-2">
          予約の受付方法
          <select required className="rounded-xl border border-line bg-white px-3 py-2 font-normal"
            value={createManagedAcceptanceMode}
            onChange={(event) => setCreateManagedAcceptanceMode(event.target.value === "INSTANT" || event.target.value === "APPROVAL" ? event.target.value : "")}>
            <option value="">選択してください</option>
            <option value="INSTANT">即時決済（有料は支払い完了で予約確定）</option>
            <option value="APPROVAL">承認後に決済（申込時はカード不要・事務局が支払URLを案内）</option>
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm font-bold sm:col-span-2">
          <input type="checkbox" checked={createManagedPrivateGroup}
            onChange={(event) => setCreateManagedPrivateGroup(event.target.checked)} />
          開催枠ごとに1組貸切にする
        </label>
        <p className="text-sm sm:col-span-2">提供報酬は開催月末締め・翌月末日払いです。銀行休業日は前営業日までに振り込みます。</p>
        <label className="flex items-start gap-2 text-sm font-bold sm:col-span-2">
          <input type="checkbox" className="mt-1" checked={createManagedAgreementConfirmed}
            onChange={(event) => setCreateManagedAgreementConfirmed(event.target.checked)} />
          ホストに書面・メッセージで条件を明示し、合意を確認しました。
        </label>
      </div> : null}
      {!managedSalesAvailable ? <p className="text-sm text-amber-900">完全代行の決済設定が揃うと選択できます。</p> : null}
    </fieldset> : null}
    <p className="text-sm text-muted">無料体験は0円、有料体験は50円以上で入力してください。作成後に開催日程と販売条件を設定します。</p>
    <button disabled={busy || !slug.trim() || !title.trim() || asPublicationPrice(unitAmount) === null || (createManagedSales && !managedDraftReady)} className={consoleButtonClass("primary")}>{busy ? "作成中…" : "下書きを作成"}</button>
  </form></HostPageBody>;

  if (!productId) return <HostPageBody>
    <PageHead title={adminDraft ? "代理登録の商品" : "体験"} dock={!adminDraft}>
      {!adminDraft ? <button type="button" aria-label="体験を作成" className="flex size-11 items-center justify-center rounded-full bg-[#f2f2ef] hover:bg-line md:w-auto md:px-4" onClick={() => setCreateOpen(true)}><HostIcon name="plus" outline className="size-[22px]" /><span className="max-md:sr-only md:ml-1">体験を作成</span></button> : null}
    </PageHead>
    {pageNotice ? <p role="alert" className="mb-4 rounded-2xl bg-warn-pale px-4 py-3 text-warn">{pageNotice}</p> : null}
    {!adminDraft && owner ? <HostPublishProgress hostName="このホスト" linkProviderId={providerId} providerId={providerId} initialProducts={progressProductsFrom({ products })} /> : null}
    <section aria-label="体験の一覧" className={adminDraft ? `${HOST_SURFACE} p-4 md:p-6` : ""}>
      {adminDraft ? <div className="mb-4 flex items-center justify-between gap-3"><p className="text-ink-soft">事務局が作成した、一度も公開していない下書き</p><Link className={consoleButtonClass("primary")} href={createHref}>商品を代理登録</Link></div> : null}
      {error && !(createOpen && !adminDraft) ? <p role="alert" className={`mb-3 rounded-xl p-3 ${adminDraft ? "bg-rose-50 text-rose-900" : "bg-danger-pale text-danger"}`}><HostErrorMessage text={error} /></p> : null}
      {products.length ? <ul className={adminDraft ? "divide-y divide-line" : "grid gap-7 md:grid-cols-2 lg:grid-cols-3"}>
        {products.map((item) => {
          if (adminDraft) return <li key={item.id} className="flex items-center justify-between gap-3 py-3"><div className="min-w-0"><Link className="font-extrabold underline-offset-2 hover:underline" href={page(`${experiencesBase}/${encodeURIComponent(item.id)}`)}>{item.draft.publicTitle || "題名なし"}</Link><p className="text-sm text-muted">{item.draft.slug}</p></div><span className="rounded-full bg-sand px-2.5 py-1 text-xs font-extrabold">{STATUS_COPY[item.status]}</span></li>;
          const language = publicationListing(item.draft.content);
          const languageLabel = language.en && language.ja ? "英語・日本語" : language.en ? "英語" : "日本語のみ";
          const bookingOpen = item.bookingOpen ?? item.status === "PUBLISHED";
          const statusLabel = publicationStatusLabel(item.status, bookingOpen);
          const pendingChanges = item.status === "PUBLISHED" && (item.publicationNeedsUpdate || (bookingOpen && (item.publicationBlockers ?? []).length > 0));
          const statusTone = item.status === "PUBLISHED" ? "bg-leaf-pale text-moss" : item.status === "DRAFT" ? "bg-sand text-ink-soft" : item.status === "RESTART_REQUIRED" ? "bg-warn-pale text-warn" : "bg-danger-pale text-danger";
          const cover = item.media.find((asset) => asset.placement === "GALLERY" || !asset.placement);
          const pill = <span className={`inline-flex h-[26px] shrink-0 items-center gap-1.5 rounded-full px-[11px] text-xs font-extrabold whitespace-nowrap before:size-1.5 before:rounded-full before:bg-current before:content-[''] ${statusTone}`}>{statusLabel}</span>;
          const changed = pendingChanges ? <span className="inline-flex h-[26px] shrink-0 items-center rounded-full bg-warn-pale px-[11px] text-xs font-extrabold whitespace-nowrap text-warn">未反映の変更あり</span> : null;
          return <li key={item.id} className="relative min-w-0">
            <div className="relative aspect-[1/0.93] overflow-hidden rounded-[26px] bg-sand">
              {cover ? <Image src={cover.previewUrl} alt="" fill sizes="(max-width: 767px) calc(100vw - 48px), (max-width: 1023px) 45vw, 30vw" unoptimized className="object-cover" /> : null}
              <div className="absolute top-3.5 left-3.5 flex flex-col items-start gap-1.5">{pill}{changed}</div>
            </div>
            <Link href={page(`${experiencesBase}/${encodeURIComponent(item.id)}`)} className="mt-3 block min-h-6 text-base leading-[1.4] font-medium [overflow-wrap:anywhere] after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:rounded-[26px] focus-visible:after:outline-3 focus-visible:after:outline-moss">{item.draft.publicTitle || "題名なし"}</Link>
            <p className="text-sm leading-normal text-muted">大人1人 ¥{item.draft.unitAmount.toLocaleString("ja-JP")} ・ {languageLabel}</p>
          </li>;
        })}
      </ul> : <p className="py-6 text-center text-muted">{error ? "商品を読み込めませんでした。" : "まだ体験がありません。"}</p>}
    </section>
  {!adminDraft ? <EditorDialog open={createOpen} onClose={closeCreateDialog} title="体験を作成">
    <form onSubmit={(event) => void createHostProduct(event)} className="space-y-1">
      <EditorCheckList legend="掲載言語" info="英語ページは海外からの旅行者向け、日本語ページは日本語で探す人向けです。両方作ることも、片方だけにすることもできます。選んだ言語の原稿が必要です。掲載をやめた言語のページは、次の公開から表示されなくなります。"
        onChange={(key, checked) => { const next = { ...createListing, [key]: checked }; if (!next.en && !next.ja) { setListingNotice("掲載言語は1つ以上必要です"); return; } setListingNotice(""); setCreateListing(next); }}
        options={[{ key: "en", label: "英語", checked: createListing.en }, { key: "ja", label: "日本語", checked: createListing.ja }]} />
      {listingNotice ? <p role="status" className="text-sm font-bold text-warn">{listingNotice}</p> : null}
      <EditorField label="体験名" value={createTitle} onChange={setCreateTitle} autoFocus />
      <EditorField label="大人1人の料金（税込・円）" value={createPrice} onChange={setCreatePrice} inputMode="numeric" info="無料の体験は0円にします。有料は50円以上にしてください。" />
      {error ? <p role="alert" className="rounded-xl bg-danger-pale p-3 text-danger"><HostErrorMessage text={error} /></p> : null}
      <div className="flex justify-end gap-2 pt-4">
        <button type="button" className={consoleButtonClass("secondary")} onClick={closeCreateDialog}>やめる</button>
        <button type="submit" disabled={busy || !createTitle.trim() || asPublicationPrice(createPrice) === null} className={consoleButtonClass("primary")}>{busy ? "作成中…" : "作成"}</button>
      </div>
    </form>
  </EditorDialog> : null}
  </HostPageBody>;

  if (!product) return <HostPageBody><PageHead title="体験を読み込み中" />{error ? <p role="alert" className="rounded-xl bg-rose-50 p-3 text-rose-900"><HostErrorMessage text={error} /></p> : <p>商品を読み込んでいます…</p>}<button type="button" className={consoleButtonClass("secondary")} onClick={() => void refresh().catch((reason) => setError(reason instanceof Error ? reason.message : "読み込みに失敗しました。"))}>再読み込み</button></HostPageBody>;

  const textField = (key: string, label: string, value: string, rows = 3) => <Field label={label} value={value} multiline rows={rows} onChange={(next) => updateEnglishContent(key, next)} />;
  const listField = (key: string, label: string) => <Field label={label} value={lines(content[key])} multiline rows={3} onChange={(next) => updateEnglishContent(key, next.split("\n").filter((item) => item.trim().length > 0))} />;
  const galleryMedia = mediaDraft.filter((item) => item.placement === "GALLERY");
  const calendarHref = adminDraft ? `${experiencesBase}/${encodeURIComponent(product.id)}/calendar` : page(`/host/calendar?experience=${encodeURIComponent(product.id)}`);
  const savedBlockers = product.publicationBlockers ?? [];
  /** The shared publication rules behind the one next-action band and the status popover (#706, #749). */
  const stages = publicationStages({
    status: product.status, publicationBlockers: savedBlockers, pageBlockers: product.pageBlockers, bookingBlockers: product.bookingBlockers,
    bookingOpen: product.bookingOpen, publicationNeedsUpdate: product.publicationNeedsUpdate, dirty: needsSave, conflict: !!conflictProduct,
    confirmManuscriptsOnPress: content.japaneseOnly !== true,
  });
  const bookingIsOpen = product.bookingOpen ?? product.status === "PUBLISHED";
  const canPublish = !conflictProduct && publicationCanPublish({ dirty, blockers: savedBlockers, suspended: product.status === "SUSPENDED" });
  // The current draft address is not a safe link while a different version is live.
  const publicHref = product.status === "PUBLISHED" ? hrefForPublishedDraft(product) ?? knownPublicHref : null;
  const nextActionControl = dirty ? <button type="button" disabled={busy || !!conflictProduct} className={consoleButtonClass("primary")} onClick={() => void saveAll()}>入力を保存</button>
    : !product.adminEnglishReview?.reviewed ? <button type="button" disabled={busy} className={consoleButtonClass("primary")} onClick={() => void confirmAdminEnglish()}>{product.draft.content.japaneseOnly === true ? "事務局として日本語原稿を確認" : "事務局として英語原稿を確認"}</button>
      : savedBlockers.length === 0 ? <button type="button" disabled={busy || !canPublish || !sellerConfirmed || !publicationPhotoRightsConfirmed || !sellerConfirmationMethod} className={consoleButtonClass("primary")} onClick={() => void changeState("publish")}>事務局として代理公開</button>
        : <Link className={consoleButtonClass("primary")} href={calendarHref}>開催枠を確認</Link>;
  const nextActionText = conflictProduct ? "競合を解消してから保存・公開できます。現在の入力は保持しています。"
    : dirty ? "代理登録中の入力を保存してください。"
      : !product.adminEnglishReview?.reviewed ? (product.draft.content.japaneseOnly === true ? "現在の日本語原稿を事務局レビューとして確認してください。" : "現在の日英原稿を事務局レビューとして確認してください。")
        : savedBlockers.length ? "通常公開と同じ未完了条件を解消してください。" : "販売者への確認方法と写真掲載権利を記録すると、事務局として代理公開できます。";
  const timelineSection = (locale: "en" | "ja", items: TimelineItem[]) => <section className="space-y-3 rounded-xl border border-line p-3">
    <div className="flex items-center justify-between gap-3"><h3 className="font-bold">{locale === "ja" ? "当日の流れ（日本語）" : "Schedule of the experience (English)"}</h3><button type="button" disabled={busy} className={consoleButtonClass("secondary", "sm")} onClick={() => addTimeline(locale)}>項目を追加</button></div>
    {items.map((item, index) => <div key={`${locale}-${index}`} className="grid gap-3 rounded-xl bg-sand/40 p-3 md:grid-cols-2">
      <Field label={locale === "ja" ? "時刻・目安（日本語）" : "Time or duration"} value={item.time} onChange={(next) => updateTimeline(locale, index, "time", next)} />
      <Field label={locale === "ja" ? "見出し（日本語）" : "Heading (English)"} value={item.title} onChange={(next) => updateTimeline(locale, index, "title", next)} />
      <Field label={locale === "ja" ? "説明（日本語）" : "Description (English)"} value={item.text} multiline rows={2} onChange={(next) => updateTimeline(locale, index, "text", next)} />
      <label className="block text-sm font-bold text-ink-soft">{locale === "ja" ? "添える写真" : "Photo"}<select value={item.photoIndex ?? ""} onChange={(event) => updateTimeline(locale, index, "photoIndex", event.target.value === "" ? null : Number(event.target.value))} className="mt-1 block w-full rounded-xl border border-line bg-white px-3 py-2"><option value="">指定しない</option>{galleryMedia.map((photo) => <option key={photo.id} value={photo.sourcePosition}>{photo.altText || photo.altTextJa || "写真"}</option>)}</select></label>
      <button type="button" disabled={busy} className={`${consoleButtonClass("ghost", "sm")} justify-self-start`} onClick={() => removeTimeline(locale, index)}>この項目を削除</button>
    </div>)}
    {!items.length ? <p className="text-sm text-muted">当日の流れを表示する場合は項目を追加してください。</p> : null}
  </section>;
  const faqSection = (locale: "en" | "ja") => {
    const rows = publicationFaqRows(locale === "ja" ? (isRecord(content.ja) ? content.ja.faq : undefined) : content.faq);
    const language = locale === "ja" ? "日本語" : "英語";
    const problem = publicationFaqProblem(rows, language);
    const full = rows.length >= PUBLICATION_FAQ_LIMITS.maxItems;
    const change = (index: number, key: keyof PublicationFaqRow, value: string) => updateFaq(locale, rows.map((row, at) => at === index ? { ...row, [key]: value } : row));
    return <section className="space-y-3 rounded-xl border border-line p-3" aria-labelledby={`publication-faq-${locale}`}>
      <div className="flex flex-wrap items-center justify-between gap-3"><h3 id={`publication-faq-${locale}`} className="font-bold">よくある質問（{language}・任意）</h3><button type="button" disabled={busy || full} className={consoleButtonClass("secondary", "md", "min-h-11")} onClick={() => updateFaq(locale, [...rows, { question: "", answer: "" }])}>質問を追加</button></div>
      <p className="text-xs text-muted">{locale === "ja" ? "予約前によく聞かれることを質問と答えの組で書きます。書かなければ公開ページに表示しません。" : "英語ページに表示する質問と答えです。日本語から英語案を作成すると翻訳案が入ります。"}最大{PUBLICATION_FAQ_LIMITS.maxItems}件、質問{PUBLICATION_FAQ_LIMITS.questionMaxLength}文字・答え{PUBLICATION_FAQ_LIMITS.answerMaxLength}文字まで。</p>
      {rows.map((row, index) => <div key={`${locale}-faq-${index}`} className="grid gap-2 rounded-xl bg-sand/40 p-3">
        <Field label={`質問${index + 1}（${language}）`} value={row.question} onChange={(next) => change(index, "question", next)} />
        <p className={`text-right text-xs ${row.question.length > PUBLICATION_FAQ_LIMITS.questionMaxLength ? "font-bold text-danger" : "text-muted"}`}>{row.question.length}/{PUBLICATION_FAQ_LIMITS.questionMaxLength}文字</p>
        <Field label={`答え${index + 1}（${language}）`} value={row.answer} multiline rows={3} onChange={(next) => change(index, "answer", next)} />
        <p className={`text-right text-xs ${row.answer.length > PUBLICATION_FAQ_LIMITS.answerMaxLength ? "font-bold text-danger" : "text-muted"}`}>{row.answer.length}/{PUBLICATION_FAQ_LIMITS.answerMaxLength}文字</p>
        <button type="button" disabled={busy} className={`${consoleButtonClass("ghost", "md", "min-h-11")} justify-self-start`} onClick={() => updateFaq(locale, rows.filter((_, at) => at !== index))}>この質問を削除</button>
      </div>)}
      {full ? <p className="text-sm text-muted">質問は{PUBLICATION_FAQ_LIMITS.maxItems}件まで追加できます。</p> : null}
      <p aria-live="polite" className="text-sm font-bold text-danger">{problem ?? ""}</p>
    </section>;
  };
  const updatePhoto = (id: string, patch: Partial<Pick<Media, "altText" | "altTextJa" | "publicCredit">>) => setMediaDraft((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item));
  const movePhoto = (id: string, direction: -1 | 1) => setMediaDraft((current) => {
    const gallery = current.filter((item) => item.placement === "GALLERY");
    const index = gallery.findIndex((item) => item.id === id);
    const nextIndex = index + direction;
    if (index < 0 || nextIndex < 0 || nextIndex >= gallery.length) return current;
    [gallery[index], gallery[nextIndex]] = [gallery[nextIndex]!, gallery[index]!];
    let cursor = 0;
    return current.map((item) => item.placement === "GALLERY" ? gallery[cursor++]! : item);
  });
  const removePhoto = (id: string) => {
    const photo = mediaDraft.find((item) => item.id === id);
    if (!photo) return;
    setMediaDraft((current) => current.filter((item) => item.id !== id));
    if (!adminDraft || photo.placement !== "GALLERY") return;
    updateEnglishContent("timeline", timelineItems(content.timeline).map((item) => item.photoIndex === photo.sourcePosition ? { ...item, photoIndex: null } : item));
    const japanese = japaneseManuscript(content);
    updateJapanese("timeline", japanese.timeline.map((item) => item.photoIndex === photo.sourcePosition ? { ...item, photoIndex: null } : item));
    if (isRecord(content.meetingPoint) && content.meetingPoint.exteriorPhotoIndex === photo.sourcePosition) updateContent("meetingPoint", { ...content.meetingPoint, exteriorPhotoIndex: null });
  };

  if (!adminDraft) {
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
    type TextKey = "title" | "lead" | "description" | "language";
    type RowKey = "highlights" | "included" | "notIncluded" | "knowBeforeYouGo" | "notSuitableFor";
    const NAME = { en: "英語", ja: "日本語" } as const;
    const japaneseOnly = content.japaneseOnly === true;
    const L: "en" | "ja" = editorLocale ?? (listing.en ? "en" : "ja");
    const O: "en" | "ja" = L === "en" ? "ja" : "en";
    const englishWritten = manuscriptHasContent(english);
    const japaneseWritten = manuscriptHasContent(japanese);
    // 英語と日本語の両方を掲載するときだけ: the tab of the language that follows the other is told when the source moved on.
    const sync = readLanguageSync(content);
    const syncCurrent = sync.source === "ja" ? japaneseFingerprint : englishFingerprint;
    const languageStale = languageSyncOutOfSync({ listing, japaneseWritten, englishWritten, remembered: sync.remembered, current: syncCurrent });
    const staleTab = languageSyncFollower(sync.source);
    const manuscriptOf = (locale: "en" | "ja") => (locale === "ja" ? japanese : english);
    const setText = (key: TextKey, next: string) => {
      if (L === "ja") updateJapanese(key, next);
      else if (key === "title") updateEnglishTitle(next);
      else if (key === "language") updateEnglishContent("facts", { ...(isRecord(content.facts) ? content.facts : {}), language: next });
      else updateEnglishContent(key, next);
    };
    const setRows = (key: RowKey, next: string[]) => { if (L === "ja") updateJapanese(key, next); else updateEnglishContent(key, next); };
    const manuscriptField = (label: string, key: TextKey, rows: number, size: string) =>
      <textarea aria-label={label} placeholder={`${label}を入力`} rows={rows} value={manuscriptOf(L)[key]}
        onChange={(event) => setText(key, event.target.value)}
        className={`block w-full resize-y bg-canvas py-2 text-ink placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-moss ${size}`} />;
    const rowsEditor = (label: string, key: RowKey, small?: string) => (
      <EditorRows label={label} small={small} values={manuscriptOf(L)[key]} onChange={(next) => setRows(key, next)} disabled={busy} />
    );
    const reorderPhotos = (id: string, to: number) => setMediaDraft((current) => {
      const gallery = current.filter((item) => item.placement === "GALLERY");
      const from = gallery.findIndex((item) => item.id === id);
      if (from < 0 || to < 0 || to >= gallery.length || from === to) return current;
      const [photo] = gallery.splice(from, 1);
      gallery.splice(to, 0, photo!);
      let cursor = 0;
      return current.map((item) => item.placement === "GALLERY" ? gallery[cursor++]! : item);
    });
    const openPhotoDialog = () => {
      setPhotoRights(null);
      setPhotoDialog("gallery");
    };
    const activeIndex = mediaDraft.findIndex((item) => item.id === activePhotoId);
    const activePhoto = activeIndex >= 0 ? mediaDraft[activeIndex]! : null;
    const timeline = L === "ja" ? japanese.timeline : timelineItems(content.timeline);
    const faqRows = publicationFaqRows(L === "ja" ? japanese.faq : content.faq);
    const faqProblem = publicationFaqProblem(faqRows, NAME[L]);
    const faqFull = faqRows.length >= PUBLICATION_FAQ_LIMITS.maxItems;
    const changeFaq = (index: number, key: keyof PublicationFaqRow, value: string) => updateFaq(L, faqRows.map((row, at) => at === index ? { ...row, [key]: value } : row));
    const disclosure = content.meetingPointDisclosure === "PUBLIC" ? "PUBLIC" : "AFTER_BOOKING";
    const publicMapPoint = mapCoordinate(content.publicMapPoint);
    const publicMapArea = mapArea(content.publicMapArea);

    const pagePublished = product.status === "PUBLISHED";
    const pillBase = "inline-flex h-[26px] items-center gap-1.5 rounded-full px-[11px] text-xs font-extrabold whitespace-nowrap before:size-1.5 before:rounded-full before:bg-current before:content-['']";
    const statusTone = product.status === "PUBLISHED" ? "bg-leaf-pale text-moss"
      : product.status === "DRAFT" ? "bg-sand text-ink-soft"
        : product.status === "RESTART_REQUIRED" ? "bg-warn-pale text-warn" : "bg-danger-pale text-danger";
    // Booking reasons are normal on a page whose bookings are not open yet: they only say "changes not shown" while bookings are open.
    const dialogBlockers = blockerScope === "page" ? stages.page.blockers : stages.booking.blockers;
    const blockerGoal = blockerScope === "booking" ? (product.status === "STOPPED" || product.status === "RESTART_REQUIRED" ? "予約の受付を再開する" : "予約の受付を始める")
      : product.status === "PUBLISHED" ? "公開中のページに反映する" : product.status === "STOPPED" || product.status === "RESTART_REQUIRED" ? "ページを公開し直す" : "ページを公開する";
    const missingAltMark = savedBlockers.includes("PHOTOS_REQUIRED");
    const setTermsField = <K extends keyof PublicationTermsForm>(key: K, value: PublicationTermsForm[K]) => setTerms((current) => ({ ...current, [key]: value }));
    const perOffer = perOfferOpen ?? terms.offerPrices.some((price) => price.adultPriceYen !== "");

    const otherWritten = L === "en" ? japaneseWritten : englishWritten;
    const source = manuscriptOf(O);
    const translateReady = [source.title, source.lead, source.description].every((value) => value.trim());
    const activeItem = navigation.item;
    const currentWritten = L === "en" ? englishWritten : japaneseWritten;
    const tabButton = (locale: "en" | "ja") => (
      <button type="button" aria-pressed={L === locale} className={`inline-flex h-9 items-center gap-1.5 rounded-[9px] px-[18px] text-[0.84375rem] font-extrabold ${L === locale ? "bg-sand text-ink" : "text-muted"}`} onClick={() => { setEditorLocale(locale); setTimelineIndex(null); }}>
        {NAME[locale]}
        {!listing[locale] ? <span className="rounded-full bg-sand px-2 py-px text-[0.6875rem] font-extrabold text-ink-soft">掲載しない</span> : null}
        {languageStale && staleTab === locale ? <span role="img" aria-label={`${NAME[locale === "en" ? "ja" : "en"]}のほうが新しい`} className="inline-block size-[7px] rounded-full bg-warn" /> : null}
      </button>
    );
    const languageBar = (inSheet = false) => <div className="flex flex-wrap items-center gap-1.5">
      <div className="inline-flex rounded-xl border border-line-strong bg-canvas p-[3px]" role="group" aria-label="原稿の言語">
        {tabButton("en")}
        {tabButton("ja")}
      </div>
      {inSheet && isManuscriptItem(activeItem) ? <button type="button" disabled={busy || translationBusy || !translateReady}
        className={consoleButtonClass(!currentWritten && otherWritten ? "primary" : "secondary", "sm")}
        onClick={() => requestTranslation(L, activeItem)}>{translationBusy ? "翻訳中…" : `${NAME[O]}から翻訳`}</button> : null}
    </div>;
    const staleNotice = languageStale && L === staleTab ? <section className="flex flex-wrap items-center justify-between gap-3.5 rounded-2xl bg-warn-pale px-[18px] py-3.5 text-ink">
      <p className="flex min-w-40 flex-1 items-center font-bold">{NAME[L]}はまだ前のままです<HostInfoTip label="言語のずれ">もう一方の言語を変えても、こちらは自動では書き換わりません。翻訳し直すか、このままでよければ知らせを消せます。公開は止まりません。</HostInfoTip></p>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || translationBusy || !translateReady} className={consoleButtonClass("secondary", "sm")} onClick={() => requestTranslation(L)}>{NAME[O]}から翻訳し直す</button>
        <button type="button" disabled={busy || syncCurrent === null} className={consoleButtonClass("ghost", "sm")} onClick={() => { if (syncCurrent !== null) void saveAll(undefined, { syncLanguage: { source: sync.source, fingerprint: syncCurrent } }); }}>このままでよい</button>
      </div>
    </section> : null;


    const photoEditor = <>
      {!activePhoto ? <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {mediaDraft.map((photo, index) => <button key={photo.id} type="button" aria-pressed={photo.id === activePhotoId} aria-label={`写真 ${index + 1}${index === 0 ? "（表紙）" : ""}を編集`} draggable
          onDragStart={(event) => {
            if (!window.matchMedia("(min-width: 1024px)").matches) { event.preventDefault(); return; }
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", String(index + 1));
            draggedPhoto.current = photo.id;
          }}
          onDragOver={(event) => { if (draggedPhoto.current) event.preventDefault(); }}
          onDragEnd={() => { draggedPhoto.current = null; }}
          onDrop={(event) => { event.preventDefault(); if (draggedPhoto.current) reorderPhotos(draggedPhoto.current, index); draggedPhoto.current = null; }}
          onClick={() => setActivePhotoId(photo.id)} className={`relative block aspect-[4/3] w-full overflow-hidden rounded-xl border-2 bg-sand ${photo.id === activePhotoId ? "border-ink" : "border-transparent"}`}>
          <Image src={photo.previewUrl} alt="" width={160} height={120} unoptimized className="size-full object-cover" />
          {missingAltMark && !(L === "ja" ? photo.altTextJa : photo.altText).trim() ? <span className="absolute right-[7px] bottom-[7px] rounded-full bg-warn-pale px-[9px] py-px text-[0.6875rem] font-extrabold text-warn">説明なし</span> : null}
          {index === 0 ? <span className="absolute top-[7px] left-[7px] rounded-full bg-canvas px-[9px] py-px text-[0.6875rem] font-extrabold">表紙</span> : <span className="absolute top-1.5 right-2 text-[0.6875rem] font-extrabold text-canvas [text-shadow:0_1px_2px_rgb(0_0_0/0.35)]">{index + 1}</span>}
        </button>)}
        <button type="button" disabled={!!conflictProduct} onClick={openPhotoDialog} className="grid aspect-[4/3] w-full place-items-center rounded-xl border-[1.5px] border-dashed border-line-strong bg-sand text-[0.8125rem] font-extrabold text-ink-soft hover:bg-line">＋ 写真を追加</button>
      </div> : null}
      {!mediaDraft.length ? <p className="mt-3 text-sm text-muted">表紙の写真がありません。公開するには、掲載許諾を確認した写真を追加してください。</p> : null}
      {activePhoto ? <div className="space-y-3">
        <button type="button" className={consoleButtonClass("ghost", "sm")} onClick={() => setActivePhotoId(null)}>‹ 写真の一覧</button>
        <Image src={activePhoto.previewUrl} alt="" width={600} height={450} unoptimized className="max-h-56 w-full rounded-xl object-contain" />
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2.5">
          <b>写真 {activeIndex + 1}{activeIndex === 0 ? " · 表紙" : ""}</b>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" aria-label={`写真 ${activeIndex + 1} を表紙にする`} disabled={busy || mediaDraft[0]?.id === activePhoto.id} className={consoleButtonClass("secondary", "sm")} onClick={() => reorderPhotos(activePhoto.id, 0)}>表紙にする</button>
            <button type="button" aria-label={`写真 ${activeIndex + 1} を前へ`} disabled={busy || mediaDraft[0]?.id === activePhoto.id} className={consoleButtonClass("secondary", "sm")} onClick={() => movePhoto(activePhoto.id, -1)}>前へ</button>
            <button type="button" aria-label={`写真 ${activeIndex + 1} を後ろへ`} disabled={busy || mediaDraft.at(-1)?.id === activePhoto.id} className={consoleButtonClass("secondary", "sm")} onClick={() => movePhoto(activePhoto.id, 1)}>後ろへ</button>
            <button type="button" aria-label={`写真 ${activeIndex + 1} を下書きから外す`} disabled={busy} className={`${consoleButtonClass("secondary", "sm")} text-danger`} onClick={() => { removePhoto(activePhoto.id); setActivePhotoId(null); }}>外す</button>
          </div>
        </div>
        <EditorField label="写真の説明" info="何が写っているかを一言で書きます。読み上げと検索に使われます。" value={L === "ja" ? activePhoto.altTextJa : activePhoto.altText}
          onChange={(next) => updatePhoto(activePhoto.id, L === "ja" ? { altTextJa: next } : { altText: next })} />
        <EditorField label="クレジット" small="任意" placeholder="撮影者名など" value={activePhoto.publicCredit ?? ""} onChange={(next) => updatePhoto(activePhoto.id, { publicCredit: next.trim() ? next : null })} />
      </div> : null}
    </>;


    const faqSection = <div role="group" aria-labelledby="publication-faq-title">
      <EditorSubheading id="publication-faq-title" label="よくある質問" small="任意" info="予約前によく聞かれることを、質問と答えの組で書きます。書かなければ公開ページに出ません。" />
      <p className="mb-2 text-xs text-muted">最大{PUBLICATION_FAQ_LIMITS.maxItems}件、質問{PUBLICATION_FAQ_LIMITS.questionMaxLength}文字・答え{PUBLICATION_FAQ_LIMITS.answerMaxLength}文字まで。</p>
      <div>
        {faqRows.length ? <div className="overflow-hidden rounded-xl border border-line-strong">
        {faqRows.map((row, index) => <div key={index} className="group grid grid-cols-[1fr_40px] gap-2 border-t border-line p-2.5 first:border-t-0 focus-within:bg-sand/35">
            <div className="grid gap-1.5">
              <input aria-label={`質問 ${index + 1}`} placeholder="質問" value={row.question} onChange={(event) => changeFaq(index, "question", event.target.value)} className={EDITOR_INPUT} />
              <p className={`text-right text-xs ${row.question.length > PUBLICATION_FAQ_LIMITS.questionMaxLength ? "font-bold text-danger" : "text-muted"}`}>{row.question.length}/{PUBLICATION_FAQ_LIMITS.questionMaxLength}文字</p>
              <textarea aria-label={`答え ${index + 1}`} placeholder="答え" rows={2} value={row.answer} onChange={(event) => changeFaq(index, "answer", event.target.value)} className={`${EDITOR_INPUT} resize-y`} />
              <p className={`text-right text-xs ${row.answer.length > PUBLICATION_FAQ_LIMITS.answerMaxLength ? "font-bold text-danger" : "text-muted"}`}>{row.answer.length}/{PUBLICATION_FAQ_LIMITS.answerMaxLength}文字</p>
            </div>
            <button type="button" aria-label={`質問 ${index + 1} を削除`} onClick={() => updateFaq(L, faqRows.filter((_, at) => at !== index))} className="h-10 w-10 rounded-[9px] text-[1.0625rem] text-muted hover:bg-line hover:text-ink md:opacity-0 md:transition-opacity md:group-hover:opacity-100 md:group-focus-within:opacity-100">×</button>
        </div>)}
        </div> : null}
        <button type="button" disabled={faqFull} onClick={() => updateFaq(L, [...faqRows, { question: "", answer: "" }])} className="mt-1.5 px-0.5 py-1.5 text-[0.8125rem] font-extrabold text-moss disabled:opacity-45">＋ 質問を足す</button>
      </div>
      {faqFull ? <p className="text-sm text-muted">質問は{PUBLICATION_FAQ_LIMITS.maxItems}件まで追加できます。</p> : null}
      <p aria-live="polite" className="text-sm font-bold text-danger">{faqProblem ?? ""}</p>
    </div>;


    const memberEditor = <>
      <p className="text-sm text-ink-soft">販売者表示: <span className="font-bold text-ink">{product.sellerDisplayName || "未設定"}</span></p>
      {membersProviderId ? <div className="mt-4"><ProductMemberSelection model={memberSelection} providerId={membersProviderId} disabled={busy || !!conflictProduct} /></div> : null}
      <p className="mt-3 text-sm text-ink-soft">ホストのプロフィールは設定で編集できます。</p>
      <Link href={page("/host/profile")} className={`${consoleButtonClass("secondary", "sm")} mt-2 inline-flex`}>ホストのプロフィールを編集</Link>
    </>;


    const meetingEditor = <>
            <EditorChoice name="meeting-disclosure" legend="集合場所を見せる時期" info="「予約が確定してから案内する」では、公開ページに「集合の概要」だけが出ます。「予約前から公開する」では、公開ページに集合場所が出ます。英語と日本語で共通です。"
              value={disclosure} onChange={(next) => setContent((current) => ({ ...current, meetingPointDisclosure: next, publicMapPoint: next === "PUBLIC" ? current.publicMapPoint ?? null : null, publicMapArea: next === "AFTER_BOOKING" ? current.publicMapArea ?? null : null }))}
              options={[{ value: "AFTER_BOOKING", label: "予約が確定してから案内する" }, { value: "PUBLIC", label: "予約前から公開する" }]} />
            {L === "en" ? <EditorField label="集合の概要" rows={2} info="予約前の公開ページに出る、大まかな場所の案内です。英語のページにだけ出ます。" value={typeof content.meetingOverview === "string" ? content.meetingOverview : ""} onChange={(next) => updateContent("meetingOverview", next || null)} /> : null}
            <div className="mt-4 space-y-3">
              <p className="text-sm text-ink-soft">{disclosure === "PUBLIC" ? "公開してよい地点を地図上で選びます。" : "予約後に案内する地点ではなく、公開してよい範囲の中心を選びます。公開されるのは中心と半径だけです。"}</p>
              <MapboxLocationMap
                point={disclosure === "PUBLIC" ? publicMapPoint : null}
                area={disclosure === "AFTER_BOOKING" ? publicMapArea : null}
                editable
                label={disclosure === "PUBLIC" ? "公開する集合場所のピン" : "公開する集合エリア"}
                locale="ja"
                onChoose={(coordinate) => setContent((current) => disclosure === "PUBLIC"
                  ? { ...current, publicMapPoint: coordinate, publicMapArea: null }
                  : { ...current, publicMapPoint: null, publicMapArea: { ...coordinate, radiusMeters: mapArea(current.publicMapArea)?.radiusMeters ?? 500 } })}
              />
              <MeetingCoordinatesEditor
                value={disclosure === "PUBLIC" ? publicMapPoint : publicMapArea}
                approximate={disclosure === "AFTER_BOOKING"}
                radius={publicMapArea?.radiusMeters ?? 500}
                onChange={(coordinate) => setContent((current) => disclosure === "PUBLIC"
                  ? { ...current, publicMapPoint: coordinate, publicMapArea: null }
                  : { ...current, publicMapPoint: null, publicMapArea: coordinate ? { ...coordinate, radiusMeters: mapArea(current.publicMapArea)?.radiusMeters ?? 500 } : null })}
                onRadiusChange={(radiusMeters) => setContent((current) => {
                  const center = mapArea(current.publicMapArea);
                  return center ? { ...current, publicMapArea: { ...center, radiusMeters } } : current;
                })}
              />
            </div>
    </>;

    const priceEditor = <>
        <EditorUnitField label="大人1人" small="税込" prefix="¥" large info="無料の体験は0円にします。有料は50円以上にしてください。" value={unitAmount} onChange={setUnitAmount} />
        <EditorSwitch label="子ども料金を設定する" checked={terms.childPricingEnabled} onChange={(on) => setTermsField("childPricingEnabled", on)} />
        {terms.childPricingEnabled ? <div className="mt-2.5 border-l-2 border-line pl-4">
          <EditorUnitField label="子ども1人" small="税込" prefix="¥" value={terms.childPriceYen} onChange={(next) => setTermsField("childPriceYen", next)} />
          <EditorUnitField label="対象の年齢" suffix="歳" value={terms.childMinAge} onChange={(next) => setTermsField("childMinAge", next)} to={{ label: "対象の年齢（上限）", value: terms.childMaxAge, onChange: (next) => setTermsField("childMaxAge", next) }} />
          <label className="mt-3.5 flex items-center gap-2 text-sm font-bold"><input type="checkbox" checked={terms.childAdultRequired} onChange={(event) => setTermsField("childAdultRequired", event.target.checked)} className="accent-moss" />大人の同伴を必須にする</label>
        </div> : null}
        <EditorSwitch label="開催枠ごとに料金を変える" checked={perOffer} info="枠ごとに大人1人の料金を変えられます。空欄の枠には、保存するときに上の大人1人の料金が入ります。"
          onChange={(on) => { setPerOfferOpen(on); if (!on) setTerms((current) => ({ ...current, offerPrices: current.offerPrices.map((price) => ({ ...price, adultPriceYen: "" })) })); }} />
        {perOffer ? <div className="mt-2.5 border-l-2 border-line pl-4">
          {product.offers.length ? product.offers.map((offer) => {
            const price = terms.offerPrices.find((item) => item.offerId === offer.id)?.adultPriceYen ?? "";
            return <EditorUnitField key={offer.id} label={offerLabel(offer)} prefix="¥" placeholder={unitAmount} value={price}
              onChange={(next) => setTerms((current) => ({ ...current, offerPrices: current.offerPrices.map((item) => item.offerId === offer.id ? { ...item, adultPriceYen: next } : item) }))} />;
          }) : <p className="text-sm font-bold text-warn">先にカレンダーで開催日を追加すると、枠別料金を入力できます。</p>}
        </div> : null}
    </>;

    const cancelEditor = <>
        <EditorChoice name="cancel-policy" legend="取消条件を選ぶ" legendHidden value={terms.cancellationPolicy} onChange={(next) => setTermsField("cancellationPolicy", next)}
          options={[{ value: "FREE_UNTIL_24H", label: "開始24時間前まで無料" }, { value: "FREE_UNTIL_48H", label: "開始48時間前まで無料" }, { value: "NONE", label: "返金なし" }, { value: "CUSTOM", label: "期限と返金割合を決める" }]} />
        {terms.cancellationPolicy === "CUSTOM" ? <div className="mt-2.5 border-l-2 border-line pl-4">
          <div className="mt-3.5">
            <p className="mb-1 text-[0.8125rem] font-bold text-ink-soft">無料で取り消せる期限</p>
            <div className="flex items-center gap-2 text-[0.8125rem] text-ink-soft">
              <span>開始の</span>
              <input aria-label="無料で取り消せる期限の数" inputMode="numeric" value={terms.cancellationWindowValue} onChange={(event) => setTermsField("cancellationWindowValue", event.target.value)} className={`${EDITOR_INPUT} w-[72px] text-right`} />
              <select aria-label="無料で取り消せる期限の単位" value={terms.cancellationWindowUnit} onChange={(event) => setTermsField("cancellationWindowUnit", event.target.value as PublicationTermsForm["cancellationWindowUnit"])} className={`${EDITOR_INPUT} w-auto`}><option value="DAYS">日前</option><option value="HOURS">時間前</option><option value="MINUTES">分前</option></select>
              <span>まで</span>
            </div>
          </div>
          <EditorUnitField label="期限内の返金割合" suffix="%" inputMode="decimal" placeholder="100" value={terms.cancellationRefundPercent} onChange={(next) => setTermsField("cancellationRefundPercent", next)} />
        </div> : null}
        {owner ? <HostGuestChangeSetting endpoint={api(`${apiBase}/${encodeURIComponent(product.id)}/guest-change-settings`)} /> : null}
    </>;

    const listingEditor = <>
        <EditorCheckList legend="掲載する言語" legendHidden disabled={busy || !!conflictProduct} onChange={(key, checked) => changeListing({ ...listing, [key]: checked })}
          options={[
            { key: "en", label: "英語", checked: listing.en, detail: `/experiences/${slug}` },
            { key: "ja", label: "日本語", checked: listing.ja, detail: `/ja/experiences/${slug}` },
          ]} />
        {listingNotice ? <p role="status" className="mt-2 text-sm font-bold text-warn">{listingNotice}</p> : null}
    </>;

    const addressEditor = <>
        {slugEditing ? <div className="flex items-center overflow-hidden rounded-[10px] border border-line-strong bg-canvas focus-within:border-moss focus-within:ring-2 focus-within:ring-moss/20">
          <span className="py-2 pl-3 text-[0.84375rem] whitespace-nowrap text-muted">{listing.en ? "" : "/ja"}/experiences/</span>
          <input aria-label="ページのアドレス" value={slug} spellCheck={false} onChange={(event) => setSlug(event.target.value)} className="min-w-20 flex-1 border-0 bg-transparent py-2 pr-3 pl-0.5 text-[1rem] font-bold outline-none md:text-[0.875rem]" />
        </div> : <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-muted [overflow-wrap:anywhere]">{listing.en ? "" : "/ja"}/experiences/<b className="text-ink">{slug}</b></span>
          <span className="grow" />
          <button type="button" className={consoleButtonClass("secondary", "sm")} onClick={() => setSlugEditing(true)}>変更</button>
        </div>}
    </>;

    const saleEditor = <>
      <HostAgentSalesSection product={product} busy={busy} dirty={dirty} accepted={agentConsentAccepted} onAccept={setAgentConsentAccepted} retrying={agentCommandId !== null} onChoose={() => void chooseAgentSales()} sellerHref={api("/host/seller")} />
      <HostIndependentSalesSection product={product} busy={busy} dirty={dirty} accepted={independentConsentAccepted} onAccept={setIndependentConsentAccepted} retrying={independentCommandId !== null} onChoose={() => void chooseIndependentSales()} />
      <HostNihoSupportSalesSection product={product} busy={busy} dirty={dirty} accepted={nihoSupportConsentAccepted} onAccept={setNihoSupportConsentAccepted}
        acceptanceMode={nihoSupportAcceptanceMode} onAcceptanceMode={setNihoSupportAcceptanceMode}
        retrying={nihoSupportCommandId !== null} onChoose={() => void chooseNihoSupportSales()} />
    </>;

    const status = <div ref={menuRef} className="relative z-20 shrink-0">
          <button type="button" aria-label={`公開状態: ${stages.statusLabel}`} aria-haspopup="dialog" aria-expanded={menuOpen} onClick={() => setMenuOpen((current) => !current)} className={`${pillBase} ${statusTone} h-9 px-2.5 sm:px-3.5`}>
            {pagePublished ? <><span className="max-[360px]:hidden">公開中・</span>{bookingIsOpen ? "予約受付中" : "予約の受付は準備中"}</> : stages.statusLabel}<span aria-hidden="true">⌄</span></button>
          {menuOpen ? <div role="dialog" aria-label="公開と予約" className="absolute top-11 right-0 z-20 w-[340px] max-w-[calc(100vw-2rem)] rounded-2xl border border-line bg-canvas p-4 shadow-[0_10px_30px_rgb(28_28_26/0.12)]">
            {product.status === "SUSPENDED" ? <p className="text-sm text-warn">運営停止中です。再開は運営の停止解除後に行えます。</p> : <div className="space-y-1">
              <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4 border-b border-line py-2 text-sm font-bold">
                <span>
                  ページを公開
                  {pagePublished && dirty ? <small className="mt-0.5 block text-xs font-normal text-muted">入力を保存すると操作できます</small> : null}
                </span>
                <input type="checkbox" role="switch" aria-label="ページを公開" checked={pagePublished} disabled={busy || !!conflictProduct || (pagePublished && dirty)} onChange={(event) => { setMenuOpen(false); if (event.target.checked) void requestPublish("publish-page"); else void changeState("stop"); }} className="size-5 accent-moss" />
              </label>
              <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4 border-b border-line py-2 text-sm font-bold">
                <span>
                  予約を受け付ける
                  {!pagePublished ? <small className="mt-0.5 block text-xs font-normal text-muted">ページを公開すると選べます</small> : bookingIsOpen && dirty ? <small className="mt-0.5 block text-xs font-normal text-muted">入力を保存すると操作できます</small> : null}
                </span>
                <input type="checkbox" role="switch" aria-label="予約を受け付ける" checked={bookingIsOpen} disabled={busy || !!conflictProduct || !pagePublished || (bookingIsOpen && dirty)} onChange={(event) => { setMenuOpen(false); if (event.target.checked) void requestPublish("open-booking"); else void changeState("stop-booking"); }} className="size-5 accent-moss" />
              </label>
            </div>}
            {publicSiteOrigin && providerBookingLinkAvailable(product) ? <HostBookingLinkCopy slug={product.draft.slug} origin={publicSiteOrigin} japaneseOnly={japaneseOnly} /> : null}
            {embedEnabled && providerBookingLinkAvailable(product) && !japaneseOnly ? <Link href={page(`${experiencesBase}/${encodeURIComponent(product.id)}/embed`)} onClick={() => setMenuOpen(false)} className="mt-2 block text-[0.8125rem] font-bold text-moss underline underline-offset-4">自分のサイトに貼る</Link> : null}
          </div> : null}
        </div>;

    const feedback = (error && !photoDialog) || conflictProduct ? <div role="alert" className="mb-3 rounded-xl bg-danger-pale p-3 text-danger">{error && !photoDialog ? <p><HostErrorMessage text={error} /></p> : null}{conflictProduct ? <><p className="mt-2 text-sm">サーバーの最新状態: {conflictProduct.draft.publicTitle}（{STATUS_COPY[conflictProduct.status]}・version {conflictProduct.version}）</p><div className="mt-2 flex flex-wrap gap-2"><button type="button" disabled={busy} className={consoleButtonClass("secondary")} onClick={() => void replaceDraftWithLatest()}>入力を破棄して最新を読み込む</button><button type="button" disabled={busy} className={consoleButtonClass("primary")} onClick={() => void reapplyDraftOnLatest()}>自分の入力を残して続ける</button></div></> : null}</div> : null;

    const saved = editorSaved!;
    const savedContent = saved.content;
    const savedJapanese = japaneseManuscript(savedContent);
    const shown = L === "ja" ? savedJapanese : {
      title: publicationEnglishTitle(savedContent, saved.title),
      lead: typeof savedContent.lead === "string" ? savedContent.lead : "",
      description: typeof savedContent.description === "string" ? savedContent.description : "",
      language: isRecord(savedContent.facts) && typeof savedContent.facts.language === "string" ? savedContent.facts.language : "",
      highlights: stringRows(savedContent.highlights), included: stringRows(savedContent.included),
      notIncluded: stringRows(savedContent.notIncluded), knowBeforeYouGo: stringRows(savedContent.knowBeforeYouGo),
      notSuitableFor: stringRows(savedContent.notSuitableFor), timeline: timelineItems(savedContent.timeline),
      faq: publicationFaqRows(savedContent.faq),
    };
    const scheduledTerms = initialTerms ?? saved.terms;
    const missingManuscriptKeys = (["title", "lead", "description", "language"] as const).filter((key) =>
      (listing.en && !english[key].trim()) || (listing.ja && !japanese[key].trim()));
    const blockerDestination = (code: string) => publicationBlockerDestination(code, {
      manuscript: missingManuscriptKeys[0], firstCancellationNeedsParty: !product.saleTerms && !!scheduledTerms.cancellationPolicy,
    });
    const blockerItem = (code: string): EditorItem | null => {
      const target = blockerDestination(code);
      return target?.kind === "item" ? target.item : null;
    };
    const marked = new Set<EditorSection>();
    for (const code of new Set([...stages.page.blockers, ...stages.booking.blockers])) {
      const item = blockerItem(code);
      if (item) marked.add(EDITOR_ITEMS[item].section);
      else if (code === "SCHEDULE_REQUIRED") marked.add("schedule");
    }
    const required = (item: EditorItem) => savedBlockers.some((code) => blockerItem(code) === item)
      || (savedBlockers.includes("MANUSCRIPT_REQUIRED") && missingManuscriptKeys.some((key) => key === item));
    const card = (item: EditorItem, summary: React.ReactNode, empty: string, optional = false, missing = !summary): ExperienceEditorCard => ({
      item, summary, ...(missing ? { empty } : {}), need: required(item) ? "required" : missing && optional ? "optional" : undefined,
    });
    const listPreview = (values: readonly string[], offset = 0, icon = "") => values.length ? <ul className="space-y-1">
      {values.slice(0, Math.max(0, 3 - offset)).map((value, index) => <li key={index} className="line-clamp-2">{icon} {value}</li>)}
      {values.length > 3 - offset ? <li className="text-xs text-muted">ほか{values.length - Math.max(0, 3 - offset)}つ</li> : null}
    </ul> : null;
    const photoPreview = (photo: Media, className: string) => <Image src={photo.previewUrl} alt="" width={200} height={150} unoptimized className={className} />;
    const mapPoint = mapCoordinate(savedContent.publicMapPoint);
    const mapRegion = mapArea(savedContent.publicMapArea);
    const mapPublic = savedContent.meetingPointDisclosure === "PUBLIC";
    const guideSummary = bookingGuide.loading ? "集合案内を読み込んでいます…" : bookingGuide.error ? "集合案内を読み込めませんでした。" : bookingGuide.hasGuide ? <>
      {bookingGuide.saved?.guide?.collectionOverview ? <p className="line-clamp-2">{bookingGuide.saved.guide.collectionOverview}</p> : null}
      <p className="text-xs text-muted">{bookingGuide.guideEntries.filter(([, present]) => present).map(([label]) => label).join("・")}</p>
    </> : null;
    const cancellationLabels: Record<PublicationTermsForm["cancellationPolicy"], string> = {
      "": "", NONE: "返金なし", FREE_UNTIL_24H: "開始24時間前まで無料", FREE_UNTIL_48H: "開始48時間前まで無料", CUSTOM: "期限と返金割合を設定済み",
    };
    const saleAvailable = !!(product.agentSales || product.independentSales || product.nihoSupportSales);
    const classificationShown = listing.ja && !classification.hidden && classification.value !== null;
    const classificationHasValues = !!(classification.value?.category || classification.value?.area || classification.value?.companions.length || classification.value?.occasions.length);
    const savedAddress = `${savedContent.japaneseOnly === true ? "/ja" : ""}/experiences/${saved.slug}`;
    const cards: ExperienceEditorCard[] = [
      card("photos", saved.media.length ? <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center -space-x-4">
          {saved.media.slice(0, 3).map((photo, index) => <span key={photo.id} style={{ zIndex: 3 - index }} className="relative block size-14 overflow-hidden rounded-lg ring-2 ring-canvas sm:size-16">
            {photoPreview(photo, "size-full object-cover")}
          </span>)}
        </div><span>{saved.media.length}枚</span>
      </div> : null, "写真を追加"),
      card("title", shown.title, "体験名を書く"),
      card("lead", shown.lead, "ひとこと紹介を書く"),
      card("description", shown.description ? <p className="line-clamp-4 whitespace-pre-line">{shown.description}</p> : null, "詳しい説明を書く"),
      card("highlights", listPreview(shown.highlights, 0, "•"), "見どころを追加", true),
      card("timeline", shown.timeline.length ? <ul className="space-y-1.5">
        {shown.timeline.slice(0, 3).map((row, at) => {
          const photo = saved.media.find((image) => image.sourcePosition === row.photoIndex);
          return <li key={at} className="flex items-center gap-2">
            {photo ? photoPreview(photo, "size-9 rounded-lg object-cover") : null}
            <span className="min-w-0"><span className="font-semibold">{row.time}</span> <span>{row.title}</span></span>
          </li>;
        })}
        {shown.timeline.length > 3 ? <li className="text-xs text-muted">ほか{shown.timeline.length - 3}つ</li> : null}
      </ul> : null, "流れを追加", true),
      card("included", shown.included.length || shown.notIncluded.length ? <>
        {listPreview(shown.included, 0, "✓")}{listPreview(shown.notIncluded, 0, "×")}
      </> : null, "含まれるものを追加", true),
      card("meeting", mapPoint || mapRegion || savedContent.meetingOverview ? <div className="space-y-1.5">
        {mapPoint || mapRegion ? <div inert className="relative max-h-28 overflow-hidden rounded-xl bg-sand"><MapboxLocationMap
          point={mapPublic ? mapPoint : null} area={mapPublic ? null : mapRegion} label="公開ページの集合場所" locale="ja" /></div> : null}
        <span className="block">{mapPublic ? "予約前から公開" : "予約が確定してから案内"}</span>
        {L === "en" && typeof savedContent.meetingOverview === "string" ? <span className="line-clamp-2">{savedContent.meetingOverview}</span> : null}
      </div> : null, "集合場所を設定", true),
      card("guide", guideSummary, owner ? "集合案内を書く" : "集合案内を見る", true),
      card("language", shown.language, "当日の言語を入力"),
      card("notes", shown.knowBeforeYouGo.length || shown.notSuitableFor.length ? <>
        {listPreview(shown.knowBeforeYouGo, 0, "•")}{listPreview(shown.notSuitableFor, shown.knowBeforeYouGo.length, "×")}
      </> : null, "注意事項を追加", true),
      card("faq", shown.faq?.length ? listPreview(shown.faq.map((row) => row.question), 0, "Q.") : null, "質問を追加", true),
      card("members", memberSelection.data?.selected.length ? memberSelection.data.selected.map((member) => member.name ?? "公開プロフィールなし").join("・") : null,
        membersProviderId ? "メンバーを選ぶ" : "メンバーを確認", true),
      card("price", `大人1人 ¥${product.draft.unitAmount.toLocaleString("ja-JP")}${scheduledTerms.childPricingEnabled ? `・子ども ¥${Number(scheduledTerms.childPriceYen).toLocaleString("ja-JP")}` : ""}`, "料金を入力"),
      card("party", scheduledTerms.minimumParticipants && scheduledTerms.maxPartySize ? `${scheduledTerms.minimumParticipants}〜${scheduledTerms.maxPartySize}人` : null, "人数を設定"),
      card("cancellation", cancellationLabels[scheduledTerms.cancellationPolicy], "取消条件を選ぶ"),
      card("questions", `保存済みの質問 ${product.saleTerms?.bookingQuestions.length ?? 0}件`, ""),
      ...(saleAvailable ? [card("sales", "手数料・代金の受け取り方", "")] : []),
      card("listing", [listing.en ? "英語" : null, listing.ja ? "日本語" : null].filter(Boolean).join("・"), ""),
      card("address", savedAddress, "アドレスを入力"),
      ...(classificationShown ? [card("classification", classificationHasValues ? "カテゴリー・エリアなど" : null, "分類を設定", true)] : []),
      ...(embedEnabled ? [card("embed", providerBookingLinkAvailable(product) && !japaneseOnly ? "埋め込みコード" : null, "埋め込みを確認", true)] : []),
    ];
    const schedule = <div className="rounded-2xl border border-line bg-canvas px-4 py-3.5 shadow-[0_3px_12px_rgb(28_28_26/0.05)]">
      {!product.offers.length ? <p className="text-sm text-muted">開催枠はまだありません。{savedBlockers.includes("SCHEDULE_REQUIRED") ? " 予約の受付に必要です。" : ""}</p>
        : <ul className="divide-y divide-line">{product.offers.map((offer) => <li key={offer.id} className="py-2.5 first:pt-0">{offerLabel(offer)}</li>)}</ul>}
      <Link className={`${consoleButtonClass("secondary")} mt-2`} href={calendarHref}>カレンダーで編集</Link>
    </div>;
    const timelineRow = timelineIndex === null ? null : timeline[timelineIndex];
    const timelineEditor = timelineRow && timelineIndex !== null ? <div className="space-y-3">
      <button type="button" className={consoleButtonClass("ghost", "sm")} onClick={() => setTimelineIndex(null)}>‹ 流れの一覧</button>
      <Field label="時刻・目安" value={timelineRow.time} onChange={(next) => updateTimeline(L, timelineIndex, "time", next)} />
      <Field label="見出し" value={timelineRow.title} onChange={(next) => updateTimeline(L, timelineIndex, "title", next)} />
      <Field label="説明" multiline rows={4} value={timelineRow.text} onChange={(next) => updateTimeline(L, timelineIndex, "text", next)} />
      <label className="grid gap-1 text-sm font-bold">添える写真
        <select value={timelineRow.photoIndex ?? ""} onChange={(event) => updateTimeline(L, timelineIndex, "photoIndex", event.target.value ? Number(event.target.value) : null)} className={EDITOR_INPUT}>
          <option value="">写真を添えない</option>
          {galleryMedia.map((photo, at) => <option key={photo.id} value={photo.sourcePosition}>写真 {at + 1}</option>)}
        </select>
      </label>
      <button type="button" className={`${consoleButtonClass("secondary")} text-danger`} onClick={() => { removeTimeline(L, timelineIndex); setTimelineIndex(null); }}>この項目を削除</button>
    </div> : <div className="space-y-3">
      {timeline.length ? <ul className="divide-y divide-line rounded-xl border border-line">
        {timeline.map((row, index) => <li key={index}><button type="button" className="flex min-h-12 w-full min-w-0 items-center justify-between gap-2 px-3 py-2 text-left hover:bg-sand" onClick={() => setTimelineIndex(index)}>
          <span className="min-w-0 [overflow-wrap:anywhere]">{row.time} {row.title || `項目 ${index + 1}`}</span><HostIcon name="chevronRight" className="size-4 shrink-0" />
        </button></li>)}
      </ul> : null}
      <button type="button" className={consoleButtonClass("secondary")} onClick={() => { addTimeline(L); setTimelineIndex(timeline.length); }}>＋ 流れを追加</button>
    </div>;
    const embedReason = !providerBookingLinkAvailable(product) ? EMBED_NOT_PUBLISHED : japaneseOnly ? EMBED_JAPANESE_ONLY : null;
    const editor: Record<EditorItem, React.ReactNode> = {
      photos: photoEditor,
      title: manuscriptField("体験名", "title", 3, "text-2xl font-semibold sm:text-3xl"),
      lead: manuscriptField("ひとこと紹介", "lead", 4, "text-xl"),
      description: manuscriptField("詳しい説明", "description", 9, "text-base leading-relaxed"),
      highlights: rowsEditor("見どころ", "highlights"),
      timeline: timelineEditor,
      included: <>{rowsEditor("含まれるもの", "included")}{rowsEditor("含まれないもの", "notIncluded")}</>,
      meeting: meetingEditor,
      guide: <HostBookingGuideFields model={bookingGuide} productId={product.id} providerId={providerId} owner={owner} media={product.media} />,
      language: manuscriptField("当日の言語", "language", 2, "text-lg"),
      notes: <>{rowsEditor("参加前の注意", "knowBeforeYouGo")}{rowsEditor("参加に向かない条件", "notSuitableFor")}</>,
      faq: faqSection,
      members: memberEditor,
      price: priceEditor,
      party: <>
        <ParticipantField label="1組の人数（下限）" value={terms.minimumParticipants} onChange={(next) => setTermsField("minimumParticipants", next)} max={Number(terms.maxPartySize) || 500} />
        <ParticipantField label="1組の人数（上限）" value={terms.maxPartySize} onChange={(next) => setTermsField("maxPartySize", next)} min={Math.max(1, Number(terms.minimumParticipants), Number(terms.minimumChargeableParticipants))} max={500} />
        <ParticipantField label="最少課金人数" value={terms.minimumChargeableParticipants} onChange={(next) => setTermsField("minimumChargeableParticipants", next)} max={Number(terms.maxPartySize) || 500} />
        <p className="text-xs text-muted">少ない人数の予約でも、この人数分の料金をいただく場合に入れます。</p>
        <ParticipantField label="最少催行人数（任意）" value={terms.minimumAttendance} onChange={(next) => setTermsField("minimumAttendance", next)} max={2_147_483_647} />
        <p className="text-xs text-muted">管理用の記録です。旅行者には表示せず、自動の中止・返金は行いません。</p>
      </>,
      cancellation: cancelEditor,
      questions: <><p className="text-base">保存済みの質問 {product.saleTerms?.bookingQuestions.length ?? 0}件</p><p className="text-sm text-muted">今の質問はそのまま使われます。</p></>,
      sales: saleEditor,
      listing: listingEditor,
      address: addressEditor,
      classification: classification.value ? <>
        <ProductClassificationFields value={classification.value} onChange={classification.setValue} disabled={busy || !!conflictProduct} />
        {classification.state?.tone === "alert" ? <p role="alert" className="text-sm text-danger">{classification.state.text}</p> : null}
      </> : null,
      embed: <>
        <p className="text-sm text-ink-soft">{embedIntro(shown.title || product.draft.publicTitle)}</p>
        {embedReason ? <p className="text-sm text-muted">{embedReason}</p> : null}
        {embedReason ? <button type="button" disabled className={consoleButtonClass("secondary")}>埋め込みコードを見る ›</button>
          : <Link className={consoleButtonClass("secondary")} href={page(`${experiencesBase}/${encodeURIComponent(product.id)}/embed`)}>埋め込みコードを見る ›</Link>}
      </>,
    };
    const editorInfo: Partial<Record<EditorItem, string>> = {
      photos: "1枚目が表紙です。写真の追加はすぐに保存されます。", timeline: "時刻、見出し、説明と、添える写真を選べます。",
      members: "メンバーはここで選んだ順に表示されます。", questions: "この画面では追加・変更できません。",
      listing: "掲載する言語の原稿が必要です。掲載しない言語も下書きとして残ります。",
      address: "半角の英小文字・数字・ハイフンで入力します。", classification: "日本語の一覧で、カテゴリーやエリアから探せるようになります。",
      cancellation: "無料の期限を過ぎた取消には返金しません。",
    };
    const openItem = (item: EditorItem) => { setNextItemNotice(null); navigation.request(item); };
    const restoredItem = editorItems.find(draftItemChanged);
    const pagePending = stages.page.visible;
    const nextStage = pagePending ? stages.page : stages.booking;
    const nextScope = pagePending ? "page" : "booking";
    const nextLabel = pagePending && pagePublished ? "公開ページに反映" : nextStage.label === "ページを公開し直す" ? "公開を再開する" : nextStage.label;
    const activeBlockers = nextStage.blockers;
    const nextBlockedItem = activeBlockers.map(blockerItem).find((item) => !!item);
    const blockerList = (codes: readonly string[]) => <ul className="space-y-1 text-sm">
      {codes.map((code) => {
        const item = blockerItem(code);
        const target = blockerDestination(code);
        const text = item && (code === "MANUSCRIPT_REQUIRED" || code === "PHOTOS_REQUIRED" || code === "PRICE_REQUIRED" || code === "CANCELLATION_TERMS_REQUIRED")
          ? EDITOR_ITEMS[item].label
          : BLOCKER_COPY[code] ?? (code.startsWith("READINESS_") ? BLOCKER_COPY.READINESS_MISSING : "公開条件を確認してください。");
        const cls = "flex min-h-10 w-full items-center justify-between gap-2 rounded-md text-left font-semibold text-moss hover:underline";
        if (item && cards.some((entry) => entry.item === item)) return <li key={code}><button type="button" className={cls} onClick={() => { setBlockerDialog(false); openItem(item); }}>{text}<HostIcon name="chevronRight" className="size-4 shrink-0" /></button></li>;
        if (target?.kind === "calendar") return <li key={code}><Link href={calendarHref} className={cls}>開催枠を設定<HostIcon name="chevronRight" className="size-4 shrink-0" /></Link></li>;
        if (target?.kind === "href") return <li key={code}><Link href={page(target.href)} className={cls}>{text}<HostIcon name="chevronRight" className="size-4 shrink-0" /></Link></li>;
        if (paymentConsentHref && (target?.kind === "payment-consent" || ["CONNECT_NOT_READY", "SELLER_REQUIRED", "SELLER_MISMATCH"].includes(code) || code.startsWith("READINESS_"))) {
          return <li key={code}><a href={paymentConsentHref} referrerPolicy="no-referrer" className={cls}>{target?.kind === "payment-consent" ? paymentConsentLabel : text}<HostIcon name="chevronRight" className="size-4 shrink-0" /></a></li>;
        }
        return <li key={code} className="py-1">{text}</li>;
      })}
    </ul>;
    const nextStageAvailable = product.status !== "SUSPENDED" && nextStage.visible;
    const panelNotice = notice ? <p role="status" className="rounded-xl bg-leaf-pale px-3 py-2 text-sm font-semibold text-moss">{notice}
      {nextItemNotice ? <> · <button type="button" className="underline underline-offset-2" onClick={() => openItem(nextItemNotice)}>次：{EDITOR_ITEMS[nextItemNotice].label}</button></> : null}
    </p> : null;
    async function saveItem() {
      if (!activeItem || !product || busy || translationBusy) return;
      if (activeItem === "guide") {
        if (await bookingGuide.save()) { setNotice("集合案内を保存しました。"); navigation.finish(); }
        return;
      }
      const before = activeBlockers.length;
      const result = await saveAll(undefined, { item: activeItem });
      if (!result) return;
      const split = splitBlockers(result);
      const remaining = nextScope === "booking" || (result.bookingOpen ?? result.status === "PUBLISHED")
        ? [...new Set([...split.page, ...split.booking])] : split.page;
      const following = remaining.map(blockerItem).find((item) => item && item !== activeItem);
      if (remaining.length < before && following) setNextItemNotice(following);
      if (activeItem === "photos") setActivePhotoId(null);
      if (activeItem === "timeline") setTimelineIndex(null);
      navigation.finish();
    }
    const availableItem = activeItem && cards.some((entry) => entry.item === activeItem) ? activeItem : null;
    const canEditItem = availableItem && !["questions", "sales", "embed"].includes(availableItem)
      && (availableItem !== "guide" || owner) && (availableItem !== "members" || !!membersProviderId);
    const uploadReady = !!selectedPhoto && rightsConfirmed && !busy && !conflictProduct && (!listing.ja || photoAltJa.trim().length > 0) && (!listing.en || photoAlt.trim().length > 0);
    const photoDialogOpen = photoDialog !== null;
    const translationWillReplace = translateConfirm === "en" ? englishWritten : japaneseWritten;
    return <>
      <HostExperienceEditorLayout
        back={<Link href={page(experiencesBase)} aria-label="体験へ戻る" className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-sand"><HostIcon name="chevronLeft" className="size-5" /></Link>}
        status={status}
        language={<div className="space-y-2.5">{languageBar()}{staleNotice}</div>}
        active={availableItem}
        onOpen={openItem}
        marked={marked}
        top={<div className="space-y-3">
          {product.status === "SUSPENDED" ? <p className="rounded-xl bg-warn-pale p-3 text-warn">運営停止中です。入力と下書きは保存できます。再開は運営の停止解除後に行えます。</p> : null}
          {restoredInput && restoredItem ? <section className="rounded-2xl border border-line bg-sand p-3" aria-label="入力の復元">
            <p className="font-semibold">保存していない入力があります</p>
            <div className="mt-1 flex flex-wrap gap-2">
              <button type="button" className={consoleButtonClass("secondary", "sm")} onClick={() => openItem(restoredItem)}>続きから</button>
              <button type="button" className={consoleButtonClass("ghost", "sm")} onClick={() => setDiscardConfirm(true)}>捨てる</button>
            </div>
          </section> : null}
          {nextStageAvailable && activeBlockers.length ? <section className="space-y-1 rounded-2xl border border-line bg-sand px-4 py-3" aria-label={pagePending ? "公開までに必要なこと" : "予約の受付までに必要なこと"}>
            <h2 className="text-base font-semibold">{pagePending ? "公開まで" : "予約の受付まで"}、あと{activeBlockers.length}つ</h2>
            {blockerList(activeBlockers)}
          </section> : null}
          {!availableItem ? feedback : null}
        </div>}
        cards={cards}
        schedule={schedule}
        bottom={nextStageAvailable && (!activeBlockers.length || nextStage.enabled || pagePublished) ? <div className="space-y-2">
          <button type="button" className={consoleButtonClass("primary", "md", "w-full")} disabled={busy || !nextStage.enabled || !!restoredItem}
            onClick={() => void requestPublish(pagePending ? "publish-page" : "open-booking")}>{nextLabel}</button>
          {nextStage.reason ? <p className="text-xs text-muted">{nextStage.reason}</p> : null}
        </div> : nextStageAvailable && nextBlockedItem ? <button type="button" onClick={() => openItem(nextBlockedItem)} className={consoleButtonClass("secondary", "md", "w-full")}>次へ · {EDITOR_ITEMS[nextBlockedItem].label}</button> : null}
        floating={publicHref || (!availableItem && panelNotice) ? <div className="pointer-events-none fixed inset-x-0 bottom-0 z-10 flex flex-col items-center gap-2 px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:absolute">
          {!availableItem && panelNotice ? <div className="pointer-events-auto max-w-full rounded-xl shadow-lg">{panelNotice}</div> : null}
          {publicHref ? <Link className="pointer-events-auto inline-flex min-h-11 items-center rounded-full bg-ink px-5 text-sm font-semibold text-canvas shadow-lg focus-visible:outline-moss" href={publicHref}>公開ページを見る</Link> : null}
        </div> : null}
        editor={<HostExperienceItemEditor item={availableItem} editable={!!canEditItem} busy={busy || bookingGuide.busy || translationBusy}
          dirty={!conflictProduct && !!availableItem && (draftItemChanged(availableItem) || (availableItem === "photos" && mediaNeedsPublication))}
          onClose={() => navigation.request(null)} onSave={() => void saveItem()} onReturnToCard={navigation.focusCard}>
          {availableItem && (isManuscriptItem(availableItem) || availableItem === "photos" || availableItem === "meeting") ? languageBar(true) : null}
          {availableItem && editorInfo[availableItem] ? <p className="text-sm text-ink-soft">{editorInfo[availableItem]}</p> : null}
          {availableItem ? editor[availableItem] : null}
          {availableItem ? feedback : null}
          {availableItem ? panelNotice : null}
        </HostExperienceItemEditor>}
      />
      {navigation.pending ? <HostConfirmDialog title="変更を捨てますか？" description="この項目の保存していない入力が消えます。" focusRef={stateConfirmStay} stayRef={stateConfirmStay}
        confirm={<button type="submit" className={consoleButtonClass("primary")}>変更を捨てる</button>} onConfirm={navigation.confirm} onClose={navigation.cancel} /> : null}
      {discardConfirm ? <HostConfirmDialog title="復元した入力を捨てますか？" description="最後に保存した内容に戻ります。" focusRef={stateConfirmStay} stayRef={stateConfirmStay}
        confirm={<button type="submit" className={consoleButtonClass("primary")}>捨てる</button>} onConfirm={() => void discardToLatest()} onClose={() => setDiscardConfirm(false)} /> : null}
      <EditorDialog open={blockerDialog} onClose={() => setBlockerDialog(false)} title={`${blockerGoal}には、あと${dialogBlockers.length}つ必要です`}>
        {blockerList(dialogBlockers)}
        <div className="mt-4 flex justify-end"><button type="button" className={consoleButtonClass("secondary")} onClick={() => setBlockerDialog(false)}>閉じる</button></div>
      </EditorDialog>
      <EditorDialog open={photoDialogOpen} onClose={() => { if (!busy) setPhotoDialog(null); }} title="写真を追加">
        <div className="space-y-1">
          {listing.en ? <EditorField label="写真の説明（英語）" value={photoAlt} onChange={setPhotoAlt} /> : null}
          {listing.ja ? <EditorField label="写真の説明（日本語）" value={photoAltJa} onChange={setPhotoAltJa} /> : null}
          <EditorField label="クレジット" small="任意" value={photoCredit} onChange={setPhotoCredit} />
          <div className="pt-3"><HostSharedPhotoOffer disabled={busy || !!conflictProduct} onUse={(photo) => { setSelectedPhoto(photo); setSharedPhotoName(photo.name); setPhotoRights(null); }} /></div>
          <label className="block pt-3 text-[0.8125rem] font-bold text-ink-soft">端末から選ぶ<input type="file" accept="image/jpeg,image/png" disabled={busy} onChange={(event) => { setSelectedPhoto(event.target.files?.[0] ?? null); setSharedPhotoName(null); setPhotoRights(null); }} className="mt-1 block max-w-full font-normal" /></label>
          {sharedPhotoName && selectedPhoto ? <p className="text-sm text-ink-soft">共有された写真を選択中: <span className="[overflow-wrap:anywhere]">{sharedPhotoName}</span></p> : null}
          <label className="flex items-start gap-2 pt-3 text-sm"><input type="checkbox" className="mt-1 accent-moss" checked={rightsConfirmed} disabled={busy || !selectedPhoto} onChange={(event) => setPhotoRights(event.target.checked && selectedPhoto ? { file: selectedPhoto, productId: product.id, placement: "GALLERY" } : null)} /><span>この写真をこの体験に公開する権利があり、権利者と写っている方から明示的な許諾を得ています。</span></label>
        </div>
        {error ? <p role="alert" className="mt-3 rounded-xl bg-danger-pale p-3 text-danger"><HostErrorMessage text={error} /></p> : null}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className={consoleButtonClass("secondary")} onClick={() => setPhotoDialog(null)}>閉じる</button>
          <button type="button" disabled={!uploadReady} className={consoleButtonClass("primary")} onClick={() => void uploadPhoto().then((added) => { if (added) setPhotoDialog(null); })}>写真を追加・差し替え</button>
        </div>
      </EditorDialog>

      {stateConfirm && stateConfirm !== "publish" ? <HostConfirmDialog title={publicationConfirmCopy(stateConfirm, product.status, bookingIsOpen).title} description={publicationConfirmCopy(stateConfirm, product.status, bookingIsOpen).description} focusRef={stateConfirmStay} stayRef={stateConfirmStay} confirm={<button type="submit" className={consoleButtonClass("primary")}>{publicationConfirmCopy(stateConfirm, product.status, bookingIsOpen).confirm}</button>} onConfirm={() => { const action = stateConfirm; void runStateChange(action); }} onClose={() => setStateConfirm(null)} /> : null}
      {translateConfirm ? <HostConfirmDialog title={translationWillReplace ? `今の${NAME[translateConfirm]}${translationItem ? "のこの項目" : ""}を置き換えますか？` : `${translateConfirm === "en" ? "日本語" : "英語"}から${NAME[translateConfirm]}へ翻訳しますか？`} description={`${translateConfirm === "en" ? "日本語" : "英語"}の原稿から翻訳案を作ります。翻訳はこの操作でだけ行われ、自動では書き換わりません。掲載しない言語も翻訳のもとになる下書きとして使えます。${translationWillReplace ? `${NAME[translateConfirm]}の${translationItem ? "この項目" : "原稿"}に手で書いた内容を置き換えます。` : "作った内容を確かめてから保存してください。"}`} focusRef={stateConfirmStay} stayRef={stateConfirmStay} confirm={<button type="submit" className={consoleButtonClass("primary")}>{translationWillReplace ? "置き換える" : "翻訳する"}</button>} onConfirm={() => void (translateConfirm === "en" ? generateEnglish() : generateJapanese())} onClose={() => setTranslateConfirm(null)} /> : null}
    </>;
  }

  return <HostPageBody>
    <PageHead title={title || "体験を編集"} />
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><span className="rounded-full bg-sand px-2.5 py-1 text-xs font-extrabold">{STATUS_COPY[product.status]}</span><div className="flex flex-wrap gap-2"><Link className={consoleButtonClass("secondary")} href={calendarHref}>開催日程を設定</Link>{!adminDraft && publicHref ? <Link className={consoleButtonClass("secondary")} href={publicHref}>公開ページを見る</Link> : null}<button type="button" disabled={busy || !dirty || !!conflictProduct} className={consoleButtonClass("secondary")} onClick={() => void saveAll()}>下書きを保存</button>{adminDraft ? <button type="button" disabled={busy || !canPublish || !product.adminEnglishReview?.reviewed || !sellerConfirmed || !publicationPhotoRightsConfirmed || !sellerConfirmationMethod} className={consoleButtonClass("primary")} onClick={() => void changeState("publish")}>事務局として代理公開</button> : null}{!adminDraft && (product.status !== "PUBLISHED" || product.publicationNeedsUpdate) ? <button type="button" disabled={busy || !canPublish} className={consoleButtonClass("primary")} onClick={() => void changeState("publish")}>{product.status === "PUBLISHED" ? "変更を公開" : "公開・再開"}</button> : null}{!adminDraft && product.status === "PUBLISHED" ? <button type="button" disabled={busy || dirty || !!conflictProduct} className={consoleButtonClass("secondary")} onClick={() => void changeState("stop")}>販売を停止</button> : null}</div></div>
    <section className={`${HOST_SURFACE} mb-4 p-4 md:p-5`} aria-labelledby="next-action-title">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-extrabold text-muted">次にすること</p><h2 id="next-action-title" className="mt-1 font-extrabold">{nextActionText}</h2></div>{nextActionControl}</div>
      {!dirty && savedBlockers.length ? <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-ink-soft">{savedBlockers.map((blocker) => <li key={blocker}>{BLOCKER_COPY[blocker] ?? "公開条件を確認してください。"}</li>)}</ul> : null}
      {!dirty && savedBlockers.length === 0 ? <p className="mt-2 text-sm font-bold text-moss">保存済みの内容は公開条件を満たしています。</p> : null}
      {adminDraft ? <p className="mt-2 text-sm text-ink-soft">事務局は販売者本人を装わず、販売者・Connect口座・OWNER権限を変更しません。代理公開後の停止・再開もこの画面ではできません。</p> : null}
    </section>
    {adminDraft ? <section className={`${HOST_SURFACE} mb-4 space-y-3 p-4 md:p-5`} aria-labelledby="admin-proxy-publication-title">
      <h2 id="admin-proxy-publication-title" className="font-extrabold">販売者確認と代理公開</h2>
      {product.acceptanceMode === "INSTANT" ? <dl className="flex flex-wrap gap-x-3 text-sm">
        <dt className="font-bold">予約の受付方法</dt><dd>即時決済（有料は支払い完了で予約確定）</dd>
      </dl> : product.acceptanceMode === "APPROVAL" ? <dl className="flex flex-wrap gap-x-3 text-sm">
        <dt className="font-bold">予約の受付方法</dt><dd>承認後に決済（申込時はカード情報を受け取らず、事務局が承認後の支払URLを手動案内）</dd>
      </dl> : null}
      <p className="text-sm text-ink-soft">現在の保存版・販売条件・掲載同意版・事務局担当者・確認方法を公開と同じtransactionで監査記録します。自由記入欄や個人情報は記録しません。</p>
      <div className="rounded-xl border border-line bg-sand/40 p-3 text-xs text-ink-soft">
        <p className="font-bold text-ink">{product.draft.content.japaneseOnly === true ? "事務局の日本語原稿レビュー" : "事務局の英語原稿レビュー"}</p>
        <p className="mt-1">{product.adminEnglishReview?.reviewed ? "現在の保存版を確認済みです。" : (product.draft.content.japaneseOnly === true ? "日本語原稿を読み、内容を確認してください。" : "英語文面を読み、日本語原稿との対応を確認してください。")}</p>
        <dl className="mt-2 grid gap-1 break-all font-mono">
          <div><dt className="inline font-sans font-bold">Content: </dt><dd className="inline">{product.adminEnglishReview?.contentFingerprint ?? "unavailable"}</dd></div>
          <div><dt className="inline font-sans font-bold">Japanese: </dt><dd className="inline">{product.adminEnglishReview?.japaneseFingerprint ?? "incomplete"}</dd></div>
          <div><dt className="inline font-sans font-bold">English: </dt><dd className="inline">{product.adminEnglishReview?.englishFingerprint ?? "incomplete"}</dd></div>
        </dl>
      </div>
      <label className="block text-sm font-bold text-ink-soft">販売者への確認方法<select value={sellerConfirmationMethod} onChange={(event) => setSellerConfirmationMethod(event.target.value as "" | "VERBAL" | "WRITTEN")} className="mt-1 block w-full rounded-xl border border-line bg-white px-3 py-2 font-normal"><option value="">選択してください</option><option value="VERBAL">口頭</option><option value="WRITTEN">書面・メッセージ</option></select></label>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={sellerConfirmed} onChange={(event) => setSellerConfirmed(event.target.checked)} className="mt-1" /><span>販売者へ現在の公開内容・販売条件・掲載条件を確認済みです。</span></label>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={publicationPhotoRightsConfirmed} onChange={(event) => setPublicationPhotoRightsConfirmed(event.target.checked)} className="mt-1" /><span>公開対象の写真について掲載権利を確認済みです。</span></label>
    </section> : null}
    {!adminDraft && !product.nihoSupportSales && product.salesPlan && !(product.salesPlan.current.chargeMode === "PLATFORM" && product.salesPlan.current.sellerParty === "PROVIDER") && product.salesPlan.current.plan !== "NIHO_SUPPORT_15" && !(product.independentSales && product.salesPlan.current.plan === "INDEPENDENT_10") ? <section className={`${HOST_SURFACE} mb-4 space-y-3 p-4 md:p-5`} aria-labelledby="owner-sales-plan-title">
      <h2 id="owner-sales-plan-title" className="font-extrabold">{product.salesPlan.current.plan === "MANAGED_20" ? "NIHO完全代行から本人販売へ切り替える" : "本人販売のプランを変更する"}</h2>
      <p className="text-sm text-ink-soft">この体験だけを切り替えます。公開URL・商品・開催枠・在庫は変わりません。切替中は新しい受付を止め、残っている旧条件の決済を元のStripeアカウントで失効または照合してから新条件へ切り替えます。</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm"><dt>現在</dt><dd>{product.salesPlan.current.plan === "MANAGED_20" ? "完全代行 20%" : product.salesPlan.current.plan === "SUPPORTED_15" ? "本人販売＋サポート 15%" : "本人販売 10%"}（版 {product.salesPlan.current.revision}）</dd><dt>切替状態</dt><dd>{product.salesPlan.phase === "ACTIVE" ? "受付中" : "旧決済の照合中（新規受付停止）"}</dd></dl>
      <fieldset disabled={busy || product.salesPlan.phase !== "ACTIVE" || !product.ownerSalesPlanAgreementVersion} className="space-y-2"><legend className="text-sm font-extrabold">切替後の条件</legend><label className="flex items-start gap-2 text-sm"><input type="radio" checked={ownerSalesPlan === "SUPPORTED_15"} onChange={() => setOwnerSalesPlan("SUPPORTED_15")} className="mt-1" /><span><strong>本人販売＋サポート 15%</strong><br />本人の同じ販売者プロフィール・同意済み受取口座で直接決済します。</span></label><label className="flex items-start gap-2 text-sm"><input type="radio" checked={ownerSalesPlan === "INDEPENDENT_10"} onChange={() => setOwnerSalesPlan("INDEPENDENT_10")} className="mt-1" /><span><strong>本人販売 10%</strong><br />本人の同じ販売者プロフィール・同意済み受取口座で直接決済します。</span></label></fieldset>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={ownerSalesPlanAccepted} disabled={busy || product.salesPlan.phase !== "ACTIVE" || !product.ownerSalesPlanAgreementVersion} onChange={(event) => setOwnerSalesPlanAccepted(event.target.checked)} className="mt-1" /><span>現在のOWNERとして、選択した料率・販売者・決済経路と同意版（{product.ownerSalesPlanAgreementVersion ?? "未設定"}）を確認し、この体験だけを切り替えます。</span></label>
      {product.salesPlan.pending ? <div className="space-y-2">
        <p className="text-sm">切替先は{product.salesPlan.pending.plan === "SUPPORTED_15" ? "本人販売＋サポート 15%" : "本人販売 10%"}です。</p>
        <button type="button" disabled={busy || !product.salesPlan.transitionCommandId} className={consoleButtonClass("primary")} onClick={() => void switchManagedSalesPlan()}>旧決済の照合を再開</button>
      </div> : <button type="button" disabled={busy || dirty || product.salesPlan.phase !== "ACTIVE" || !ownerSalesPlanAccepted || ownerSalesPlan === product.salesPlan.current.plan || !product.ownerSalesPlanAgreementVersion} className={consoleButtonClass("primary")} onClick={() => void switchManagedSalesPlan()}>{salesPlanCommandId ? "同じ切替結果を確認" : "新規受付を止めて切り替える"}</button>}
    </section> : null}
    {dirty ? <p className="mb-3 rounded-xl bg-amber-50 p-3 text-amber-950" role="status">未保存の変更があります。公開・停止は保存後に実行できます。</p> : null}
    {product.publicationNeedsUpdate ? <p className="mb-3 rounded-xl bg-amber-50 p-3 text-amber-950" role="status">現在の掲載版を維持しています。公開条件を満たす変更を反映すると、確認後に新しい掲載版へ切り替わります。</p> : null}
    {error || conflictProduct ? <div role="alert" className="mb-3 rounded-xl bg-rose-50 p-3 text-rose-900">{error ? <p><HostErrorMessage text={error} /></p> : null}{conflictProduct ? <><p className="mt-2 text-sm">サーバーの最新状態: {conflictProduct.draft.publicTitle}（{STATUS_COPY[conflictProduct.status]}・version {conflictProduct.version}）</p><div className="mt-2 flex flex-wrap gap-2"><button type="button" disabled={busy} className={consoleButtonClass("secondary")} onClick={() => void replaceDraftWithLatest()}>入力を破棄して最新を読み込む</button><button type="button" disabled={busy} className={consoleButtonClass("primary")} onClick={() => void reapplyDraftOnLatest()}>自分の入力を残して続ける</button></div></> : null}</div> : null}
    {notice ? <p role="status" className="mb-3 rounded-xl bg-green-50 p-3 text-green-900">{notice}</p> : null}
    {product.status === "SUSPENDED" ? <p className="mb-3 rounded-xl bg-amber-50 p-3 text-amber-950">運営停止中です。入力と下書きは保存できますが、再開は運営の停止解除後に行えます。</p> : null}
    <form id="product-editor" aria-busy={busy} onSubmit={(event) => void saveAll(event)} className="scroll-mt-24 space-y-4">
      <fieldset disabled={busy} className="space-y-4 border-0 p-0">
      <section className={`${HOST_SURFACE} space-y-4 p-4 md:p-6`}><h2 className="text-base font-extrabold">商品情報・英語原稿</h2><label className="flex items-start gap-2 rounded-xl border border-line bg-sand/40 p-4 text-sm"><input type="checkbox" className="mt-1" checked={content.japaneseOnly === true} disabled={busy} onChange={(event) => changeJapaneseOnly(event.target.checked)} /><span><b>日本語のみで公開する</b><span className="block text-ink-soft">英語の原稿は作らず、日本語のページ（/ja）にだけ載せます。公開上の商品名は日本語の商品名と同じになります。</span></span></label><Field label="公開URL用slug" value={slug} onChange={setSlug} />{content.japaneseOnly === true ? null : <Field label="商品名（英語・公開用）" value={title} onChange={updateEnglishTitle} />}<Field label="大人1人の基本料金（税込・円）" value={unitAmount} onChange={setUnitAmount} /><p className="text-sm text-muted">販売者表示: {product.sellerDisplayName || "未設定"}</p>{content.japaneseOnly === true ? null : <>{textField("lead", "紹介文（英語）", typeof content.lead === "string" ? content.lead : "", 2)}{textField("description", "体験の説明（英語）", typeof content.description === "string" ? content.description : "", 7)}<Field label="当日の言語（英語）" value={isRecord(content.facts) && typeof content.facts.language === "string" ? content.facts.language : ""} onChange={(next) => updateEnglishContent("facts", { ...(isRecord(content.facts) ? content.facts : {}), language: next })} />{listField("highlights", "体験の特徴（英語・1行ごと）")}{listField("included", "料金に含まれるもの（英語・1行ごと）")}{listField("notIncluded", "料金に含まれないもの（英語・1行ごと）")}{listField("knowBeforeYouGo", "参加前に知っておくこと（英語・1行ごと）")}{listField("notSuitableFor", "参加に向かない条件（英語・1行ごと）")}</>}<div className="rounded-xl border border-line bg-sand/40 p-4"><h3 className="font-extrabold">{content.japaneseOnly === true ? "日本語原稿" : "日本語原稿・英語翻訳"}</h3><p className="mt-1 text-sm text-ink-soft">{adminDraft ? "日本語と手入力の英語原稿を照合し、OWNER本人の確認とは区別された事務局レビューとして確定します。" : "英語は手入力でも翻訳案からでも準備できます。日英の内容を照合し、英語原稿を確認してから保存してください。"}</p><div className="mt-4 space-y-4"><Field label="商品名（日本語）" value={japaneseManuscript(content).title} onChange={(next) => updateJapanese("title", next)} /><Field label="紹介文（日本語）" value={japaneseManuscript(content).lead} multiline rows={2} onChange={(next) => updateJapanese("lead", next)} /><Field label="体験の説明（日本語）" value={japaneseManuscript(content).description} multiline rows={5} onChange={(next) => updateJapanese("description", next)} /><Field label="当日の言語（日本語）" value={japaneseManuscript(content).language} onChange={(next) => updateJapanese("language", next)} /><Field label="特徴（日本語・1行ごと）" value={japaneseManuscript(content).highlights.join("\n")} multiline rows={3} onChange={(next) => updateJapanese("highlights", next.split("\n").filter(Boolean))} /><Field label="含まれるもの（日本語・1行ごと）" value={japaneseManuscript(content).included.join("\n")} multiline rows={2} onChange={(next) => updateJapanese("included", next.split("\n").filter(Boolean))} /><Field label="含まれないもの（日本語・1行ごと）" value={japaneseManuscript(content).notIncluded.join("\n")} multiline rows={2} onChange={(next) => updateJapanese("notIncluded", next.split("\n").filter(Boolean))} /><Field label="参加前の注意（日本語・1行ごと）" value={japaneseManuscript(content).knowBeforeYouGo.join("\n")} multiline rows={2} onChange={(next) => updateJapanese("knowBeforeYouGo", next.split("\n").filter(Boolean))} /><Field label="参加に向かない条件（日本語・1行ごと）" value={japaneseManuscript(content).notSuitableFor.join("\n")} multiline rows={2} onChange={(next) => updateJapanese("notSuitableFor", next.split("\n").filter(Boolean))} />{content.japaneseOnly === true ? <p className="text-xs text-muted">日本語のみで公開します。英語の原稿・確認は要りません。{adminDraft ? "保存後、「事務局として日本語原稿を確認」を押してください。" : ""}</p> : null}{content.japaneseOnly === true && adminDraft ? <button type="button" disabled={busy || dirty || product.adminEnglishReview?.reviewed === true} className={consoleButtonClass("secondary")} onClick={() => void confirmAdminEnglish()}>事務局として日本語原稿を確認</button> : null}{content.japaneseOnly === true ? null : !adminDraft ? <><div className="flex flex-wrap gap-2"><button type="button" disabled={translationBusy || busy} className={consoleButtonClass("secondary")} onClick={() => void generateEnglish()}>{translationBusy ? "翻訳中…" : "日本語から英語案を作成"}</button><button type="button" disabled={translationBusy || busy || englishIsConfirmed(content.translation)} className={consoleButtonClass("secondary")} onClick={confirmEnglish}>英語原稿を確認</button></div><p className="text-xs text-muted">{englishIsConfirmed(content.translation) ? "英語原稿を確認済み" : "未確認の英語原稿は公開できません。日本語を編集すると確認状態が解除されます。"}</p>{liveEnglishStaleNote(product.status, englishIsConfirmed(content.translation)) ? <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">{liveEnglishStaleNote(product.status, englishIsConfirmed(content.translation))}</p> : null}</> : <><button type="button" disabled={busy || dirty || product.adminEnglishReview?.reviewed === true} className={consoleButtonClass("secondary")} onClick={() => void confirmAdminEnglish()}>事務局として英語原稿を確認</button><p className="text-xs text-muted">{product.adminEnglishReview?.reviewed ? "現在の保存版の日英fingerprintを事務局レビューとして記録済みです。" : "保存後、事務局担当者が日英原稿を照合して確認してください。OWNER本人の確認としては記録されません。"}</p></>}</div></div><Field label="集合場所の公開区分" value={String(content.meetingPointDisclosure ?? "AFTER_BOOKING")} onChange={(next) => setContent((current) => ({ ...current, meetingPointDisclosure: next === "PUBLIC" ? "PUBLIC" : "AFTER_BOOKING" }))} /><Field label="予約前に公開する集合概要" value={typeof content.meetingOverview === "string" ? content.meetingOverview : ""} multiline rows={3} onChange={(next) => updateContent("meetingOverview", next || null)} /></section>
      <section className={`${HOST_SURFACE} space-y-4 p-4 md:p-6`}>
        <h2 className="text-base font-extrabold">料金・販売条件</h2>
        <div className="rounded-xl bg-sand/40 p-3">
          <h3 className="font-bold">開催枠ごとの大人料金（税込・円）</h3>
          <p className="mt-1 text-sm text-ink-soft">空欄のままなら上の商品情報にある基本料金をすべての開催枠に使います。枠別料金を使う場合は、現在の開催枠をすべて入力してください。</p>
          {product.offers.length ? <div className="mt-3 grid gap-3">{product.offers.map((offer) => {
            const price = terms.offerPrices.find((item) => item.offerId === offer.id)?.adultPriceYen ?? "";
            return <Field key={offer.id} label={offerLabel(offer)} value={price} onChange={(next) => setTerms((current) => ({
              ...current,
              offerPrices: current.offerPrices.map((item) => item.offerId === offer.id ? { ...item, adultPriceYen: next } : item),
            }))} placeholder={`基本料金 ¥${unitAmount || "未入力"}`} />;
          })}</div> : <p className="mt-3 text-sm font-bold text-amber-950">先にカレンダーで開催日を追加すると、枠別料金を入力できます。</p>}
        </div>
        <label className="flex min-h-11 items-center gap-2 font-bold"><input type="checkbox" checked={terms.childPricingEnabled} onChange={(event) => setTerms((current) => ({ ...current, childPricingEnabled: event.target.checked }))} />子ども料金を設定する</label>
        {terms.childPricingEnabled ? <div className="grid gap-4 rounded-xl border border-line p-3 md:grid-cols-2">
          <Field label="子ども1人の料金（税込・円）" value={terms.childPriceYen} onChange={(next) => setTerms((current) => ({ ...current, childPriceYen: next }))} />
          <Field label="子ども料金の最少年齢" value={terms.childMinAge} onChange={(next) => setTerms((current) => ({ ...current, childMinAge: next }))} />
          <Field label="子ども料金の最高年齢" value={terms.childMaxAge} onChange={(next) => setTerms((current) => ({ ...current, childMaxAge: next }))} />
          <label className="flex min-h-11 items-center gap-2 text-sm font-bold"><input type="checkbox" checked={terms.childAdultRequired} onChange={(event) => setTerms((current) => ({ ...current, childAdultRequired: event.target.checked }))} />大人の同伴を必須にする</label>
        </div> : null}
        <p className="text-sm text-muted">無料体験は0円、有料料金は50円以上で入力してください。1〜49円は保存できません。</p>
        <div className="grid gap-4 md:grid-cols-2"><Field label="最少申込人数" value={terms.minimumParticipants} onChange={(next) => setTerms((current) => ({ ...current, minimumParticipants: next }))} /><Field label="最少課金人数" value={terms.minimumChargeableParticipants} onChange={(next) => setTerms((current) => ({ ...current, minimumChargeableParticipants: next }))} /><Field label="1組の上限人数" value={terms.maxPartySize} onChange={(next) => setTerms((current) => ({ ...current, maxPartySize: next }))} /><Field label="最少催行人数（任意）" value={terms.minimumAttendance} onChange={(next) => setTerms((current) => ({ ...current, minimumAttendance: next }))} /></div>
        <label className="block text-sm font-bold text-ink-soft">取消条件<select value={terms.cancellationPolicy} onChange={(event) => setTerms((current) => ({ ...current, cancellationPolicy: event.target.value as PublicationTermsForm["cancellationPolicy"] }))} className="mt-1 block w-full rounded-xl border border-line bg-white px-3 py-2"><option value="">選択してください</option><option value="CUSTOM">独自の取消期限・返金割合</option><option value="FREE_UNTIL_24H">開始24時間前まで無料</option><option value="FREE_UNTIL_48H">開始48時間前まで無料</option><option value="NONE">返金なし</option></select></label>
        {terms.cancellationPolicy === "CUSTOM" ? <div className="grid gap-4 md:grid-cols-2">
          <label className="block text-sm font-bold text-ink-soft">無料取消の期限（開始前）<div className="mt-1 grid grid-cols-[1fr_auto] gap-2"><input value={terms.cancellationWindowValue} onChange={(event) => setTerms((current) => ({ ...current, cancellationWindowValue: event.target.value }))} inputMode="numeric" className="w-full rounded-xl border border-line bg-white px-3 py-2 font-normal text-ink" /><select value={terms.cancellationWindowUnit} onChange={(event) => setTerms((current) => ({ ...current, cancellationWindowUnit: event.target.value as PublicationTermsForm["cancellationWindowUnit"] }))} className="rounded-xl border border-line bg-white px-3 py-2"><option value="DAYS">日前</option><option value="HOURS">時間前</option><option value="MINUTES">分前</option></select></div></label>
          <label className="block text-sm font-bold text-ink-soft">期限内の返金割合（%）<input value={terms.cancellationRefundPercent} onChange={(event) => setTerms((current) => ({ ...current, cancellationRefundPercent: event.target.value }))} inputMode="decimal" placeholder="例: 100 または 37.5" className="mt-1 w-full rounded-xl border border-line bg-white px-3 py-2 font-normal text-ink" /></label>
        </div> : null}
        <p className="text-sm text-muted">取消期限と返金割合には確定済みの条件を入力してください。未設定の値は公開できません。最少催行人数は運営情報で、達しない場合の自動取消・返金はありません。</p>
      </section>
      <section className={`${HOST_SURFACE} space-y-4 p-4 md:p-6`}>
        <h2 className="text-base font-extrabold">{adminDraft ? "商品写真" : "体験の写真"}</h2>
        <p className="text-sm text-ink-soft">{adminDraft ? "代理登録ではこの商品の写真だけを準備できます。" : "ここで設定する写真はこの体験にだけ反映されます。ホスト共通の写真・ロゴはプロフィールで設定できます。"}</p>
        {!adminDraft ? <Link href={page("/host/profile")} className={`${consoleButtonClass("secondary", "sm")} inline-flex`}>ホストの写真・ロゴをプロフィールで編集</Link> : null}
        <h3 className="font-bold">この体験の写真</h3>
        {mediaDraft.map((photo) => <div key={photo.id} className="grid gap-3 rounded-xl border border-line p-3 md:grid-cols-[5rem_1fr]">
          <Image src={photo.previewUrl} alt={photo.altText} width={80} height={80} unoptimized className="size-20 rounded-lg object-cover" />
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="写真の説明（英語）" value={photo.altText} onChange={(next) => updatePhoto(photo.id, { altText: next })} />
            <Field label="写真の説明（日本語）" value={photo.altTextJa} onChange={(next) => updatePhoto(photo.id, { altTextJa: next })} />
            <Field label="写真クレジット（任意）" value={photo.publicCredit ?? ""} onChange={(next) => updatePhoto(photo.id, { publicCredit: next.trim() ? next : null })} />
            <div className="flex flex-wrap gap-2 md:col-span-2">
              <button type="button" disabled={busy || galleryMedia[0]?.id === photo.id} className={consoleButtonClass("secondary", "sm")} onClick={() => movePhoto(photo.id, -1)}>左へ</button>
              <button type="button" disabled={busy || galleryMedia.at(-1)?.id === photo.id} className={consoleButtonClass("secondary", "sm")} onClick={() => movePhoto(photo.id, 1)}>右へ</button>
              <button type="button" disabled={busy} className={consoleButtonClass("secondary", "sm")} onClick={() => removePhoto(photo.id)}>下書きから削除</button>
            </div>
          </div>
        </div>)}
        {!mediaDraft.length ? <p className="text-sm text-muted">掲載写真はまだありません。</p> : null}
        <label className="block text-sm font-bold text-ink-soft">写真の説明（英語）<input value={photoAlt} onChange={(event) => setPhotoAlt(event.target.value)} className="mt-1 w-full rounded-xl border border-line bg-white px-3 py-2 font-normal" /></label>
        <label className="block text-sm font-bold text-ink-soft">写真の説明（日本語）<input value={photoAltJa} onChange={(event) => setPhotoAltJa(event.target.value)} className="mt-1 w-full rounded-xl border border-line bg-white px-3 py-2 font-normal" /></label>
        <Field label="写真クレジット（任意）" value={photoCredit} onChange={setPhotoCredit} />
        {!adminDraft ? <HostSharedPhotoOffer disabled={busy || !!conflictProduct} onUse={(photo) => { setSelectedPhoto(photo); setSharedPhotoName(photo.name); setPhotoRights(null); }} /> : null}
        <label className="block text-sm"><input type="file" accept="image/jpeg,image/png" disabled={busy} onChange={(event) => { setSelectedPhoto(event.target.files?.[0] ?? null); setSharedPhotoName(null); setPhotoRights(null); }} className="block" /></label>
        {sharedPhotoName && selectedPhoto ? <p className="text-sm text-ink-soft">共有された写真を選択中: <span className="[overflow-wrap:anywhere]">{sharedPhotoName}</span>。写真の説明と権利の確認はこの下の入力で行います。</p> : null}
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={rightsConfirmed} disabled={busy || !selectedPhoto} onChange={(event) => setPhotoRights(event.target.checked && selectedPhoto ? { file: selectedPhoto, productId: product.id, placement: "GALLERY" } : null)} /><span>この写真をこの体験に公開する権利があり、権利者と写っている方から明示的な許諾を得ています。</span></label>
        <button type="button" disabled={busy || !!conflictProduct || !selectedPhoto || !rightsConfirmed || !photoAlt.trim() || !photoAltJa.trim()} className={consoleButtonClass("secondary")} onClick={() => void uploadPhoto()}>写真を追加・差し替え</button>
      </section>
      </fieldset>
    </form>
    <fieldset disabled={busy} className="mt-4 border-0 p-0">
    <section className={`${HOST_SURFACE} space-y-4 p-4 md:p-6`}>
      <h2 className="font-extrabold">当日の流れ</h2>
      {timelineSection("en", timelineItems(content.timeline))}
      {timelineSection("ja", japaneseManuscript(content).timeline)}
      {faqSection("en")}
      {faqSection("ja")}
    </section>
    </fieldset>
    <section className={`${HOST_SURFACE} mt-4 p-4 md:p-6`}><h2 className="font-extrabold">開催日程</h2><p className="mt-1 text-sm text-ink-soft">日程と定員はカレンダーで登録します。商品を保存してから開催日を追加してください。</p><Link className={`${consoleButtonClass("secondary")} mt-3 inline-flex`} href={calendarHref}>カレンダーを開く</Link></section>
    {stateConfirm ? (
      <HostConfirmDialog
        title={stateConfirm === "stop" ? "新しい予約を停止しますか？" : adminDraft ? "事務局の代理公開として公開しますか？" : "この商品を公開しますか？"}
        description={stateConfirm === "stop"
          ? "この商品の新しい予約を停止します。受け付けた予約はそのまま残ります。"
          : adminDraft
            ? "販売者への確認を記録します。公開条件と受取口座の状態を確認し、公開します。"
            : "掲載条件を確認し、この商品を公開します。公開内容と販売条件に同意します。"}
        focusRef={stateConfirmStay}
        stayRef={stateConfirmStay}
        confirm={<button type="submit" className={consoleButtonClass("primary")}>{stateConfirm === "stop" ? "停止する" : "同意して公開する"}</button>}
        onConfirm={() => { const action = stateConfirm; void runStateChange(action); }}
        onClose={() => setStateConfirm(null)}
      />
    ) : null}
  </HostPageBody>;
}
