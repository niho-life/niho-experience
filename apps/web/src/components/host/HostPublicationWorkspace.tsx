"use client";

import Link from "next/link";
import { ProductMemberSelection, useProductMemberSelection } from "./ProductMemberSelection";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HOST_SURFACE, consoleButtonClass } from "./host-ui";
import { MapboxLocationMap } from "@/components/MapboxLocationMap";
import { HostPageBody, PageHead } from "./ui";
import { HostIcon } from "./HostIcon";
import { HostAgentSalesSection } from "./HostAgentSalesSection";
import { HostIndependentSalesSection, independentSalesAction } from "./HostIndependentSalesSection";
import { HostSalesPlanChooser, salesPlanChooserShown } from "./HostSalesPlanChooser";
import { consentSummary } from "./publication-consent-summary";
import { localReauthHref, markReauth, REAUTH_AFTER, REAUTH_BEFORE, reauthSessionStorage, takeReauthMark } from "./host-reauth";
import { HostNihoSupportSalesSection, isNihoSupportPlan } from "./HostNihoSupportSalesSection";
import { salesPlanConfirmCopy, salesPlanNeedsConfirm, type SalesPlanChange, type SalesPlanChoice } from "./publication-sales-confirm";
import { HostSharedPhotoOffer } from "./HostSharedPhoto";
import { HostConfirmDialog } from "./HostConfirmDialog";
import { useHostTranslationAvailable } from "./HostTranslationContext";
import { HostErrorMessage } from "./HostProviderRequired";
import { hostErrorText } from "./host-request-error";
import { hostPayoutSettingsPath, withProvider } from "@/lib/host/routes";
import { hostApiPath } from "@/lib/host/api-path";
import { PHOTO_COPY, preparePhoto } from "./host-photo-prepare";
import {
  asPublicationPrice,
  normalizeNumberText,
  numberFieldProblem,
  travelerCancellationText,
  publicationTermsForm,
  publicationTermsPayload,
  withBlankOfferPricesFilled,
  type PublicationTermsForm,
} from "./publication-terms";
import { publicationCanPublish } from "./publication-workflow";
import { EditorCardGroups, HostEditorBand, HostEditorReference, HostExperienceEditorLayout, HostExperienceItemEditor, useEditorWide, type ItemEditorVariant } from "./HostExperienceEditorLayout";
import { availableEditorItems, blockerDestinationFor, blockerItemFor, buildEditorCards, draftManuscripts, missingManuscriptKeys, requiredEmptyItems } from "./publication-editor-cards";
import { defaultEditorItem, editorItemTab, EDITOR_TABS, type EditorTab } from "./publication-editor-layout";
import { saveEffectLine } from "./publication-save-effect";
import { HostSegmented } from "./HostSegmented";
import { HostSwitch } from "./HostSwitch";
import { HostNotice } from "./HostNotice";
import { DANGER_BUTTON } from "./HostBookingDialogs";
import { hostActionClass } from "./host-ui";
import { copyEditorItem, EDITOR_ITEMS, editorItems, isEditorItemChanged, isManuscriptItem, isTermsItem, parseEditorItem, reapplyEditorItems, withoutPhotoReferences, type EditorForm, type EditorItem } from "./publication-editor-items";
import { useExperienceEditorNavigation } from "./use-experience-editor-navigation";
import "./host-experience-editor.css";
import { PUBLICATION_ACTION_NOTICE, PUBLICATION_ACTION_PATH, publicationConfirmCopy, publicationStages, splitBlockers, type PublicationAction } from "./publication-stages";
import { canonicalPublicationJson as canonicalJson, confirmPublicationEnglish, englishIsConfirmed, englishPublicationManuscript, liveEnglishStaleNote, publicationManuscriptFingerprint } from "./publication-confirmation";
import { photoRightsConfirmed, type PhotoRightsConfirmation } from "./photo-rights";
import { HOST_MENU_ROW, HostBookingLinkCopy } from "./HostBookingLinkCopy";
import { HostBookingGuideFields, useHostBookingGuide } from "./HostBookingGuides";
import { HostPublicationPreview } from "./HostPublicationPreview";
import { previewEditTargets } from "./publication-preview";
import { HostGuestChangeSetting } from "./HostGuestChangeSetting";
import { providerBookingLinkAvailable } from "@/lib/provider-booking-link";
import { EMBED_JAPANESE_ONLY, EMBED_NOT_PUBLISHED, embedIntro } from "@/host/embed-copy";
import { ProductClassificationFields, useProductClassification } from "./ProductClassificationPanel";
import { HostInfoTip } from "./HostInfoTip";
import { EDITOR_INPUT, EditorCheckList, EditorChoice, EditorDialog, EditorField, EditorRows, EditorSubheading, EditorSwitch, EditorUnitField, FieldProblem } from "./HostEditorParts";
import { BLANK_JAPANESE_MANUSCRIPT, fillUnlistedAlt, languageSyncFollower, languageSyncOutOfSync, manuscriptHasContent, publicationEnglishTitle, publicationListing, readLanguageSync, savedLanguageSync, withLanguageSync, withPublicationListing, type PublicationListing } from "./publication-language";
import { publicationSlugFromTitle, publicationSlugRetry } from "./publication-slug";
import { PUBLICATION_FAQ_LIMITS, publicationContentFaqProblem, publicationFaqProblem, publicationFaqRows, withPublicationFaq, type PublicationFaqRow } from "./publication-faq";
import { HostExperienceList } from "./HostExperienceList";
import { AmountInput, Field, MeetingCoordinatesEditor, ParticipantField } from "./HostPublicationFields";
import { apiErrorMessage, BLOCKER_COPY, createMissingText, createNameLabel, writeOutcomeNeedsReconciliation } from "./publication-workspace-copy";
import {
  base64UrlUtf8, blankContent, blankJapanese, clearLocal, contentFrom, emptyTerms, hrefForPublishedDraft, isRecord, japaneseManuscript, lines, mapArea, mapCoordinate,
  mediaForm, offerLabel, parseBaseline, saveLocal, savedEditorForm, STATUS_COPY, storedMedia, storedTerms, stringRows, timelineItems, withoutEmptyRowsIn,
  type LocaleManuscript, type Media, type Product, type ProductResponse, type TimelineItem,
} from "./publication-workspace-model";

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
  /** The host this screen is for, shown small in the editor's band (HCD 決めごと1: which host is being touched). */
  hostName?: string;
};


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
  hostName,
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
  /** The host's list has been read (or failed): until then it does not say 「まだ体験がありません」. */
  const [listLoaded, setListLoaded] = useState(false);
  const [listAttempt, setListAttempt] = useState(0);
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
  /** 選んだ写真を、送れる大きさに整えている間（#891）。 */
  const [photoPreparing, setPhotoPreparing] = useState<"resizing" | "resized" | null>(null);
  /** 写真を選んだ回数。縮めている間に選び直したとき、あとから古い方の結果が選択に戻らないようにする。 */
  const photoChoice = useRef(0);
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
  // 掲載言語の初めは、日本語と英語（決定 G、#891）。日本語で書けば、英語には翻訳できる。
  const [createListing, setCreateListing] = useState<PublicationListing>({ en: true, ja: true });
  const [listingNotice, setListingNotice] = useState("");
  const [createTitle, setCreateTitle] = useState("");
  const [createPrice, setCreatePrice] = useState("");
  /** Which tab's translation waits for its confirmation: the one that would be replaced. */
  const [translateConfirm, setTranslateConfirm] = useState<"en" | "ja" | null>(null);
  // 英訳が使えない設定のときは、翻訳の操作と案内を出さない（英語の欄は自分で書く、#912）。
  const translationAvailable = useHostTranslationAvailable();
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
  /** 販売プランを選ぶ・切り替える前の確認（#867）。チェックと1回押しだけで確定させない。 */
  const [salesConfirm, setSalesConfirm] = useState<{ plan: SalesPlanChoice; change: SalesPlanChange } | null>(null);
  /** 売り方を選ぶときに、ログインが古くて、もう一度ログインが要る（#891）。移る前に理由を言う。行き先は、このサイトの中のパスだけ。 */
  const [reauthHref, setReauthHref] = useState<string | null>(null);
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
  /** 保存していない入力がある（項目の入力のほか、集合案内・分類・メンバー）。公開・受付の操作は、保存してから。 */
  const unsavedInput = needsSave || bookingGuide.dirty;
  // 体験の編集の左の一覧（#841）。保存済みの内容と公開条件から決まる。PC で何も選んでいないときに開く項目（既定）もここで決める。
  const wide = useEditorWide();
  // The tab of an item the address already names (`?edit=price`), else the page's. Only the browser knows the address.
  const [manualTab, setManualTab] = useState<EditorTab>(() => {
    const named = typeof window === "undefined" ? null : parseEditorItem(new URLSearchParams(window.location.search).get("edit"));
    return named ? editorItemTab(named) : "page";
  });
  const savedBlockers = product?.publicationBlockers ?? [];
  const draftText = draftManuscripts(content, title);
  const draftMissing = missingManuscriptKeys(listing, draftText.english, draftText.japanese);
  const scheduledTerms = initialTerms ?? editorSaved?.terms ?? emptyTerms;
  const cancellationNeedsParty = !!product && !product.saleTerms && !!scheduledTerms.cancellationPolicy;
  const blockerContext = { missingKeys: draftMissing, cancellationNeedsParty };
  const cardLocale: "en" | "ja" = editorLocale ?? (listing.en ? "en" : "ja");
  const cardInput = product && editorSaved && !adminDraft ? {
    product, saved: editorSaved, locale: cardLocale, listing, savedBlockers, blockerContext, scheduledTerms,
    memberNames: [...new Set(memberSelection.data?.selected.map((member) => member.name ?? "プロフィールを公開すると選べます") ?? [])],
    membersEditable: !!membersProviderId,
    guide: { state: (bookingGuide.loading ? "loading" : bookingGuide.error ? "error" : bookingGuide.hasGuide ? "filled" : "empty") as "loading" | "error" | "filled" | "empty",
      summary: bookingGuide.saved?.guide?.collectionOverview || bookingGuide.guideEntries.filter(([, present]) => present).map(([label]) => label).join("・") },
    owner,
    saleAvailable: !!(product.agentSales || product.independentSales || product.nihoSupportSales),
    classification: { shown: listing.ja && !classification.hidden && classification.value !== null,
      hasValues: !!(classification.value?.category || classification.value?.area || classification.value?.companions.length || classification.value?.occasions.length) },
    embed: { enabled: embedEnabled, available: providerBookingLinkAvailable(product) && content.japaneseOnly !== true },
    calendarHref: page(`/host/calendar?experience=${encodeURIComponent(product.id)}`),
  } : null;
  const editorCards = cardInput ? buildEditorCards(cardInput) : [];
  // The default item follows what is saved, not what is being typed: it must not move away from the field the host is writing in.
  const savedText = editorSaved ? draftManuscripts(editorSaved.content, editorSaved.title) : null;
  const defaultCards = cardInput && savedText && editorSaved
    ? buildEditorCards({ ...cardInput, blockerContext: { missingKeys: missingManuscriptKeys(publicationListing(editorSaved.content), savedText.english, savedText.japanese), cancellationNeedsParty } })
    : [];
  // From `lg`, an experience's editor shows the page a traveller sees when no item is chosen (#840): nothing opens by itself. The Admin's draft
  // and a new experience have no page yet, and keep opening the item that needs filling first.
  const pagePreview = wide && !adminDraft && !create && !!productId;
  const defaultItem = wide && defaultCards.length && !pagePreview
    ? defaultEditorItem({ requiredEmpty: requiredEmptyItems(defaultCards), available: availableEditorItems(defaultCards), tab: manualTab })
    : null;
  const navigation = useExperienceEditorNavigation({
    implicitItem: defaultItem,
    // The tab follows an item only once it is really moved to (after any question about unsaved input).
    onChosen: (item) => setManualTab(editorItemTab(item)),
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
    queueMicrotask(() => { if (active) void refresh().then(() => {
      // 売り方を選ぶ途中の再ログインから戻ってきた：同意はまだ記録されていないので、もう一度押してもらう（#891）。
      if (active && takeReauthMark(reauthSessionStorage(), productId)) setNotice(REAUTH_AFTER);
    }).catch((reason) => { if (active) setError(hostErrorText(reason, "体験を読み込めませんでした。読み直してください。")); }); });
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
      }).catch((reason) => { if (active) setError(hostErrorText(reason, "販売者表示を読み込めませんでした。読み直してください。")); }); });
      return () => { active = false; };
    }
    if (productId) return;
    let active = true;
    queueMicrotask(() => { if (active) void fetch(api(apiBase), { cache: "no-store", credentials: "same-origin" }).then(async (response) => {
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(apiErrorMessage(body, response.status));
      if (active && isRecord(body) && Array.isArray(body.products)) setProducts(body.products as Product[]);
      if (active) setListLoaded(true);
    }).catch((reason) => { if (active) { setError(hostErrorText(reason, "体験を読み込めませんでした。読み直してください。")); setListLoaded(true); } }); });
    return () => { active = false; };
  }, [adminCreate, api, apiBase, productId, listAttempt]);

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
    if (navigation.shown === "photos" || navigation.shown === "timeline" || navigation.shown === "address") return;
    queueMicrotask(() => { setActivePhotoId(null); setTimelineIndex(null); setSlugEditing(false); });
  }, [navigation.shown]);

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
      setError(hostErrorText(reason, "作成の結果を確認できません。入力は残しています。一覧を読み直してください。"));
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
    if (faqProblem) { setError(`${faqProblem}入力は、このタブを閉じるまで残しています。`); return null; }
    // The first sale terms PUT needs both the party and cancellation fields. Store each accepted input
    // locally until the whole required payload can be sent, without setting a policy the host has not chosen.
    const stageInitialTerms = initial && termsDirty && !saleTerms && (!terms.minimumParticipants || !terms.minimumChargeableParticipants || !terms.maxPartySize || !terms.cancellationPolicy);
    if (!saveDraft && !mediaDirty && !termsDirty && !classificationDirty && !memberSelectionDirty) return product;
    if (!stageInitialTerms && termsDirty && !saleTerms && !saveDraft && !mediaDirty && !classificationDirty && !memberSelectionDirty) {
      setError("料金・取消条件はまだ保存できません。人数と、確定した取消期限・返金割合を入力してください。入力は、このタブを閉じるまで残しています。");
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
        setNotice("入力を、このタブを閉じるまで残しています。人数と取消条件がそろうと、販売条件を保存できます。");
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
      const reasonText = hostErrorText(reason, "保存の結果を確認できません。入力は残しています。読み直してください。");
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
    if (!window.confirm("現在の入力を、最新の内容の上に重ねます。競合した項目は、次の保存でこの入力に更新されます。続けますか？")) return;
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
      setError(hostErrorText(reason, "最新の内容を確認できません。入力は残しています。読み直してください。"));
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
      setError(hostErrorText(reason, "最新の内容を確認できません。入力は残しています。読み直してください。"));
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
      setError(hostErrorText(reason, "結果を確認できません。読み直してください。入力は残しています。"));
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
    } catch (reason) { setError(hostErrorText(reason, "英語原稿を確認できませんでした。")); }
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
    } catch (reason) { setError(hostErrorText(reason, "翻訳できませんでした。日本語原稿は保持しています。")); }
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
    } catch (reason) { setError(hostErrorText(reason, "翻訳できませんでした。英語原稿は保持しています。")); }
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
    } catch (reason) { setError(hostErrorText(reason, "確認できませんでした。原稿は保持しています。")); }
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
      setError(hostErrorText(reason, "作成の結果を確認できません。入力は残しています。一覧を読み直してください。"));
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

  /**
   * 写真を選んだとき（端末・共有のどちらも）：範囲を超える大きい写真は、ブラウザーで長辺 2,400px に縮めてから受け取る。使えない写真は、理由と次にすることを言う（#891）。
   * 向き・色は変えない（`host-photo-prepare.ts`）。
   */
  async function choosePhoto(file: File | null, sharedName: string | null) {
    const mine = photoChoice.current += 1;
    setSharedPhotoName(null); setPhotoRights(null); setPhotoPreparing(null);
    if (!file) { setSelectedPhoto(null); return; }
    setSelectedPhoto(null); setError(""); setPhotoPreparing("resizing");
    const prepared = await preparePhoto(file);
    if (photoChoice.current !== mine) return;
    if (!prepared.ok) { setPhotoPreparing(null); setError(prepared.message); return; }
    setSelectedPhoto(prepared.file); setSharedPhotoName(sharedName); setPhotoPreparing(prepared.resized ? "resized" : null);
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
      setError(hostErrorText(reason, "結果を確認できません。読み直してください。同じ操作として、もう一度確認できます。"));
    } finally { setBusy(false); }
  }

  /** 再ログインが要るとき：行き先が安全なら、理由を言う画面を出して true。移るのは、その画面のボタンを押したときだけ。 */
  function askReauth(href: unknown): boolean {
    const safe = localReauthHref(href);
    if (safe === null) return false;
    if (product) markReauth(reauthSessionStorage(), product.id);
    setReauthHref(safe);
    return true;
  }

  /** 「独立 10%」の欄の主ボタン。プランが変わる押し方は、販売者・料率・返金の負担・受付を言う確認を先に出す（#867）。 */
  function requestIndependentSales() {
    if (!product) return;
    const change = independentSalesAction(product);
    if (product.independentSales && salesPlanNeedsConfirm(change, independentCommandId !== null)) setSalesConfirm({ plan: "independent", change });
    else void chooseIndependentSales();
  }
  function requestNihoSupportSales() {
    if (!product) return;
    const resuming = product.salesPlan?.phase !== undefined && product.salesPlan.phase !== "ACTIVE" && product.salesPlan.pending?.plan === "NIHO_SUPPORT_15" && !!product.salesPlan.transitionCommandId;
    const change = resuming ? "resume" : isNihoSupportPlan(product) ? "reconsent" : product.salesPlan === null ? "choose" : "switch";
    if (product.nihoSupportSales && salesPlanNeedsConfirm(change, nihoSupportCommandId !== null)) setSalesConfirm({ plan: "niho-support", change });
    else void chooseNihoSupportSales();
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
        // 再ログインを求められただけで、何も受け付けていない：同じ操作の結果の確認（再試行）にはしない。
        if (askReauth(href)) { setAgentCommandId(null); return; }
      }
      if (!response.ok) { if (response.status !== 408 && response.status < 500) setAgentCommandId(null); throw new Error(apiErrorMessage(body, response.status)); }
      setAgentCommandId(null); setAgentConsentAccepted(false);
      await refresh(false, dirty);
      setNotice("「サポート 15%（NIHO が代金を受け取る）」を選びました。予約の受付は、公開の手順から始められます。");
    } catch (reason) {
      setError(hostErrorText(reason, "結果を確認できません。読み直してください。"));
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
        // 再ログインを求められただけで、何も受け付けていない：同じ操作の結果の確認（再試行）にはしない。
        if (askReauth(href)) { setNihoSupportCommandId(null); return; }
      }
      if (!response.ok) { if (response.status !== 408 && response.status < 500) setNihoSupportCommandId(null); throw new Error(apiErrorMessage(body, response.status)); }
      setNihoSupportCommandId(null); setNihoSupportConsentAccepted(false);
      await refresh(false, dirty);
      setNotice("「NIHOサポート 15%」を選びました。予約の受付は、公開の手順から始められます。");
    } catch (reason) {
      setError(hostErrorText(reason, "結果を確認できません。読み直してください。"));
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
        // 再ログインを求められただけで、何も受け付けていない：同じ操作の結果の確認（再試行）にはしない。
        if (askReauth(href)) { setIndependentCommandId(null); return; }
      }
      if (!response.ok) { if (response.status !== 408 && response.status < 500) setIndependentCommandId(null); throw new Error(apiErrorMessage(body, response.status)); }
      setIndependentCommandId(null); setIndependentConsentAccepted(false);
      await refresh(false, dirty);
      setNotice("「独立 10%（自分の Stripe で販売）」を選びました。予約の受付は、公開の手順から始められます。");
    } catch (reason) {
      setError(hostErrorText(reason, "結果を確認できません。読み直してください。"));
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
    } catch (reason) { setError(hostErrorText(reason, "写真を追加できたか確認できません。読み直してください。選んだ写真と入力は残しています。")); return false; }
    finally { setBusy(false); }
  }

  if (adminCreate) return <HostPageBody><PageHead title="商品の代理登録" /><form onSubmit={createProduct} className={`${HOST_SURFACE} space-y-5 p-4 md:p-6`}>
    <p className="text-body text-muted">{adminDraft ? "選択した運営登録済み販売者へ、非公開の商品下書きを作成します。販売者へ確認後、通常公開と同じ条件を満たす未公開draftだけを事務局判断で代理公開できます。" : "新しい商品をExperienceに下書き保存します。公開前の入力は公開されません。"}</p>
    {error ? <p role="alert" className="rounded-xl bg-rose-50 p-3 text-rose-900"><HostErrorMessage text={error} /></p> : null}
    <Field label="公開URL用の英数字slug" value={slug} onChange={setSlug} placeholder="kamakura-community-dinner" />
    <Field label="商品名（公開用）" value={title} onChange={setTitle} />
    <Field label="大人1人の基本料金（税込・円）" value={unitAmount} onChange={setUnitAmount} />
    {adminDraft ? <fieldset className="space-y-3 rounded-xl border border-line p-4">
      <legend className="text-label px-1 ">販売方式</legend>
      <label className="flex items-start gap-2 text-label">
        <input type="checkbox" checked={createManagedSales} disabled={!managedSalesAvailable} onChange={(event) => setCreateManagedSales(event.target.checked)} className="mt-1" />
        <span><strong>この体験をNIHO完全代行（20%）で販売する</strong><br />NIHO名義で決済し、ホストの受取口座登録は不要です。</span>
      </label>
      {createManagedSales ? <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-label  sm:col-span-2">
          予約の受付方法
          <select required className="text-body rounded-xl border border-line bg-white px-3 py-2 "
            value={createManagedAcceptanceMode}
            onChange={(event) => setCreateManagedAcceptanceMode(event.target.value === "INSTANT" || event.target.value === "APPROVAL" ? event.target.value : "")}>
            <option value="">選択してください</option>
            <option value="INSTANT">即時決済（有料は支払い完了で予約確定）</option>
            <option value="APPROVAL">承認後に決済（申込時はカード不要・事務局が支払URLを案内）</option>
          </select>
        </label>
        <label className="flex items-center gap-2 text-label  sm:col-span-2">
          <input type="checkbox" checked={createManagedPrivateGroup}
            onChange={(event) => setCreateManagedPrivateGroup(event.target.checked)} />
          開催枠ごとに1組貸切にする
        </label>
        <p className="text-body sm:col-span-2">提供報酬は開催月末締め・翌月末日払いです。銀行休業日は前営業日までに振り込みます。</p>
        <label className="flex items-start gap-2 text-label  sm:col-span-2">
          <input type="checkbox" className="mt-1" checked={createManagedAgreementConfirmed}
            onChange={(event) => setCreateManagedAgreementConfirmed(event.target.checked)} />
          ホストに書面・メッセージで条件を明示し、合意を確認しました。
        </label>
      </div> : null}
      {!managedSalesAvailable ? <p className="text-body text-amber-900">完全代行の決済設定が揃うと選択できます。</p> : null}
    </fieldset> : null}
    <p className="text-body text-muted">無料体験は0円、有料体験は50円以上で入力してください。作成後に開催日程と販売条件を設定します。</p>
    <button disabled={busy || !slug.trim() || !title.trim() || asPublicationPrice(unitAmount) === null || (createManagedSales && !managedDraftReady)} className={consoleButtonClass("primary")}>{busy ? "作成中…" : "下書きを作成"}</button>
  </form></HostPageBody>;

  const createName = createNameLabel(createListing);
  const createMissing = createMissingText(createTitle, createPrice);
  const createDialog = !adminDraft ? <EditorDialog open={createOpen} onClose={closeCreateDialog} title="体験を作成">
    <form onSubmit={(event) => void createHostProduct(event)} className="space-y-1">
      <EditorCheckList legend="掲載言語" info="英語ページは海外からの旅行者向け、日本語ページは日本語で探す人向けです。両方作ることも、片方だけにすることもできます。選んだ言語の原稿が必要です。掲載をやめた言語のページは、次の公開から表示されなくなります。"
        onChange={(key, checked) => { const next = { ...createListing, [key]: checked }; if (!next.en && !next.ja) { setListingNotice("掲載言語は1つ以上必要です"); return; } setListingNotice(""); setCreateListing(next); }}
        options={[{ key: "en", label: "英語", checked: createListing.en }, { key: "ja", label: "日本語", checked: createListing.ja }]} />
      {listingNotice ? <p role="status" className="text-body  text-warn">{listingNotice}</p> : null}
      <EditorField label={createName.label} small={createName.hint} value={createTitle} onChange={setCreateTitle} autoFocus />
      <EditorField label="大人1人の料金（税込・円）" value={createPrice} onChange={setCreatePrice} inputMode="numeric" problem={numberFieldProblem("price", createPrice)} info="無料の体験は0円にします。有料は50円以上にしてください。" />
      {error ? <p role="alert" className="rounded-xl bg-danger-pale p-3 text-danger"><HostErrorMessage text={error} /></p> : null}
      <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2 pt-4">
        {createMissing && !busy ? <p id="host-create-missing" className="text-meta w-full text-right text-muted">{createMissing}</p> : null}
        <button type="button" className={consoleButtonClass("secondary")} onClick={closeCreateDialog}>やめる</button>
        <button type="submit" disabled={busy || !createTitle.trim() || asPublicationPrice(createPrice) === null} aria-describedby={createMissing ? "host-create-missing" : undefined} className={consoleButtonClass("primary")}>{busy ? "作成中…" : "作成"}</button>
      </div>
    </form>
  </EditorDialog> : null;

  if (!productId && !adminDraft) return <>
    <HostExperienceList products={products} loaded={listLoaded} error={createOpen ? "" : error} pageNotice={pageNotice} owner={owner} providerId={providerId} hostName={hostName}
      hrefFor={(id) => page(`${experiencesBase}/${encodeURIComponent(id)}`)} onCreate={() => setCreateOpen(true)} onReload={() => { setError(""); setListAttempt((value) => value + 1); }} />
    {createDialog}
  </>;

  if (!productId) return <HostPageBody>
    <PageHead title="代理登録の商品" />
    {pageNotice ? <p role="alert" className="mb-4 rounded-2xl bg-warn-pale px-4 py-3 text-warn">{pageNotice}</p> : null}
    <section aria-label="体験の一覧" className={`${HOST_SURFACE} p-4 md:p-6`}>
      <div className="mb-4 flex items-center justify-between gap-3"><p className="text-muted">事務局が作成した、一度も公開していない下書き</p><Link className={consoleButtonClass("primary")} href={createHref}>商品を代理登録</Link></div>
      {error ? <p role="alert" className="mb-3 rounded-xl bg-rose-50 p-3 text-rose-900"><HostErrorMessage text={error} /></p> : null}
      {products.length ? <ul className="divide-y divide-line">
        {products.map((item) => <li key={item.id} className="flex items-center justify-between gap-3 py-3"><div className="min-w-0"><Link className="text-action  underline-offset-2 hover:underline" href={page(`${experiencesBase}/${encodeURIComponent(item.id)}`)}>{item.draft.publicTitle || "題名なし"}</Link><p className="text-body text-muted">{item.draft.slug}</p></div><span className="rounded-full bg-sand px-2.5 py-1 text-caption ">{STATUS_COPY[item.status]}</span></li>)}
      </ul> : <p className="py-6 text-center text-muted">{error ? "商品を読み込めませんでした。" : "まだ体験がありません。"}</p>}
    </section>
  </HostPageBody>;

  if (!product) {
    const reread = () => void refresh().catch((reason) => setError(hostErrorText(reason, "体験を読み込めませんでした。読み直してください。")));
    return <HostPageBody width="page">
      <PageHead title="体験の編集" />
      {error
        ? <HostNotice tone="stop" action={<button type="button" className={hostActionClass("link")} onClick={reread}>読み込み直す</button>}><HostErrorMessage text={error} /></HostNotice>
        : <div role="status"><span className="sr-only">体験を読み込んでいます</span><div aria-hidden="true" className="grid gap-10 lg:grid-cols-[24rem_minmax(0,1fr)]"><div className="grid content-start gap-3">{[0, 1, 2].map((row) => <div key={row} className="h-24 rounded-3xl bg-sand motion-safe:animate-pulse" />)}</div><div className="h-80 rounded-3xl bg-sand motion-safe:animate-pulse max-lg:hidden" /></div></div>}
    </HostPageBody>;
  }

  const textField = (key: string, label: string, value: string, rows = 3) => <Field label={label} value={value} multiline rows={rows} onChange={(next) => updateEnglishContent(key, next)} />;
  const listField = (key: string, label: string) => <Field label={label} value={lines(content[key])} multiline rows={3} onChange={(next) => updateEnglishContent(key, next.split("\n").filter((item) => item.trim().length > 0))} />;
  const galleryMedia = mediaDraft.filter((item) => item.placement === "GALLERY");
  const calendarHref = adminDraft ? `${experiencesBase}/${encodeURIComponent(product.id)}/calendar` : page(`/host/calendar?experience=${encodeURIComponent(product.id)}`);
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
    <div className="flex items-center justify-between gap-3"><h3 className="text-heading ">{locale === "ja" ? "当日の流れ（日本語）" : "Schedule of the experience (English)"}</h3><button type="button" disabled={busy} className={consoleButtonClass("secondary", "sm")} onClick={() => addTimeline(locale)}>項目を追加</button></div>
    {items.map((item, index) => <div key={`${locale}-${index}`} className="grid gap-3 rounded-xl bg-sand/40 p-3 md:grid-cols-2">
      <Field label={locale === "ja" ? "時刻・目安（日本語）" : "Time or duration"} value={item.time} onChange={(next) => updateTimeline(locale, index, "time", next)} />
      <Field label={locale === "ja" ? "見出し（日本語）" : "Heading (English)"} value={item.title} onChange={(next) => updateTimeline(locale, index, "title", next)} />
      <Field label={locale === "ja" ? "説明（日本語）" : "Description (English)"} value={item.text} multiline rows={2} onChange={(next) => updateTimeline(locale, index, "text", next)} />
      <label className="block text-label  text-ink">{locale === "ja" ? "添える写真" : "Photo"}<select value={item.photoIndex ?? ""} onChange={(event) => updateTimeline(locale, index, "photoIndex", event.target.value === "" ? null : Number(event.target.value))} className="mt-1 block w-full rounded-xl border border-line bg-white px-3 py-2"><option value="">指定しない</option>{galleryMedia.map((photo) => <option key={photo.id} value={photo.sourcePosition}>{photo.altText || photo.altTextJa || "写真"}</option>)}</select></label>
      <button type="button" disabled={busy} className={`${consoleButtonClass("ghost", "sm")} justify-self-start`} onClick={() => removeTimeline(locale, index)}>この項目を削除</button>
    </div>)}
    {!items.length ? <p className="text-body text-muted">当日の流れを表示する場合は項目を追加してください。</p> : null}
  </section>;
  const faqSection = (locale: "en" | "ja") => {
    const rows = publicationFaqRows(locale === "ja" ? (isRecord(content.ja) ? content.ja.faq : undefined) : content.faq);
    const language = locale === "ja" ? "日本語" : "英語";
    const problem = publicationFaqProblem(rows, language);
    const full = rows.length >= PUBLICATION_FAQ_LIMITS.maxItems;
    const change = (index: number, key: keyof PublicationFaqRow, value: string) => updateFaq(locale, rows.map((row, at) => at === index ? { ...row, [key]: value } : row));
    return <section className="space-y-3 rounded-xl border border-line p-3" aria-labelledby={`publication-faq-${locale}`}>
      <div className="flex flex-wrap items-center justify-between gap-3"><h3 id={`publication-faq-${locale}`} className="text-heading ">よくある質問（{language}・任意）</h3><button type="button" disabled={busy || full} className={consoleButtonClass("secondary", "md", "min-h-11")} onClick={() => updateFaq(locale, [...rows, { question: "", answer: "" }])}>質問を追加</button></div>
      <p className="text-meta text-muted">{locale === "ja" ? "予約前によく聞かれることを質問と答えの組で書きます。書かなければ公開ページに表示しません。" : `英語ページに表示する質問と答えです。${translationAvailable ? "日本語から英語案を作成すると翻訳案が入ります。" : ""}`}最大{PUBLICATION_FAQ_LIMITS.maxItems}件、質問{PUBLICATION_FAQ_LIMITS.questionMaxLength}文字・答え{PUBLICATION_FAQ_LIMITS.answerMaxLength}文字まで。</p>
      {rows.map((row, index) => <div key={`${locale}-faq-${index}`} className="grid gap-2 rounded-xl bg-sand/40 p-3">
        <Field label={`質問${index + 1}（${language}）`} value={row.question} onChange={(next) => change(index, "question", next)} />
        <p className={["text-meta", (`text-right  ${row.question.length > PUBLICATION_FAQ_LIMITS.questionMaxLength ? " text-danger" : "text-muted"}`)].filter(Boolean).join(" ")}>{row.question.length}/{PUBLICATION_FAQ_LIMITS.questionMaxLength}文字</p>
        <Field label={`答え${index + 1}（${language}）`} value={row.answer} multiline rows={3} onChange={(next) => change(index, "answer", next)} />
        <p className={["text-meta", (`text-right  ${row.answer.length > PUBLICATION_FAQ_LIMITS.answerMaxLength ? " text-danger" : "text-muted"}`)].filter(Boolean).join(" ")}>{row.answer.length}/{PUBLICATION_FAQ_LIMITS.answerMaxLength}文字</p>
        <button type="button" disabled={busy} className={`${consoleButtonClass("ghost", "md", "min-h-11")} justify-self-start`} onClick={() => updateFaq(locale, rows.filter((_, at) => at !== index))}>この質問を削除</button>
      </div>)}
      {full ? <p className="text-body text-muted">質問は{PUBLICATION_FAQ_LIMITS.maxItems}件まで追加できます。</p> : null}
      <p aria-live="polite" className="text-body  text-danger">{problem ?? ""}</p>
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
      <textarea aria-label={label} lang={L} placeholder={`${label}を入力`} rows={rows} value={manuscriptOf(L)[key]}
        onChange={(event) => setText(key, event.target.value)}
        className={`block w-full field-sizing-content border-b border-line-strong text-ink placeholder:text-muted hover:border-ink focus-visible:border-moss focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-moss ${size}`} />;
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
    const statusDot = pagePublished ? "bg-moss" : product.status === "DRAFT" ? "bg-muted" : product.status === "RESTART_REQUIRED" ? "bg-warn" : "bg-danger";
    // Booking reasons are normal on a page whose bookings are not open yet: they only say "changes not shown" while bookings are open.
    const dialogBlockers = blockerScope === "page" ? stages.page.blockers : stages.booking.blockers;
    const blockerGoal = blockerScope === "booking" ? (product.status === "STOPPED" || product.status === "RESTART_REQUIRED" ? "予約の受付を再開する" : "予約の受付を始める")
      : product.status === "PUBLISHED" ? "公開中のページに反映する" : product.status === "STOPPED" || product.status === "RESTART_REQUIRED" ? "ページを公開し直す" : "ページを公開する";
    const missingAltMark = savedBlockers.includes("PHOTOS_REQUIRED");
    const setTermsField = <K extends keyof PublicationTermsForm>(key: K, value: PublicationTermsForm[K]) => setTerms((current) => ({ ...current, [key]: value }));
    const perOffer = perOfferOpen ?? terms.offerPrices.some((price) => price.adultPriceYen !== "");

    const source = manuscriptOf(O);
    const translateReady = [source.title, source.lead, source.description].every((value) => value.trim());
    const languageSwitch = (
      <HostSegmented stretch label="原稿の言語" current={L} onSelect={(key) => { setEditorLocale(key as "en" | "ja"); setTimelineIndex(null); }}
        items={(["en", "ja"] as const).map((locale) => ({
          key: locale,
          label: `${NAME[locale]}${!listing[locale] ? "（掲載しない）" : languageStale && staleTab === locale ? "（要確認）" : ""}`,
        }))} />
    );
    const staleNotice = languageStale && L === staleTab ? <HostNotice tone="warn">
      <span className="block">{NAME[O]}を直しました。{NAME[L]}も確認してください<HostInfoTip label="言語のずれ">{`もう一方の言語を変えても、こちらは自動では書き換わりません。${translationAvailable ? "翻訳し直すか" : "こちらも書き直すか"}、このままでよければ知らせを消せます。公開は止まりません。`}</HostInfoTip></span>
      <span className="mt-1 flex flex-wrap items-center gap-x-5">
        {translationAvailable ? <button type="button" disabled={busy || translationBusy || !translateReady} className={`${hostActionClass("link")} disabled:opacity-55`} onClick={() => requestTranslation(L)}>{NAME[O]}から翻訳し直す</button> : null}
        <button type="button" disabled={busy || syncCurrent === null} className={`${hostActionClass("link")} disabled:opacity-55`} onClick={() => { if (syncCurrent !== null) void saveAll(undefined, { syncLanguage: { source: sync.source, fingerprint: syncCurrent } }); }}>このままでよい</button>
      </span>
    </HostNotice> : null;


    const photoEditor = <>
      {!activePhoto ? <div className="grid w-full grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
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
          onClick={() => setActivePhotoId(photo.id)} className={`relative block aspect-[4/3] w-full overflow-hidden rounded-[20px] bg-sand ${index === 0 ? "col-span-2 row-span-2 aspect-auto min-h-48" : ""} ${photo.id === activePhotoId ? "ring-2 ring-ink" : ""}`}>
          <Image src={photo.previewUrl} alt="" fill sizes="(max-width: 1023px) 50vw, 400px" unoptimized className="object-cover" />
          {missingAltMark && !(L === "ja" ? photo.altTextJa : photo.altText).trim() ? <span className="text-meta absolute right-3 bottom-3 rounded-full bg-warn-pale px-3 py-0.5 text-warn">説明なし</span> : null}
          {index === 0 ? <span className="text-nav absolute top-3 left-3 rounded-full bg-canvas px-4 py-1.5">表紙</span> : <span className="text-meta absolute top-3 right-3 grid min-w-7 place-items-center rounded-full bg-canvas px-2 py-0.5 tabular-nums text-ink">{index + 1}</span>}
        </button>)}
      </div> : null}
      {!mediaDraft.length ? <p className="text-body text-muted">表紙の写真がありません。公開するには、掲載許諾を確認した写真を追加してください。</p> : null}
      {activePhoto ? <div className="w-full space-y-4">
        <button type="button" className={hostActionClass("link")} onClick={() => setActivePhotoId(null)}>‹ 写真の一覧</button>
        <div className="relative aspect-[4/3] w-full overflow-hidden rounded-[20px] bg-sand"><Image src={activePhoto.previewUrl} alt="" fill sizes="(max-width: 1023px) 100vw, 800px" unoptimized className="object-contain" /></div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-label">写真 {activeIndex + 1}{activeIndex === 0 ? " · 表紙" : ""}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" aria-label={`写真 ${activeIndex + 1} を表紙にする`} disabled={busy || mediaDraft[0]?.id === activePhoto.id} className={`${hostActionClass("outline", { small: true })} disabled:opacity-55`} onClick={() => reorderPhotos(activePhoto.id, 0)}>表紙にする</button>
            <button type="button" aria-label={`写真 ${activeIndex + 1} を前へ`} disabled={busy || mediaDraft[0]?.id === activePhoto.id} className={`${hostActionClass("outline", { small: true })} disabled:opacity-55`} onClick={() => movePhoto(activePhoto.id, -1)}>前へ</button>
            <button type="button" aria-label={`写真 ${activeIndex + 1} を後ろへ`} disabled={busy || mediaDraft.at(-1)?.id === activePhoto.id} className={`${hostActionClass("outline", { small: true })} disabled:opacity-55`} onClick={() => movePhoto(activePhoto.id, 1)}>後ろへ</button>
            <button type="button" aria-label={`写真 ${activeIndex + 1} を下書きから外す`} disabled={busy} className={`${hostActionClass("outline", { small: true })} text-danger disabled:opacity-55`} onClick={() => { removePhoto(activePhoto.id); setActivePhotoId(null); }}>外す</button>
          </div>
        </div>
        <EditorField label="写真の説明" info="何が写っているかを一言で書きます。読み上げと検索に使われます。" value={L === "ja" ? activePhoto.altTextJa : activePhoto.altText}
          onChange={(next) => updatePhoto(activePhoto.id, L === "ja" ? { altTextJa: next } : { altText: next })} />
        <EditorField label="クレジット" small="任意" placeholder="撮影者名など" value={activePhoto.publicCredit ?? ""} onChange={(next) => updatePhoto(activePhoto.id, { publicCredit: next.trim() ? next : null })} />
      </div> : null}
    </>;


    const faqSection = <div role="group" aria-labelledby="publication-faq-title">
      <EditorSubheading id="publication-faq-title" label="よくある質問" small="任意" info="予約前によく聞かれることを、質問と答えの組で書きます。書かなければ公開ページに出ません。" />
      <p className="mb-2 text-meta text-muted">最大{PUBLICATION_FAQ_LIMITS.maxItems}件、質問{PUBLICATION_FAQ_LIMITS.questionMaxLength}文字・答え{PUBLICATION_FAQ_LIMITS.answerMaxLength}文字まで。</p>
      <div>
        {faqRows.length ? <div className="overflow-hidden rounded-xl border border-line-strong">
        {faqRows.map((row, index) => <div key={index} className="group grid grid-cols-[1fr_40px] gap-2 border-t border-line p-2.5 first:border-t-0 focus-within:bg-sand/35">
            <div className="grid gap-1.5">
              <input aria-label={`質問 ${index + 1}`} placeholder="質問" value={row.question} onChange={(event) => changeFaq(index, "question", event.target.value)} className={EDITOR_INPUT} />
              <p className={["text-meta", (`text-right  ${row.question.length > PUBLICATION_FAQ_LIMITS.questionMaxLength ? " text-danger" : "text-muted"}`)].filter(Boolean).join(" ")}>{row.question.length}/{PUBLICATION_FAQ_LIMITS.questionMaxLength}文字</p>
              <textarea aria-label={`答え ${index + 1}`} placeholder="答え" rows={2} value={row.answer} onChange={(event) => changeFaq(index, "answer", event.target.value)} className={`${EDITOR_INPUT} resize-y`} />
              <p className={["text-meta", (`text-right  ${row.answer.length > PUBLICATION_FAQ_LIMITS.answerMaxLength ? " text-danger" : "text-muted"}`)].filter(Boolean).join(" ")}>{row.answer.length}/{PUBLICATION_FAQ_LIMITS.answerMaxLength}文字</p>
            </div>
            <button type="button" aria-label={`質問 ${index + 1} を削除`} onClick={() => updateFaq(L, faqRows.filter((_, at) => at !== index))} className="h-10 w-10 rounded-[9px] text-action text-muted hover:bg-line hover:text-ink md:opacity-0 md:transition-opacity md:group-hover:opacity-100 md:group-focus-within:opacity-100">×</button>
        </div>)}
        </div> : null}
        <button type="button" disabled={faqFull} onClick={() => updateFaq(L, [...faqRows, { question: "", answer: "" }])} className="mt-1.5 px-0.5 py-1.5 text-action-sm  text-moss disabled:opacity-45">＋ 質問を足す</button>
      </div>
      {faqFull ? <p className="text-body text-muted">質問は{PUBLICATION_FAQ_LIMITS.maxItems}件まで追加できます。</p> : null}
      <p aria-live="polite" className="text-body  text-danger">{faqProblem ?? ""}</p>
    </div>;


    const memberEditor = <>
      <p className="text-body text-muted">販売者表示: <span className="text-label  text-ink">{product.sellerDisplayName || "未設定"}</span></p>
      {membersProviderId ? <div className="mt-4"><ProductMemberSelection model={memberSelection} providerId={membersProviderId} disabled={busy || !!conflictProduct} /></div> : null}
      <p className="mt-3 text-body text-muted">ホストのプロフィールは設定で編集できます。</p>
      <Link href={page("/host/profile")} className={`${consoleButtonClass("secondary", "sm")} mt-2 inline-flex`}>ホストのプロフィールを編集</Link>
    </>;


    const meetingEditor = <>
            <EditorChoice name="meeting-disclosure" legend="集合場所を見せる時期" info="「予約が確定してから案内する」では、公開ページに「集合の概要」だけが出ます。「予約前から公開する」では、公開ページに集合場所が出ます。英語と日本語で共通です。"
              value={disclosure} onChange={(next) => setContent((current) => ({ ...current, meetingPointDisclosure: next, publicMapPoint: next === "PUBLIC" ? current.publicMapPoint ?? null : null, publicMapArea: next === "AFTER_BOOKING" ? current.publicMapArea ?? null : null }))}
              options={[{ value: "AFTER_BOOKING", label: "予約が確定してから案内する" }, { value: "PUBLIC", label: "予約前から公開する" }]} />
            {L === "en" ? <EditorField label="集合の概要" rows={2} info="予約前の公開ページに出る、大まかな場所の案内です。英語のページにだけ出ます。" value={typeof content.meetingOverview === "string" ? content.meetingOverview : ""} onChange={(next) => updateContent("meetingOverview", next || null)} /> : null}
            <div className="mt-4 space-y-3">
              <p className="text-body text-muted">{disclosure === "PUBLIC" ? "公開してよい地点を地図上で選びます。" : "予約後に案内する地点ではなく、公開してよい範囲の中心を選びます。公開されるのは中心と半径だけです。"}</p>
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

    const priceProblem = numberFieldProblem("price", unitAmount);
    const windowProblem = numberFieldProblem("count", terms.cancellationWindowValue);
    const priceEditor = <>
      <div className="flex w-full flex-col items-center gap-2">
        <label htmlFor="host-editor-adult-price" className="text-title">大人1人<small className="text-meta ml-2 text-muted">税込</small></label>
        <div className="flex items-baseline justify-center gap-1 text-display tabular-nums">
          <span aria-hidden="true">¥</span>
          <AmountInput id="host-editor-adult-price" value={unitAmount} onChange={setUnitAmount} problemId={priceProblem ? "host-editor-adult-price-problem" : undefined} className="text-display field-sizing-content min-w-[3ch] max-w-full rounded-none border-0 border-b border-line-strong bg-transparent p-0 text-center tabular-nums text-ink outline-none hover:border-ink focus-visible:border-moss focus-visible:ring-2 focus-visible:ring-moss/40" />
        </div>
        {priceProblem ? <FieldProblem id="host-editor-adult-price-problem">{priceProblem}</FieldProblem> : <p className="text-meta text-muted">無料の体験は0円にします。有料は50円以上にしてください。</p>}
      </div>
      <div className="w-full text-left">
        <EditorSwitch label="子ども料金を設定する" checked={terms.childPricingEnabled} onChange={(on) => setTermsField("childPricingEnabled", on)} />
        {terms.childPricingEnabled ? <div className="mt-4 pl-6">
          <EditorUnitField label="子ども1人" small="税込" prefix="¥" grouped value={terms.childPriceYen} problem={numberFieldProblem("price", terms.childPriceYen)} onChange={(next) => setTermsField("childPriceYen", next)} />
          <EditorUnitField label="対象の年齢" suffix="歳" value={terms.childMinAge} problem={numberFieldProblem("count", terms.childMinAge)} onChange={(next) => setTermsField("childMinAge", next)} to={{ label: "対象の年齢（上限）", value: terms.childMaxAge, problem: numberFieldProblem("count", terms.childMaxAge), onChange: (next) => setTermsField("childMaxAge", next) }} />
          <label className="mt-3.5 flex items-center gap-2 text-label "><input type="checkbox" checked={terms.childAdultRequired} onChange={(event) => setTermsField("childAdultRequired", event.target.checked)} className="accent-moss" />大人の同伴を必須にする</label>
        </div> : null}
        <EditorSwitch label="開催枠ごとに料金を変える" checked={perOffer} info="枠ごとに大人1人の料金を変えられます。空欄の枠には、保存するときに上の大人1人の料金が入ります。"
          onChange={(on) => { setPerOfferOpen(on); if (!on) setTerms((current) => ({ ...current, offerPrices: current.offerPrices.map((price) => ({ ...price, adultPriceYen: "" })) })); }} />
        {perOffer ? <div className="mt-4 pl-6">
          {product.offers.length ? product.offers.map((offer) => {
            const price = terms.offerPrices.find((item) => item.offerId === offer.id)?.adultPriceYen ?? "";
            return <EditorUnitField key={offer.id} label={offerLabel(offer)} prefix="¥" grouped placeholder={unitAmount} value={price} problem={numberFieldProblem("price", price)}
              onChange={(next) => setTerms((current) => ({ ...current, offerPrices: current.offerPrices.map((item) => item.offerId === offer.id ? { ...item, adultPriceYen: next } : item) }))} />;
          }) : <p className="text-body  text-warn">先にカレンダーで開催日を追加すると、枠別料金を入力できます。</p>}
        </div> : null}

      </div>
    </>;

    const cancelEditor = <>
        <EditorChoice name="cancel-policy" legend="取消条件を選ぶ" legendHidden value={terms.cancellationPolicy} onChange={(next) => setTermsField("cancellationPolicy", next)}
          options={[{ value: "FREE_UNTIL_24H", label: "開始24時間前まで無料" }, { value: "FREE_UNTIL_48H", label: "開始48時間前まで無料" }, { value: "NONE", label: "返金なし" }, { value: "CUSTOM", label: "期限と返金割合を決める" }]} />
        {terms.cancellationPolicy === "CUSTOM" ? <div className="mt-4 pl-6">
          <div className="mt-3.5">
            <p className="mb-1 text-body  text-muted">無料で取り消せる期限</p>
            <div className="flex items-center gap-2 text-body text-muted">
              <span>開始の</span>
              <input aria-label="無料で取り消せる期限の数" inputMode="numeric" value={terms.cancellationWindowValue} aria-invalid={windowProblem ? true : undefined} aria-describedby={windowProblem ? "host-editor-cancel-window-problem" : undefined}
                onChange={(event) => setTermsField("cancellationWindowValue", event.target.value)} onBlur={() => { const next = normalizeNumberText(terms.cancellationWindowValue); if (next !== terms.cancellationWindowValue) setTermsField("cancellationWindowValue", next); }} className={`${EDITOR_INPUT} w-[72px] text-right`} />
              <select aria-label="無料で取り消せる期限の単位" value={terms.cancellationWindowUnit} onChange={(event) => setTermsField("cancellationWindowUnit", event.target.value as PublicationTermsForm["cancellationWindowUnit"])} className={`${EDITOR_INPUT} w-auto`}><option value="DAYS">日前</option><option value="HOURS">時間前</option><option value="MINUTES">分前</option></select>
              <span>まで</span>
            </div>
            {windowProblem ? <FieldProblem id="host-editor-cancel-window-problem">{windowProblem}</FieldProblem> : null}
          </div>
          <EditorUnitField label="期限内の返金割合" suffix="%" inputMode="decimal" placeholder="100" value={terms.cancellationRefundPercent} problem={numberFieldProblem("percent", terms.cancellationRefundPercent)} onChange={(next) => setTermsField("cancellationRefundPercent", next)} />
          {(() => {
            // 旅行者にどう見えるか（公開ページ・予約フォームと同じ言葉。#891）。
            const ja = travelerCancellationText(terms, "ja");
            const en = travelerCancellationText(terms, "en");
            return <div className="mt-4 space-y-1 rounded-2xl bg-sand p-4 text-body" data-cancellation-example>
              <p className="text-meta text-muted">旅行者には、こう見えます</p>
              {ja && en ? <><p>日本語のページ：{ja}</p><p lang="en">英語のページ：{en}</p></> : <p className="text-muted">期限と返金割合を入れると、旅行者に見える文がここに出ます。</p>}
            </div>;
          })()}
        </div> : null}
        {owner ? <HostGuestChangeSetting endpoint={api(`${apiBase}/${encodeURIComponent(product.id)}/guest-change-settings`)} /> : null}
    </>;

    const listingEditor = <>
        <EditorCheckList legend="掲載する言語" legendHidden disabled={busy || !!conflictProduct} onChange={(key, checked) => changeListing({ ...listing, [key]: checked })}
          options={[
            { key: "en", label: "英語", checked: listing.en, detail: `/experiences/${slug}` },
            { key: "ja", label: "日本語", checked: listing.ja, detail: `/ja/experiences/${slug}` },
          ]} />
        {listingNotice ? <p role="status" className="mt-2 text-body  text-warn">{listingNotice}</p> : null}
    </>;

    const addressEditor = <>
        {slugEditing ? <div className="flex items-center overflow-hidden rounded-[10px] border border-line-strong bg-canvas focus-within:border-moss focus-within:ring-2 focus-within:ring-moss/20">
          <span className="py-2 pl-3 text-meta whitespace-nowrap text-muted">{listing.en ? "" : "/ja"}/experiences/</span>
          <input aria-label="ページのアドレス" value={slug} spellCheck={false} onChange={(event) => setSlug(event.target.value)} className="min-w-20 flex-1 border-0 bg-transparent py-2 pr-3 pl-0.5 text-body  outline-none " />
        </div> : <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-muted [overflow-wrap:anywhere]">{listing.en ? "" : "/ja"}/experiences/<b className="text-ink">{slug}</b></span>
          <span className="grow" />
          <button type="button" className={consoleButtonClass("secondary", "sm")} onClick={() => setSlugEditing(true)}>変更</button>
        </div>}
    </>;

    const saleEditor = <>
      <HostAgentSalesSection product={product} busy={busy} dirty={dirty} accepted={agentConsentAccepted} onAccept={setAgentConsentAccepted} retrying={agentCommandId !== null} onChoose={() => void chooseAgentSales()} sellerHref={api("/host/seller")} />
      {salesPlanChooserShown(product)
        // まだ売り方を選んでいない体験：2枚を並べて、違いを比べて選ぶ（#891）。
        ? <HostSalesPlanChooser product={product} busy={busy} dirty={dirty}
          nihoAccepted={nihoSupportConsentAccepted} onNihoAccept={setNihoSupportConsentAccepted}
          independentAccepted={independentConsentAccepted} onIndependentAccept={setIndependentConsentAccepted}
          acceptanceMode={nihoSupportAcceptanceMode} onAcceptanceMode={setNihoSupportAcceptanceMode}
          nihoRetrying={nihoSupportCommandId !== null} independentRetrying={independentCommandId !== null}
          onChoose={(plan) => { if (plan === "niho-support") requestNihoSupportSales(); else requestIndependentSales(); }}
          onStopBooking={() => void changeState("stop-booking")} setupHref={hostPayoutSettingsPath(providerId)} />
        : <>
          <HostIndependentSalesSection product={product} busy={busy} dirty={dirty} accepted={independentConsentAccepted} onAccept={setIndependentConsentAccepted} retrying={independentCommandId !== null} onChoose={requestIndependentSales} onStopBooking={() => void changeState("stop-booking")} />
          <HostNihoSupportSalesSection product={product} busy={busy} dirty={dirty} accepted={nihoSupportConsentAccepted} onAccept={setNihoSupportConsentAccepted}
            acceptanceMode={nihoSupportAcceptanceMode} onAcceptanceMode={setNihoSupportAcceptanceMode}
            retrying={nihoSupportCommandId !== null} onChoose={requestNihoSupportSales} onStopBooking={() => void changeState("stop-booking")} />
        </>}
    </>;

    const switchRow = (id: string, label: string, hint: string | null, checked: boolean, disabled: boolean, onChange: (on: boolean) => void) => (
      <div className="flex min-h-14 items-center justify-between gap-4 border-b border-line py-2 last:border-b-0">
        <label htmlFor={id} className="text-label min-w-0 flex-1">{label}{hint ? <small id={`${id}-hint`} className="text-meta block text-muted">{hint}</small> : null}</label>
        <HostSwitch id={id} aria-label={label} aria-describedby={hint ? `${id}-hint` : undefined} checked={checked} disabled={disabled} onChange={onChange} />
      </div>
    );
    const status = <div ref={menuRef} className="relative z-20 shrink-0">
          <button type="button" aria-label={`公開状態: ${stages.statusLabel}`} aria-haspopup="dialog" aria-expanded={menuOpen} onClick={() => setMenuOpen((current) => !current)} className="text-nav inline-flex min-h-11 items-center gap-2 rounded-full border border-line-strong bg-canvas px-4 whitespace-nowrap hover:bg-sand">
            <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${statusDot}`} />{pagePublished ? `公開中・${bookingIsOpen ? "予約受付中" : "予約の受付は準備中"}` : stages.statusLabel}<HostIcon name="chevronDown" className="size-4 shrink-0" /></button>
          {menuOpen ? <div role="dialog" aria-label="公開と予約" className="absolute top-14 left-0 z-20 w-[360px] max-w-[calc(100vw-2rem)] rounded-3xl border border-line bg-canvas p-5 shadow-[0_10px_30px_rgb(28_28_26/0.12)] lg:right-0 lg:left-auto">
            {product.status === "SUSPENDED" ? <p className="text-body text-warn">運営停止中です。再開は運営の停止解除後に行えます。</p> : <div>
              {switchRow("host-editor-switch-page", "ページを公開", unsavedInput ? "入力を保存すると操作できます" : null, pagePublished, busy || !!conflictProduct || unsavedInput,
                (on) => { setMenuOpen(false); if (on) void requestPublish("publish-page"); else void changeState("stop"); })}
              {switchRow("host-editor-switch-booking", "予約を受け付ける", !pagePublished ? "ページを公開すると選べます" : unsavedInput ? "入力を保存すると操作できます" : null, bookingIsOpen, busy || !!conflictProduct || !pagePublished || unsavedInput,
                (on) => { setMenuOpen(false); if (on) void requestPublish("open-booking"); else void changeState("stop-booking"); })}
            </div>}
            {(publicSiteOrigin && providerBookingLinkAvailable(product)) || (embedEnabled && providerBookingLinkAvailable(product) && !japaneseOnly) ? <div className="mt-2 border-t border-line pt-2">
              {publicSiteOrigin && providerBookingLinkAvailable(product) ? <HostBookingLinkCopy slug={product.draft.slug} origin={publicSiteOrigin} japaneseOnly={japaneseOnly} /> : null}
              {embedEnabled && providerBookingLinkAvailable(product) && !japaneseOnly ? <Link href={page(`${experiencesBase}/${encodeURIComponent(product.id)}/embed`)} onClick={() => setMenuOpen(false)} className={HOST_MENU_ROW}>自分のサイトに貼る</Link> : null}
            </div> : null}
          </div> : null}
        </div>;

    const feedback = (error && !photoDialog) || conflictProduct ? <div className="grid w-full gap-3 text-left">
      {error && !photoDialog ? <HostNotice tone="stop"><HostErrorMessage text={error} /></HostNotice> : null}
      {conflictProduct ? <HostNotice tone="stop">
        <span className="block">最新の内容：{conflictProduct.draft.publicTitle}（{STATUS_COPY[conflictProduct.status]}）。別の更新が先に保存されました。</span>
        <span className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" disabled={busy} className={`${hostActionClass("outline", { small: true })} disabled:opacity-55`} onClick={() => void replaceDraftWithLatest()}>入力を破棄して最新を読み込む</button>
          <button type="button" disabled={busy} className={`${hostActionClass("outline", { small: true })} disabled:opacity-55`} onClick={() => void reapplyDraftOnLatest()}>自分の入力を残して続ける</button>
        </span>
      </HostNotice> : null}
    </div> : null;

    const saved = editorSaved!;
    const cards = editorCards;
    const blockerDestination = (code: string) => blockerDestinationFor(code, blockerContext);
    const blockerItem = (code: string) => blockerItemFor(code, blockerContext);
    const embedTitle = L === "ja" ? japaneseManuscript(saved.content).title : publicationEnglishTitle(saved.content, saved.title);
    const timelineRow = timelineIndex === null ? null : timeline[timelineIndex];
    const timelineEditor = timelineRow && timelineIndex !== null ? <div className="space-y-3">
      <button type="button" className={consoleButtonClass("ghost", "sm")} onClick={() => setTimelineIndex(null)}>‹ 流れの一覧</button>
      <Field label="時刻・目安" value={timelineRow.time} onChange={(next) => updateTimeline(L, timelineIndex, "time", next)} />
      <Field label="見出し" value={timelineRow.title} onChange={(next) => updateTimeline(L, timelineIndex, "title", next)} />
      <Field label="説明" multiline rows={4} value={timelineRow.text} onChange={(next) => updateTimeline(L, timelineIndex, "text", next)} />
      <label className="grid gap-1 text-label ">添える写真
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
      title: <>{manuscriptField("体験名", "title", 2, `text-display resize-none bg-transparent text-center ${L === "en" ? "font-display" : ""}`)}<p className="text-meta tabular-nums text-muted">{manuscriptOf(L).title.length}文字</p></>,
      lead: manuscriptField("ひとこと紹介", "lead", 3, "text-title resize-none bg-transparent text-center"),
      description: manuscriptField("詳しい説明", "description", 9, "text-body min-h-56 resize-y rounded-[20px] border border-line-strong px-5 py-4"),
      highlights: rowsEditor("見どころ", "highlights"),
      timeline: timelineEditor,
      included: <>{rowsEditor("含まれるもの", "included")}{rowsEditor("含まれないもの", "notIncluded")}</>,
      meeting: meetingEditor,
      guide: <HostBookingGuideFields model={bookingGuide} productId={product.id} providerId={providerId} owner={owner} media={product.media} bookingOpen={bookingIsOpen} />,
      language: manuscriptField("当日の言語", "language", 2, "text-title resize-none bg-transparent text-center"),
      notes: <>{rowsEditor("参加前の注意", "knowBeforeYouGo")}{rowsEditor("参加に向かない条件", "notSuitableFor")}</>,
      faq: faqSection,
      members: memberEditor,
      price: priceEditor,
      party: <>
        <ParticipantField label="1組の人数（下限）" value={terms.minimumParticipants} problem={numberFieldProblem("count", terms.minimumParticipants)} onChange={(next) => setTermsField("minimumParticipants", next)} max={Number(normalizeNumberText(terms.maxPartySize)) || 500} />
        <ParticipantField label="1組の人数（上限）" value={terms.maxPartySize} problem={numberFieldProblem("count", terms.maxPartySize)} onChange={(next) => setTermsField("maxPartySize", next)} min={Math.max(1, Number(normalizeNumberText(terms.minimumParticipants)), Number(normalizeNumberText(terms.minimumChargeableParticipants)))} max={500} />
        <ParticipantField label="最少課金人数" value={terms.minimumChargeableParticipants} problem={numberFieldProblem("count", terms.minimumChargeableParticipants)} onChange={(next) => setTermsField("minimumChargeableParticipants", next)} max={Number(normalizeNumberText(terms.maxPartySize)) || 500} />
        <p className="text-meta text-muted">少ない人数の予約でも、この人数分の料金をいただく場合に入れます。</p>
        <ParticipantField label="最少催行人数（任意）" value={terms.minimumAttendance} problem={numberFieldProblem("count", terms.minimumAttendance)} onChange={(next) => setTermsField("minimumAttendance", next)} max={2_147_483_647} />
        <p className="text-meta text-muted">管理用の記録です。旅行者には表示せず、自動の中止・返金は行いません。</p>
      </>,
      cancellation: cancelEditor,
      questions: <><p className="text-body">保存済みの質問 {product.saleTerms?.bookingQuestions.length ?? 0}件</p><p className="text-body text-muted">今の質問はそのまま使われます。</p></>,
      sales: saleEditor,
      listing: listingEditor,
      address: addressEditor,
      classification: classification.value ? <>
        <ProductClassificationFields value={classification.value} onChange={classification.setValue} disabled={busy || !!conflictProduct} />
        {classification.state?.tone === "alert" ? <p role="alert" className="text-body text-danger">{classification.state.text}</p> : null}
      </> : null,
      embed: <>
        <p className="text-body text-muted">{embedIntro(embedTitle || product.draft.publicTitle)}</p>
        {embedReason ? <p className="text-body text-muted">{embedReason}</p> : null}
        {embedReason ? <button type="button" disabled className={consoleButtonClass("secondary")}>埋め込みコードを見る ›</button>
          : <Link className={consoleButtonClass("secondary")} href={page(`${experiencesBase}/${encodeURIComponent(product.id)}/embed`)}>埋め込みコードを見る ›</Link>}
      </>,
    };
    const editorInfo: Partial<Record<EditorItem, string>> = {
      photos: "1枚目が表紙です。追加した写真はすぐ保存されます。並べ替え・説明・削除は「保存」で反映されます。", timeline: "時刻、見出し、説明と、添える写真を選べます。",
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
    const nextLabel = pagePending
      ? (pagePublished ? "公開ページに反映" : product.status === "STOPPED" || product.status === "RESTART_REQUIRED" ? "公開を再開する" : "公開する")
      : nextStage.label;
    const activeBlockers = nextStage.blockers;
    const blockerList = (codes: readonly string[]) => <ul className="space-y-1 text-body">
      {codes.map((code) => {
        const item = blockerItem(code);
        const target = blockerDestination(code);
        // 販売プランの項目がある環境では、売り方を選ぶ。無い環境（前の契約だけ）では、SELLER_REQUIRED は今までどおり受取口座の登録（#891）。
        const planChoice = (code === "SELLER_REQUIRED" || code === "SALES_PLAN_REQUIRED") && cards.some((entry) => entry.entry === "sales");
        const text = planChoice ? "売り方を選ぶ"
          : code === "SELLER_REQUIRED" ? "予約を受けるには、受取口座の登録が必要です。"
          : item && (code === "MANUSCRIPT_REQUIRED" || code === "PHOTOS_REQUIRED" || code === "PRICE_REQUIRED" || code === "CANCELLATION_TERMS_REQUIRED")
          ? EDITOR_ITEMS[item].label
          : BLOCKER_COPY[code] ?? (code.startsWith("READINESS_") ? BLOCKER_COPY.READINESS_MISSING : "公開条件を確認してください。");
        const cls = "text-label flex min-h-11 w-full items-center justify-between gap-2 rounded-md text-left text-moss hover:underline";
        if (item && cards.some((entry) => entry.entry === item)) return <li key={code}><button type="button" className={cls} onClick={() => { setBlockerDialog(false); openItem(item); }}>{text}<HostIcon name="chevronRight" className="size-4 shrink-0" /></button></li>;
        if (target?.kind === "calendar") return <li key={code}><Link href={calendarHref} className={cls}>開催枠を設定<HostIcon name="chevronRight" className="size-4 shrink-0" /></Link></li>;
        if (target?.kind === "href") return <li key={code}><Link href={page(target.href)} className={cls}>{text}<HostIcon name="chevronRight" className="size-4 shrink-0" /></Link></li>;
        if (paymentConsentHref && (target?.kind === "payment-consent" || ["CONNECT_NOT_READY", "SELLER_MISMATCH"].includes(code) || (code === "SELLER_REQUIRED" && !planChoice) || code.startsWith("READINESS_"))) {
          return <li key={code}><a href={paymentConsentHref} referrerPolicy="no-referrer" className={cls}>{target?.kind === "payment-consent" ? paymentConsentLabel : text}<HostIcon name="chevronRight" className="size-4 shrink-0" /></a></li>;
        }
        return <li key={code} className="py-1">{text}</li>;
      })}
    </ul>;
    const nextStageAvailable = product.status !== "SUSPENDED" && nextStage.visible;
    const panelNotice = notice ? <div className="w-full text-left"><HostNotice tone="quiet" action={nextItemNotice ? <button type="button" className={hostActionClass("link")} onClick={() => openItem(nextItemNotice)}>次：{EDITOR_ITEMS[nextItemNotice].label}</button> : undefined}>{notice}</HostNotice></div> : null;
    const activeItem = navigation.shown;
    async function saveItem() {
      if (!activeItem || !product || busy || translationBusy) return;
      if (activeItem === "guide") {
        const words = await bookingGuide.save();
        if (words) { setNotice(words); navigation.finish(); }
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
    const shownItem = activeItem && cards.some((entry) => entry.entry === activeItem) ? activeItem : null;
    const canEditItem = shownItem && !["questions", "sales", "embed"].includes(shownItem)
      && (shownItem !== "guide" || owner) && (shownItem !== "members" || !!membersProviderId);
    const uploadReady = !!selectedPhoto && rightsConfirmed && !busy && !conflictProduct && (!listing.ja || photoAltJa.trim().length > 0) && (!listing.en || photoAlt.trim().length > 0);
    const photoDialogOpen = photoDialog !== null;
    const translationWillReplace = translateConfirm === "en" ? englishWritten : japaneseWritten;

    // 保存すると何が起きるか（1行）。公開中のページを作り直せない理由が残っていれば、保存しても下書きに残る。
    const splitNow = splitBlockers(product);
    const effect = shownItem ? saveEffectLine({
      item: shownItem, status: product.status, bookingOpen: bookingIsOpen, saleTermsSaved: !!product.saleTerms,
      blocked: (bookingIsOpen ? [...splitNow.page, ...splitNow.booking] : splitNow.page).length > 0,
      photosAddedUnpublished: mediaNeedsPublication && !mediaEdited,
      guideFirstSave: bookingGuide.saved !== null && bookingGuide.saved.version === null,
    }) : "";
    // 右の項目の中の、もう一方の言語の値（見比べる）。言語の切替は左の一覧の上に1つだけ。
    const bullets = (values: readonly string[]) => values.map((value) => `・${value}`).join("\n");
    const otherManuscript = manuscriptOf(O);
    const otherTimeline = O === "ja" ? japanese.timeline : timelineItems(content.timeline);
    const otherFaq = publicationFaqRows(O === "ja" ? japanese.faq : content.faq);
    const referenceText: Partial<Record<EditorItem, string>> = {
      title: otherManuscript.title, lead: otherManuscript.lead, description: otherManuscript.description, language: otherManuscript.language,
      highlights: bullets(otherManuscript.highlights),
      timeline: otherTimeline.map((row) => [row.time, row.title].filter(Boolean).join(" ")).join("\n"),
      included: [bullets(otherManuscript.included), otherManuscript.notIncluded.length ? `含まれないもの\n${bullets(otherManuscript.notIncluded)}` : ""].filter(Boolean).join("\n"),
      notes: [bullets(otherManuscript.knowBeforeYouGo), otherManuscript.notSuitableFor.length ? `向かない条件\n${bullets(otherManuscript.notSuitableFor)}` : ""].filter(Boolean).join("\n"),
      faq: otherFaq.map((row) => `Q. ${row.question}\nA. ${row.answer}`).join("\n\n"),
    };
    const reference = shownItem && isManuscriptItem(shownItem)
      ? <HostEditorReference language={NAME[O]} translate={translationAvailable ? { onClick: () => requestTranslation(L, shownItem), disabled: busy || translationBusy || !translateReady, busy: translationBusy } : undefined}>
        {referenceText[shownItem]?.trim() ? referenceText[shownItem] : <span className="text-muted">（未入力）</span>}
      </HostEditorReference> : null;
    const VARIANT: Partial<Record<EditorItem, ItemEditorVariant>> = { title: "focus", lead: "focus", language: "focus", price: "price", photos: "wide" };

    // 公開・予約の次の一手。PC は帯の右端、狭い画面は一覧の下。足りないことがあるときは、その一覧を開くボタンにする。
    const nextAction = (className: string) => !nextStageAvailable ? null
      : activeBlockers.length && !nextStage.enabled
        ? <button type="button" className={`${hostActionClass("outline", { small: true, extra: className })}`} onClick={() => { setBlockerScope(nextScope); setBlockerDialog(true); }}>{pagePending ? (pagePublished ? `公開ページに反映できません・あと${activeBlockers.length}つ` : `公開まで、あと${activeBlockers.length}つ`) : `予約の受付まで、あと${activeBlockers.length}つ`}</button>
        : <button type="button" disabled={busy || !nextStage.enabled || !!restoredItem} aria-describedby={nextStage.reason ? "host-editor-next-reason" : undefined}
          className={`${hostActionClass(needsSave || !!restoredItem ? "outline" : "primary", { small: needsSave || !!restoredItem, extra: className })} disabled:opacity-55`}
          onClick={() => void requestPublish(pagePending ? "publish-page" : "open-booking")}>{nextLabel}</button>;
    const onTab = (key: string) => {
      const next = key as EditorTab;
      if (next === (wide && navigation.shown ? editorItemTab(navigation.shown) : manualTab)) return;
      if (!wide) { setManualTab(next); return; }
      // 広い画面：区分は開いた項目に付いてくる。確認の前には何も動かさない。
      navigation.request(defaultEditorItem({ requiredEmpty: requiredEmptyItems(defaultCards), available: availableEditorItems(defaultCards), tab: next }));
    };
    const tab: EditorTab = wide && navigation.shown ? editorItemTab(navigation.shown) : manualTab;
    return <>
      <HostExperienceEditorLayout
        band={<HostEditorBand
          back={<Link href={page(experiencesBase)} aria-label="体験へ戻る" className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-sand"><HostIcon name="chevronLeft" outline className="size-5" /></Link>}
          hostName={hostName}
          tabs={<HostSegmented label="編集する内容" current={tab} onSelect={onTab} items={EDITOR_TABS.map(([key, label]) => ({ key, label }))} />}
          status={status}
          view={publicHref ? <Link href={publicHref} className={hostActionClass("outline", { small: true })}>ページを見る</Link> : null}
          action={nextAction("max-lg:hidden")} />}
        rail={<div className="space-y-6">
          {product.status === "SUSPENDED" ? <HostNotice tone="stop">運営停止中です。入力と下書きは保存できます。再開は運営の停止解除後に行えます。</HostNotice> : null}
          {pagePublished && pagePending ? <HostNotice tone="warn">保存した変更は、まだ公開ページに反映されていません。</HostNotice> : null}
          {restoredInput && restoredItem ? <HostNotice tone="warn">
            <span className="block">保存していない入力があります</span>
            <span className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1">
              <button type="button" className={hostActionClass("outline", { small: true })} onClick={() => openItem(restoredItem)}>続きから</button>
              <button type="button" className={hostActionClass("link")} onClick={() => setDiscardConfirm(true)}>捨てる</button>
            </span>
          </HostNotice> : null}
          {!shownItem ? <>{feedback}{panelNotice}</> : null}
          {tab === "page" ? <div className="space-y-4">{languageSwitch}{staleNotice}</div> : null}
          <EditorCardGroups tab={tab} cards={cards} active={shownItem} onOpen={openItem} />
          {nextStageAvailable ? <div className="space-y-2 lg:hidden">
            {nextAction("w-full")}
            {nextStage.reason ? <p id="host-editor-next-reason" className="text-meta text-muted">{nextStage.reason}</p> : null}
          </div> : null}
        </div>}
        // The item editor stays mounted (it returns the focus to the item's card when the item closes); the page shows in its place while no item is open.
        // The page stays mounted too, hidden while an item is open, so what it shows (公開中／下書き) and what it read are kept until something is saved.
        editor={<div className="grid min-h-0 min-w-0">
          {pagePreview ? <HostPublicationPreview hidden={!!shownItem} productId={product.id} providerId={providerId} locale={L} published={pagePublished} pending={pagePending}
            revision={String(product.version)} targets={previewEditTargets(new Set(cards.flatMap((card) => (card.entry === "schedule" ? [] : [card.entry as EditorItem]))), openItem)} /> : null}
          <HostExperienceItemEditor item={shownItem} label={shownItem ? EDITOR_ITEMS[shownItem].label : ""} explicit={navigation.item !== null} variant={shownItem ? VARIANT[shownItem] ?? "column" : "column"}
          editable={!!canEditItem} busy={busy || bookingGuide.busy || translationBusy} effect={effect}
          note={nextStageAvailable && unsavedInput && !conflictProduct ? (needsSave && nextStage.reason ? nextStage.reason : "入力を保存すると、公開や受付の操作ができます。") : null}
          dirty={!conflictProduct && !!shownItem && (draftItemChanged(shownItem) || (shownItem === "photos" && mediaNeedsPublication))}
          headerAction={shownItem === "photos" ? <button type="button" disabled={!!conflictProduct} onClick={openPhotoDialog} className={`${hostActionClass("outline", { small: true })} disabled:opacity-55`}><HostIcon name="plus" outline className="size-4" />写真を追加</button> : undefined}
          onClose={() => navigation.request(null)} onSave={() => void saveItem()} onReturnToCard={navigation.focusCard}>
          {shownItem ? <>{feedback}{panelNotice}</> : null}
          {shownItem && editorInfo[shownItem] ? <p className="text-body text-muted">{editorInfo[shownItem]}</p> : null}
          {shownItem ? editor[shownItem] : null}
          {reference}
        </HostExperienceItemEditor>
        </div>}
      />
      {navigation.pending ? <HostConfirmDialog title="変更を捨てますか？" description="この項目の保存していない入力が消えます。" focusRef={stateConfirmStay} stayRef={stateConfirmStay}
        confirm={<button type="submit" className={DANGER_BUTTON}>変更を捨てる</button>} onConfirm={navigation.confirm} onClose={navigation.cancel} /> : null}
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
          <div className="pt-3"><HostSharedPhotoOffer disabled={busy || !!conflictProduct} onUse={(photo) => void choosePhoto(photo, photo.name)} /></div>
          <label className="block pt-3 text-label  text-ink">端末から選ぶ<input type="file" accept="image/jpeg,image/png" disabled={busy} onChange={(event) => void choosePhoto(event.target.files?.[0] ?? null, null)} className="text-body mt-1 block max-w-full " /></label>
          {photoPreparing === "resizing" || (photoPreparing === "resized" && selectedPhoto) ? <p role="status" className="text-body text-muted">{photoPreparing === "resizing" ? PHOTO_COPY.resizing : "大きい写真を、追加できる大きさに小さくしました。向きと色はそのままです。"}</p> : null}
          {sharedPhotoName && selectedPhoto ? <p className="text-body text-muted">共有された写真を選択中: <span className="[overflow-wrap:anywhere]">{sharedPhotoName}</span></p> : null}
          <label className="flex items-start gap-2 pt-3 text-label"><input type="checkbox" className="mt-1 accent-moss" checked={rightsConfirmed} disabled={busy || !selectedPhoto} onChange={(event) => setPhotoRights(event.target.checked && selectedPhoto ? { file: selectedPhoto, productId: product.id, placement: "GALLERY" } : null)} /><span>この写真をこの体験に公開する権利があり、権利者と写っている方から明示的な許諾を得ています。</span></label>
        </div>
        {error ? <p role="alert" className="mt-3 rounded-xl bg-danger-pale p-3 text-danger"><HostErrorMessage text={error} /></p> : null}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className={consoleButtonClass("secondary")} onClick={() => setPhotoDialog(null)}>閉じる</button>
          <button type="button" disabled={!uploadReady} className={consoleButtonClass("primary")} onClick={() => void uploadPhoto().then((added) => { if (added) setPhotoDialog(null); })}>写真を追加・差し替え</button>
        </div>
      </EditorDialog>

      {stateConfirm && stateConfirm !== "publish" ? <HostConfirmDialog title={publicationConfirmCopy(stateConfirm, product.status, bookingIsOpen).title} description={publicationConfirmCopy(stateConfirm, product.status, bookingIsOpen).description} focusRef={stateConfirmStay} stayRef={stateConfirmStay} confirm={<button type="submit" className={consoleButtonClass("primary")}>{publicationConfirmCopy(stateConfirm, product.status, bookingIsOpen).confirm}</button>} onConfirm={() => { const action = stateConfirm; void runStateChange(action); }} onClose={() => setStateConfirm(null)}>
        {/* 同意を求める操作（受付を始める・受付中の変更の公開）は、何に同意するかを、押す前に見せる（#891）。 */}
        {stateConfirm === "open-booking" || (stateConfirm === "publish-page" && bookingIsOpen) ? (() => {
          const summary = consentSummary({ plan: product.salesPlan ? { plan: product.salesPlan.current.plan, feeBasisPoints: product.salesPlan.current.feeBasisPoints } : null, terms: scheduledTerms });
          return <div className="mt-3 space-y-2" data-consent-summary>
            {summary.lines.length ? <ul className="list-disc space-y-1 pl-5 text-body">{summary.lines.map((line) => <li key={line}>{line}</li>)}</ul> : null}
            <p className="text-body"><a className="underline" href={summary.termsHref} target="_blank" rel="noreferrer">販売条件を読む</a></p>
          </div>;
        })() : null}
      </HostConfirmDialog> : null}
      {reauthHref ? <HostConfirmDialog title="もう一度ログインします" description={REAUTH_BEFORE} focusRef={stateConfirmStay} stayRef={stateConfirmStay}
        confirm={<button type="submit" className={consoleButtonClass("primary")}>ログインへ進む</button>}
        onConfirm={() => window.location.assign(reauthHref)} onClose={() => setReauthHref(null)} /> : null}
      {salesConfirm && product ? (() => {
        const offerSeller = (salesConfirm.plan === "independent" ? product.independentSales?.sellerName : product.nihoSupportSales?.sellerName) ?? "";
        const copy = salesPlanConfirmCopy(salesConfirm.plan, salesConfirm.change, offerSeller);
        return <HostConfirmDialog title={copy.title} description={copy.description} focusRef={stateConfirmStay} stayRef={stateConfirmStay}
          confirm={<button type="submit" className={consoleButtonClass("primary")}>{copy.confirm}</button>}
          onConfirm={() => void (salesConfirm.plan === "independent" ? chooseIndependentSales() : chooseNihoSupportSales())} onClose={() => setSalesConfirm(null)}>
          <ul className="mt-3 list-disc space-y-1 pl-5 text-body">{copy.points.map((point) => <li key={point}>{point}</li>)}</ul>
        </HostConfirmDialog>;
      })() : null}
      {translateConfirm ? <HostConfirmDialog title={translationWillReplace ? `今の${NAME[translateConfirm]}${translationItem ? "のこの項目" : ""}を置き換えますか？` : `${translateConfirm === "en" ? "日本語" : "英語"}から${NAME[translateConfirm]}へ翻訳しますか？`} description={`${translateConfirm === "en" ? "日本語" : "英語"}の原稿から翻訳案を作ります。翻訳はこの操作でだけ行われ、自動では書き換わりません。掲載しない言語も翻訳のもとになる下書きとして使えます。${translationWillReplace ? `${NAME[translateConfirm]}の${translationItem ? "この項目" : "原稿"}に手で書いた内容を置き換えます。` : "作った内容を確かめてから保存してください。"}`} focusRef={stateConfirmStay} stayRef={stateConfirmStay} confirm={<button type="submit" className={consoleButtonClass("primary")}>{translationWillReplace ? "置き換える" : "翻訳する"}</button>} onConfirm={() => void (translateConfirm === "en" ? generateEnglish() : generateJapanese())} onClose={() => setTranslateConfirm(null)} /> : null}
    </>;
  }

  return <HostPageBody>
    <PageHead title={title || "体験を編集"} />
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><span className="rounded-full bg-sand px-2.5 py-1 text-caption ">{STATUS_COPY[product.status]}</span><div className="flex flex-wrap gap-2"><Link className={consoleButtonClass("secondary")} href={calendarHref}>開催日程を設定</Link>{!adminDraft && publicHref ? <Link className={consoleButtonClass("secondary")} href={publicHref}>公開ページを見る</Link> : null}<button type="button" disabled={busy || !dirty || !!conflictProduct} className={consoleButtonClass("secondary")} onClick={() => void saveAll()}>下書きを保存</button>{adminDraft ? <button type="button" disabled={busy || !canPublish || !product.adminEnglishReview?.reviewed || !sellerConfirmed || !publicationPhotoRightsConfirmed || !sellerConfirmationMethod} className={consoleButtonClass("primary")} onClick={() => void changeState("publish")}>事務局として代理公開</button> : null}{!adminDraft && (product.status !== "PUBLISHED" || product.publicationNeedsUpdate) ? <button type="button" disabled={busy || !canPublish} className={consoleButtonClass("primary")} onClick={() => void changeState("publish")}>{product.status === "PUBLISHED" ? "変更を公開" : "公開・再開"}</button> : null}{!adminDraft && product.status === "PUBLISHED" ? <button type="button" disabled={busy || dirty || !!conflictProduct} className={consoleButtonClass("secondary")} onClick={() => void changeState("stop")}>販売を停止</button> : null}</div></div>
    <section className={`${HOST_SURFACE} mb-4 p-4 md:p-5`} aria-labelledby="next-action-title">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-meta  text-muted">次にすること</p><h2 id="next-action-title" className="text-section mt-1 ">{nextActionText}</h2></div>{nextActionControl}</div>
      {!dirty && savedBlockers.length ? <ul className="mt-3 list-disc space-y-1 pl-5 text-body text-muted">{savedBlockers.map((blocker) => <li key={blocker}>{BLOCKER_COPY[blocker] ?? "公開条件を確認してください。"}</li>)}</ul> : null}
      {!dirty && savedBlockers.length === 0 ? <p className="mt-2 text-body  text-moss">保存済みの内容は公開条件を満たしています。</p> : null}
      {adminDraft ? <p className="mt-2 text-body text-muted">事務局は販売者本人を装わず、販売者・Connect口座・OWNER権限を変更しません。代理公開後の停止・再開もこの画面ではできません。</p> : null}
    </section>
    {adminDraft ? <section className={`${HOST_SURFACE} mb-4 space-y-3 p-4 md:p-5`} aria-labelledby="admin-proxy-publication-title">
      <h2 id="admin-proxy-publication-title" className="text-section ">販売者確認と代理公開</h2>
      {product.acceptanceMode === "INSTANT" ? <dl className="flex flex-wrap gap-x-3 text-meta">
        <dt className="text-label ">予約の受付方法</dt><dd>即時決済（有料は支払い完了で予約確定）</dd>
      </dl> : product.acceptanceMode === "APPROVAL" ? <dl className="flex flex-wrap gap-x-3 text-meta">
        <dt className="text-label ">予約の受付方法</dt><dd>承認後に決済（申込時はカード情報を受け取らず、事務局が承認後の支払URLを手動案内）</dd>
      </dl> : null}
      <p className="text-body text-muted">現在の保存版・販売条件・掲載同意版・事務局担当者・確認方法を公開と同じtransactionで監査記録します。自由記入欄や個人情報は記録しません。</p>
      <div className="rounded-xl border border-line bg-sand/40 p-3 text-meta text-muted">
        <p className="text-body  text-ink">{product.draft.content.japaneseOnly === true ? "事務局の日本語原稿レビュー" : "事務局の英語原稿レビュー"}</p>
        <p className="mt-1">{product.adminEnglishReview?.reviewed ? "現在の保存版を確認済みです。" : (product.draft.content.japaneseOnly === true ? "日本語原稿を読み、内容を確認してください。" : "英語文面を読み、日本語原稿との対応を確認してください。")}</p>
        <dl className="mt-2 grid gap-1 break-all font-mono">
          <div><dt className="text-label inline font-sans ">Content: </dt><dd className="inline">{product.adminEnglishReview?.contentFingerprint ?? "unavailable"}</dd></div>
          <div><dt className="text-label inline font-sans ">Japanese: </dt><dd className="inline">{product.adminEnglishReview?.japaneseFingerprint ?? "incomplete"}</dd></div>
          <div><dt className="text-label inline font-sans ">English: </dt><dd className="inline">{product.adminEnglishReview?.englishFingerprint ?? "incomplete"}</dd></div>
        </dl>
      </div>
      <label className="block text-label  text-ink">販売者への確認方法<select value={sellerConfirmationMethod} onChange={(event) => setSellerConfirmationMethod(event.target.value as "" | "VERBAL" | "WRITTEN")} className="text-body mt-1 block w-full rounded-xl border border-line bg-white px-3 py-2 "><option value="">選択してください</option><option value="VERBAL">口頭</option><option value="WRITTEN">書面・メッセージ</option></select></label>
      <label className="flex items-start gap-2 text-label"><input type="checkbox" checked={sellerConfirmed} onChange={(event) => setSellerConfirmed(event.target.checked)} className="mt-1" /><span>販売者へ現在の公開内容・販売条件・掲載条件を確認済みです。</span></label>
      <label className="flex items-start gap-2 text-label"><input type="checkbox" checked={publicationPhotoRightsConfirmed} onChange={(event) => setPublicationPhotoRightsConfirmed(event.target.checked)} className="mt-1" /><span>公開対象の写真について掲載権利を確認済みです。</span></label>
    </section> : null}
    {!adminDraft && !product.nihoSupportSales && product.salesPlan && !(product.salesPlan.current.chargeMode === "PLATFORM" && product.salesPlan.current.sellerParty === "PROVIDER") && product.salesPlan.current.plan !== "NIHO_SUPPORT_15" && !(product.independentSales && product.salesPlan.current.plan === "INDEPENDENT_10") ? <section className={`${HOST_SURFACE} mb-4 space-y-3 p-4 md:p-5`} aria-labelledby="owner-sales-plan-title">
      <h2 id="owner-sales-plan-title" className="text-section ">{product.salesPlan.current.plan === "MANAGED_20" ? "NIHO完全代行から本人販売へ切り替える" : "本人販売のプランを変更する"}</h2>
      <p className="text-body text-muted">この体験だけを切り替えます。公開URL・商品・開催枠・在庫は変わりません。切替中は新しい受付を止め、残っている旧条件の決済を元のStripeアカウントで失効または照合してから新条件へ切り替えます。</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-meta"><dt>現在</dt><dd>{product.salesPlan.current.plan === "MANAGED_20" ? "完全代行 20%" : product.salesPlan.current.plan === "SUPPORTED_15" ? "本人販売＋サポート 15%" : "本人販売 10%"}</dd><dt>切替状態</dt><dd>{product.salesPlan.phase === "ACTIVE" ? "受付中" : "決済の確認中（新規受付停止）"}</dd></dl>
      <fieldset disabled={busy || product.salesPlan.phase !== "ACTIVE" || !product.ownerSalesPlanAgreementVersion} className="space-y-2"><legend className="text-label ">切替後の条件</legend><label className="flex items-start gap-2 text-label"><input type="radio" checked={ownerSalesPlan === "SUPPORTED_15"} onChange={() => setOwnerSalesPlan("SUPPORTED_15")} className="mt-1" /><span><strong>本人販売＋サポート 15%</strong><br />本人の同じ販売者プロフィール・同意済み受取口座で直接決済します。</span></label><label className="flex items-start gap-2 text-label"><input type="radio" checked={ownerSalesPlan === "INDEPENDENT_10"} onChange={() => setOwnerSalesPlan("INDEPENDENT_10")} className="mt-1" /><span><strong>本人販売 10%</strong><br />本人の同じ販売者プロフィール・同意済み受取口座で直接決済します。</span></label></fieldset>
      <label className="flex items-start gap-2 text-label"><input type="checkbox" checked={ownerSalesPlanAccepted} disabled={busy || product.salesPlan.phase !== "ACTIVE" || !product.ownerSalesPlanAgreementVersion} onChange={(event) => setOwnerSalesPlanAccepted(event.target.checked)} className="mt-1" /><span>現在のOWNERとして、選択した料率・販売者・決済経路と同意版（{product.ownerSalesPlanAgreementVersion ?? "未設定"}）を確認し、この体験だけを切り替えます。</span></label>
      {product.salesPlan.pending ? <div className="space-y-2">
        <p className="text-body">切替先は{product.salesPlan.pending.plan === "SUPPORTED_15" ? "本人販売＋サポート 15%" : "本人販売 10%"}です。</p>
        <button type="button" disabled={busy || !product.salesPlan.transitionCommandId} className={consoleButtonClass("primary")} onClick={() => void switchManagedSalesPlan()}>決済の確認を再開</button>
      </div> : <button type="button" disabled={busy || dirty || product.salesPlan.phase !== "ACTIVE" || !ownerSalesPlanAccepted || ownerSalesPlan === product.salesPlan.current.plan || !product.ownerSalesPlanAgreementVersion} className={consoleButtonClass("primary")} onClick={() => void switchManagedSalesPlan()}>{salesPlanCommandId ? "同じ切替結果を確認" : "新規受付を止めて切り替える"}</button>}
    </section> : null}
    {dirty ? <p className="mb-3 rounded-xl bg-amber-50 p-3 text-amber-950" role="status">未保存の変更があります。公開・停止は保存後に実行できます。</p> : null}
    {product.publicationNeedsUpdate ? <p className="mb-3 rounded-xl bg-amber-50 p-3 text-amber-950" role="status">現在の掲載版を維持しています。公開条件を満たす変更を反映すると、確認後に新しい掲載版へ切り替わります。</p> : null}
    {error || conflictProduct ? <div role="alert" className="mb-3 rounded-xl bg-rose-50 p-3 text-rose-900">{error ? <p><HostErrorMessage text={error} /></p> : null}{conflictProduct ? <><p className="mt-2 text-body">最新の内容：{conflictProduct.draft.publicTitle}（{STATUS_COPY[conflictProduct.status]}）。別の更新が先に保存されました。</p><div className="mt-2 flex flex-wrap gap-2"><button type="button" disabled={busy} className={consoleButtonClass("secondary")} onClick={() => void replaceDraftWithLatest()}>入力を破棄して最新を読み込む</button><button type="button" disabled={busy} className={consoleButtonClass("primary")} onClick={() => void reapplyDraftOnLatest()}>自分の入力を残して続ける</button></div></> : null}</div> : null}
    {notice ? <p role="status" className="mb-3 rounded-xl bg-green-50 p-3 text-green-900">{notice}</p> : null}
    {product.status === "SUSPENDED" ? <p className="mb-3 rounded-xl bg-amber-50 p-3 text-amber-950">運営停止中です。入力と下書きは保存できますが、再開は運営の停止解除後に行えます。</p> : null}
    <form id="product-editor" aria-busy={busy} onSubmit={(event) => void saveAll(event)} className="scroll-mt-[calc(6rem+var(--host-top,0px))] space-y-4">
      <fieldset disabled={busy} className="space-y-4 border-0 p-0">
      <section className={`${HOST_SURFACE} space-y-4 p-4 md:p-6`}><h2 className="text-section ">商品情報・英語原稿</h2><label className="flex items-start gap-2 rounded-xl border border-line bg-sand/40 p-4 text-label"><input type="checkbox" className="mt-1" checked={content.japaneseOnly === true} disabled={busy} onChange={(event) => changeJapaneseOnly(event.target.checked)} /><span><b>日本語のみで公開する</b><span className="block text-ink">英語の原稿は作らず、日本語のページ（/ja）にだけ載せます。公開上の商品名は日本語の商品名と同じになります。</span></span></label><Field label="公開URL用slug" value={slug} onChange={setSlug} />{content.japaneseOnly === true ? null : <Field label="商品名（英語・公開用）" value={title} onChange={updateEnglishTitle} />}<Field label="大人1人の基本料金（税込・円）" value={unitAmount} onChange={setUnitAmount} /><p className="text-body text-muted">販売者表示: {product.sellerDisplayName || "未設定"}</p>{content.japaneseOnly === true ? null : <>{textField("lead", "紹介文（英語）", typeof content.lead === "string" ? content.lead : "", 2)}{textField("description", "体験の説明（英語）", typeof content.description === "string" ? content.description : "", 7)}<Field label="当日の言語（英語）" value={isRecord(content.facts) && typeof content.facts.language === "string" ? content.facts.language : ""} onChange={(next) => updateEnglishContent("facts", { ...(isRecord(content.facts) ? content.facts : {}), language: next })} />{listField("highlights", "体験の特徴（英語・1行ごと）")}{listField("included", "料金に含まれるもの（英語・1行ごと）")}{listField("notIncluded", "料金に含まれないもの（英語・1行ごと）")}{listField("knowBeforeYouGo", "参加前に知っておくこと（英語・1行ごと）")}{listField("notSuitableFor", "参加に向かない条件（英語・1行ごと）")}</>}<div className="rounded-xl border border-line bg-sand/40 p-4"><h3 className="text-heading ">{content.japaneseOnly === true ? "日本語原稿" : "日本語原稿・英語翻訳"}</h3><p className="mt-1 text-body text-muted">{adminDraft ? "日本語と手入力の英語原稿を照合し、OWNER本人の確認とは区別された事務局レビューとして確定します。" : "英語は手入力でも翻訳案からでも準備できます。日英の内容を照合し、英語原稿を確認してから保存してください。"}</p><div className="mt-4 space-y-4"><Field label="商品名（日本語）" value={japaneseManuscript(content).title} onChange={(next) => updateJapanese("title", next)} /><Field label="紹介文（日本語）" value={japaneseManuscript(content).lead} multiline rows={2} onChange={(next) => updateJapanese("lead", next)} /><Field label="体験の説明（日本語）" value={japaneseManuscript(content).description} multiline rows={5} onChange={(next) => updateJapanese("description", next)} /><Field label="当日の言語（日本語）" value={japaneseManuscript(content).language} onChange={(next) => updateJapanese("language", next)} /><Field label="特徴（日本語・1行ごと）" value={japaneseManuscript(content).highlights.join("\n")} multiline rows={3} onChange={(next) => updateJapanese("highlights", next.split("\n").filter(Boolean))} /><Field label="含まれるもの（日本語・1行ごと）" value={japaneseManuscript(content).included.join("\n")} multiline rows={2} onChange={(next) => updateJapanese("included", next.split("\n").filter(Boolean))} /><Field label="含まれないもの（日本語・1行ごと）" value={japaneseManuscript(content).notIncluded.join("\n")} multiline rows={2} onChange={(next) => updateJapanese("notIncluded", next.split("\n").filter(Boolean))} /><Field label="参加前の注意（日本語・1行ごと）" value={japaneseManuscript(content).knowBeforeYouGo.join("\n")} multiline rows={2} onChange={(next) => updateJapanese("knowBeforeYouGo", next.split("\n").filter(Boolean))} /><Field label="参加に向かない条件（日本語・1行ごと）" value={japaneseManuscript(content).notSuitableFor.join("\n")} multiline rows={2} onChange={(next) => updateJapanese("notSuitableFor", next.split("\n").filter(Boolean))} />{content.japaneseOnly === true ? <p className="text-meta text-muted">日本語のみで公開します。英語の原稿・確認は要りません。{adminDraft ? "保存後、「事務局として日本語原稿を確認」を押してください。" : ""}</p> : null}{content.japaneseOnly === true && adminDraft ? <button type="button" disabled={busy || dirty || product.adminEnglishReview?.reviewed === true} className={consoleButtonClass("secondary")} onClick={() => void confirmAdminEnglish()}>事務局として日本語原稿を確認</button> : null}{content.japaneseOnly === true ? null : !adminDraft ? <><div className="flex flex-wrap gap-2"><button type="button" disabled={translationBusy || busy} className={consoleButtonClass("secondary")} onClick={() => void generateEnglish()}>{translationBusy ? "翻訳中…" : "日本語から英語案を作成"}</button><button type="button" disabled={translationBusy || busy || englishIsConfirmed(content.translation)} className={consoleButtonClass("secondary")} onClick={confirmEnglish}>英語原稿を確認</button></div><p className="text-meta text-muted">{englishIsConfirmed(content.translation) ? "英語原稿を確認済み" : "未確認の英語原稿は公開できません。日本語を編集すると確認状態が解除されます。"}</p>{liveEnglishStaleNote(product.status, englishIsConfirmed(content.translation)) ? <p role="status" className="rounded-xl bg-amber-50 p-3 text-body text-amber-950">{liveEnglishStaleNote(product.status, englishIsConfirmed(content.translation))}</p> : null}</> : <><button type="button" disabled={busy || dirty || product.adminEnglishReview?.reviewed === true} className={consoleButtonClass("secondary")} onClick={() => void confirmAdminEnglish()}>事務局として英語原稿を確認</button><p className="text-meta text-muted">{product.adminEnglishReview?.reviewed ? "現在の保存版の日英fingerprintを事務局レビューとして記録済みです。" : "保存後、事務局担当者が日英原稿を照合して確認してください。OWNER本人の確認としては記録されません。"}</p></>}</div></div><Field label="集合場所の公開区分" value={String(content.meetingPointDisclosure ?? "AFTER_BOOKING")} onChange={(next) => setContent((current) => ({ ...current, meetingPointDisclosure: next === "PUBLIC" ? "PUBLIC" : "AFTER_BOOKING" }))} /><Field label="予約前に公開する集合概要" value={typeof content.meetingOverview === "string" ? content.meetingOverview : ""} multiline rows={3} onChange={(next) => updateContent("meetingOverview", next || null)} /></section>
      <section className={`${HOST_SURFACE} space-y-4 p-4 md:p-6`}>
        <h2 className="text-section ">料金・販売条件</h2>
        <div className="rounded-xl bg-sand/40 p-3">
          <h3 className="text-heading ">開催枠ごとの大人料金（税込・円）</h3>
          <p className="mt-1 text-body text-muted">空欄のままなら上の商品情報にある基本料金をすべての開催枠に使います。枠別料金を使う場合は、現在の開催枠をすべて入力してください。</p>
          {product.offers.length ? <div className="mt-3 grid gap-3">{product.offers.map((offer) => {
            const price = terms.offerPrices.find((item) => item.offerId === offer.id)?.adultPriceYen ?? "";
            return <Field key={offer.id} label={offerLabel(offer)} value={price} onChange={(next) => setTerms((current) => ({
              ...current,
              offerPrices: current.offerPrices.map((item) => item.offerId === offer.id ? { ...item, adultPriceYen: next } : item),
            }))} placeholder={`基本料金 ¥${unitAmount || "未入力"}`} />;
          })}</div> : <p className="mt-3 text-body  text-amber-950">先にカレンダーで開催日を追加すると、枠別料金を入力できます。</p>}
        </div>
        <label className="text-label flex min-h-11 items-center gap-2 "><input type="checkbox" checked={terms.childPricingEnabled} onChange={(event) => setTerms((current) => ({ ...current, childPricingEnabled: event.target.checked }))} />子ども料金を設定する</label>
        {terms.childPricingEnabled ? <div className="grid gap-4 rounded-xl border border-line p-3 md:grid-cols-2">
          <Field label="子ども1人の料金（税込・円）" value={terms.childPriceYen} onChange={(next) => setTerms((current) => ({ ...current, childPriceYen: next }))} />
          <Field label="子ども料金の最少年齢" value={terms.childMinAge} onChange={(next) => setTerms((current) => ({ ...current, childMinAge: next }))} />
          <Field label="子ども料金の最高年齢" value={terms.childMaxAge} onChange={(next) => setTerms((current) => ({ ...current, childMaxAge: next }))} />
          <label className="flex min-h-11 items-center gap-2 text-label "><input type="checkbox" checked={terms.childAdultRequired} onChange={(event) => setTerms((current) => ({ ...current, childAdultRequired: event.target.checked }))} />大人の同伴を必須にする</label>
        </div> : null}
        <p className="text-body text-muted">無料体験は0円、有料料金は50円以上で入力してください。1〜49円は保存できません。</p>
        <div className="grid gap-4 md:grid-cols-2"><Field label="最少申込人数" value={terms.minimumParticipants} onChange={(next) => setTerms((current) => ({ ...current, minimumParticipants: next }))} /><Field label="最少課金人数" value={terms.minimumChargeableParticipants} onChange={(next) => setTerms((current) => ({ ...current, minimumChargeableParticipants: next }))} /><Field label="1組の上限人数" value={terms.maxPartySize} onChange={(next) => setTerms((current) => ({ ...current, maxPartySize: next }))} /><Field label="最少催行人数（任意）" value={terms.minimumAttendance} onChange={(next) => setTerms((current) => ({ ...current, minimumAttendance: next }))} /></div>
        <label className="block text-label  text-ink">取消条件<select value={terms.cancellationPolicy} onChange={(event) => setTerms((current) => ({ ...current, cancellationPolicy: event.target.value as PublicationTermsForm["cancellationPolicy"] }))} className="mt-1 block w-full rounded-xl border border-line bg-white px-3 py-2"><option value="">選択してください</option><option value="CUSTOM">独自の取消期限・返金割合</option><option value="FREE_UNTIL_24H">開始24時間前まで無料</option><option value="FREE_UNTIL_48H">開始48時間前まで無料</option><option value="NONE">返金なし</option></select></label>
        {terms.cancellationPolicy === "CUSTOM" ? <div className="grid gap-4 md:grid-cols-2">
          <label className="block text-label  text-ink">無料取消の期限（開始前）<div className="mt-1 grid grid-cols-[1fr_auto] gap-2"><input value={terms.cancellationWindowValue} onChange={(event) => setTerms((current) => ({ ...current, cancellationWindowValue: event.target.value }))} inputMode="numeric" className="text-body w-full rounded-xl border border-line bg-white px-3 py-2  text-ink" /><select value={terms.cancellationWindowUnit} onChange={(event) => setTerms((current) => ({ ...current, cancellationWindowUnit: event.target.value as PublicationTermsForm["cancellationWindowUnit"] }))} className="rounded-xl border border-line bg-white px-3 py-2"><option value="DAYS">日前</option><option value="HOURS">時間前</option><option value="MINUTES">分前</option></select></div></label>
          <label className="block text-label  text-ink">期限内の返金割合（%）<input value={terms.cancellationRefundPercent} onChange={(event) => setTerms((current) => ({ ...current, cancellationRefundPercent: event.target.value }))} inputMode="decimal" placeholder="例: 100 または 37.5" className="text-body mt-1 w-full rounded-xl border border-line bg-white px-3 py-2  text-ink" /></label>
        </div> : null}
        <p className="text-body text-muted">取消期限と返金割合には確定済みの条件を入力してください。未設定の値は公開できません。最少催行人数は運営情報で、達しない場合の自動取消・返金はありません。</p>
      </section>
      <section className={`${HOST_SURFACE} space-y-4 p-4 md:p-6`}>
        <h2 className="text-section ">{adminDraft ? "商品写真" : "体験の写真"}</h2>
        <p className="text-body text-muted">{adminDraft ? "代理登録ではこの商品の写真だけを準備できます。" : "ここで設定する写真はこの体験にだけ反映されます。ホスト共通の写真・ロゴはプロフィールで設定できます。"}</p>
        {!adminDraft ? <Link href={page("/host/profile")} className={`${consoleButtonClass("secondary", "sm")} inline-flex`}>ホストの写真・ロゴをプロフィールで編集</Link> : null}
        <h3 className="text-heading ">この体験の写真</h3>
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
        {!mediaDraft.length ? <p className="text-body text-muted">掲載写真はまだありません。</p> : null}
        <label className="block text-label  text-ink">写真の説明（英語）<input value={photoAlt} onChange={(event) => setPhotoAlt(event.target.value)} className="text-body mt-1 w-full rounded-xl border border-line bg-white px-3 py-2 " /></label>
        <label className="block text-label  text-ink">写真の説明（日本語）<input value={photoAltJa} onChange={(event) => setPhotoAltJa(event.target.value)} className="text-body mt-1 w-full rounded-xl border border-line bg-white px-3 py-2 " /></label>
        <Field label="写真クレジット（任意）" value={photoCredit} onChange={setPhotoCredit} />
        {!adminDraft ? <HostSharedPhotoOffer disabled={busy || !!conflictProduct} onUse={(photo) => void choosePhoto(photo, photo.name)} /> : null}
        <label className="block text-label"><input type="file" accept="image/jpeg,image/png" disabled={busy} onChange={(event) => void choosePhoto(event.target.files?.[0] ?? null, null)} className="block" /></label>
        {sharedPhotoName && selectedPhoto ? <p className="text-body text-muted">共有された写真を選択中: <span className="[overflow-wrap:anywhere]">{sharedPhotoName}</span>。写真の説明と権利の確認はこの下の入力で行います。</p> : null}
        <label className="flex items-start gap-2 text-label"><input type="checkbox" checked={rightsConfirmed} disabled={busy || !selectedPhoto} onChange={(event) => setPhotoRights(event.target.checked && selectedPhoto ? { file: selectedPhoto, productId: product.id, placement: "GALLERY" } : null)} /><span>この写真をこの体験に公開する権利があり、権利者と写っている方から明示的な許諾を得ています。</span></label>
        <button type="button" disabled={busy || !!conflictProduct || !selectedPhoto || !rightsConfirmed || !photoAlt.trim() || !photoAltJa.trim()} className={consoleButtonClass("secondary")} onClick={() => void uploadPhoto()}>写真を追加・差し替え</button>
      </section>
      </fieldset>
    </form>
    <fieldset disabled={busy} className="mt-4 border-0 p-0">
    <section className={`${HOST_SURFACE} space-y-4 p-4 md:p-6`}>
      <h2 className="text-section ">当日の流れ</h2>
      {timelineSection("en", timelineItems(content.timeline))}
      {timelineSection("ja", japaneseManuscript(content).timeline)}
      {faqSection("en")}
      {faqSection("ja")}
    </section>
    </fieldset>
    <section className={`${HOST_SURFACE} mt-4 p-4 md:p-6`}><h2 className="text-section ">開催日程</h2><p className="mt-1 text-body text-muted">日程と定員はカレンダーで登録します。商品を保存してから開催日を追加してください。</p><Link className={`${consoleButtonClass("secondary")} mt-3 inline-flex`} href={calendarHref}>カレンダーを開く</Link></section>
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
