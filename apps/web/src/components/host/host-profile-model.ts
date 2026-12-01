import type { MemberProfileDraft, MemberProfileState, MemberProfileText } from "@niho-experience/experience-store";
import { HOST_BIO_LIMITS } from "@niho-experience/experience-store/host-bio-rules";
import { isReservedProviderPublicName } from "@niho-experience/experience-store/provider-public-name";
import { providerImageFor } from "@/lib/experience/provider-image";

/*
 * ホストのプロフィール画面 (#835) の決まり。画面から切り離して、ブラウザなしで試せるようにする。
 * 保存の中身（送る body、保存できたかの照合、トースト、足りないもの）はここ、通信は host-profile-api.ts。
 */

export type ProviderKind = "PERSON" | "BUSINESS";
type JsonObject = Record<string, unknown>;
const isObject = (value: unknown): value is JsonObject => value !== null && typeof value === "object" && !Array.isArray(value);

/** What the member's dialogs may type. */
export const PROFILE_LIMITS = { hostName: 300, memberName: 40, role: 80, introJa: 1200, introEn: 1500 } as const;
export const HOST_BIO_COUNT_LIMITS = HOST_BIO_LIMITS;

/** The same normalization the Store applies before it saves a profile text, so a re-read can be compared. */
export const normalizeProfileText = (value: string): string => value.normalize("NFC").replace(/\r\n?/g, "\n").trim();

/**
 * 日本語を直したあとの「英語を作り直す」を出すか。日本語と英語が両方あり、日本語が英語を作ったときから変わっているときだけ。
 * 英訳が使えない設定（`canTranslate` が false、#912）では、押しても作れないので出さない。
 */
export function offersRetranslate({ canTranslate, ja, en, baseJa }: { canTranslate: boolean; ja: string; en: string; baseJa: string }): boolean {
  return canTranslate && normalizeProfileText(en).length > 0 && normalizeProfileText(ja).length > 0 && ja !== baseJa;
}
const orNull = (value: string): string | null => normalizeProfileText(value) || null;

/* ---------- 掲載名・種別 (public-name) ---------- */

export type PublicNameFields = { publicDisplayName: string | null; publicDisplayNameEn: string | null; providerKind: ProviderKind | null };
export type PublicNameState = PublicNameFields & { version: number; consentVersion: string };

export function parsePublicName(value: unknown): PublicNameState | null {
  if (!isObject(value) || !isObject(value.publicName) || typeof value.consentVersion !== "string") return null;
  const { publicDisplayName, publicDisplayNameEn, providerKind, version } = value.publicName;
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0) return null;
  if (version === 0) {
    return publicDisplayName === null && publicDisplayNameEn === null && providerKind === null
      ? { publicDisplayName: null, publicDisplayNameEn: null, providerKind: null, version, consentVersion: value.consentVersion } : null;
  }
  if (typeof publicDisplayName === "string" && (publicDisplayNameEn === null || typeof publicDisplayNameEn === "string")
    && (providerKind === undefined || providerKind === null || providerKind === "PERSON" || providerKind === "BUSINESS")) {
    return { publicDisplayName, publicDisplayNameEn, providerKind: providerKind ?? null, version, consentVersion: value.consentVersion };
  }
  return null;
}

/** A Japanese message for a host name that cannot be saved, or null. */
export function publicNameIssue(ja: string, en: string): string | null {
  const name = ja.trim();
  if (!name) return "名前を入れてください。";
  if (name.length > PROFILE_LIMITS.hostName || en.trim().length > PROFILE_LIMITS.hostName) return `${PROFILE_LIMITS.hostName}文字以内にしてください。`;
  if (/[\u0000-\u001f\u007f]/.test(ja + en)) return "使えない文字が含まれています。";
  return null;
}

/** A refusal of a name, in words, with the way to ask NIHO when the name is one only NIHO may give (#911). */
export type PublicNameRefusal = { message: string; contact?: true };

const NAME_FIELD_LABEL = { publicDisplayName: "名前", publicDisplayNameEn: "英語の名前" } as const;
const nameFieldLabel = (field: unknown): string => (field === "publicDisplayNameEn" ? NAME_FIELD_LABEL.publicDisplayNameEn : NAME_FIELD_LABEL.publicDisplayName);

/** 「NIHO」「事務局」 are for NIHO and its staff: the same words the server refuses by (`isReservedProviderPublicName`), never a copy of the rule. */
const reservedNameText = (field: unknown): PublicNameRefusal => ({
  message: `${nameFieldLabel(field)}に「NIHO」「事務局」を含む名前は、ご自身では付けられません。この名前で載せたいときは、NIHOにお問い合わせください。`,
  contact: true,
});

/**
 * What the server said when it refused the name (`error.reason` and `error.field` of a 422): which rule, and which of the two names. A reason this screen
 * does not know, or none (an older server), gets the general sentence, which is only for when the reason is not known.
 */
export function publicNameRefusal(detail: { reason?: string; field?: string }): PublicNameRefusal {
  if (detail.reason === "PUBLIC_NAME_RESERVED") return reservedNameText(detail.field);
  if (detail.reason === "PUBLIC_NAME_INVALID") {
    return { message: `${nameFieldLabel(detail.field)}は、${PROFILE_LIMITS.hostName}文字までで、前後に空白を入れず、改行などの特別な文字を使わずに入れてください。` };
  }
  return { message: "名前を保存できませんでした。文字数と入力内容を確認してください。" };
}

/**
 * Before sending: a name that was changed to one with a reserved word. Each name is compared with what the dialog opened with, so the name the page
 * already shows (the registered one, kept as it is) is never flagged. The server decides; this only says it sooner.
 */
export function reservedNameIssue(input: { ja: string; en: string }, initial: { ja: string; en: string }): PublicNameRefusal | null {
  const changed = (value: string, before: string) => value !== "" && value !== before.trim() && value !== initial.ja.trim();
  const ja = input.ja.trim();
  const en = input.en.trim();
  if (changed(ja, initial.ja) && isReservedProviderPublicName(ja)) return reservedNameText("publicDisplayName");
  if (changed(en, initial.en) && isReservedProviderPublicName(en)) return reservedNameText("publicDisplayNameEn");
  return null;
}

export function publicNameBody(state: PublicNameState, input: { ja: string; en: string; kind: ProviderKind | null }) {
  return {
    publicDisplayName: input.ja.trim(),
    publicDisplayNameEn: input.en.trim() || null,
    ...(input.kind ? { providerKind: input.kind } : {}),
    expectedVersion: state.version,
    consentVersion: state.consentVersion,
    consentConfirmed: true,
  };
}

/** After an unknown result: did the re-read hold what the host meant to save? */
export function publicNameMatches(state: PublicNameState, input: { ja: string; en: string; kind: ProviderKind | null }): boolean {
  return state.publicDisplayName === input.ja.trim() && state.publicDisplayNameEn === (input.en.trim() || null)
    && (input.kind === null || state.providerKind === input.kind);
}

/* ---------- ホストの写真・ロゴ (provider-media) ---------- */

export type MediaPlacement = "PROVIDER_PHOTO" | "BUSINESS_LOGO";
export type MediaAsset = { id: string; placement: MediaPlacement; altText: string; altTextJa: string; publicCredit: string | null; previewUrl: string };
export type MediaCollection = { version: number; assets: MediaAsset[] };
export const NO_MEDIA: MediaCollection = { version: 0, assets: [] };

export function parseMediaCollection(value: unknown): MediaCollection | null {
  if (!isObject(value) || !isObject(value.providerMedia)) return null;
  const { version, assets } = value.providerMedia;
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1 || !Array.isArray(assets) || assets.length > 2) return null;
  const parsed: MediaAsset[] = [];
  for (const item of assets) {
    if (!isObject(item) || typeof item.id !== "string" || (item.placement !== "PROVIDER_PHOTO" && item.placement !== "BUSINESS_LOGO")
      || parsed.some((asset) => asset.placement === item.placement) || typeof item.altText !== "string" || typeof item.altTextJa !== "string"
      || typeof item.previewUrl !== "string" || !item.previewUrl.startsWith("/host/api/provider-media/")) return null;
    const publicCredit = typeof item.publicCredit === "string" ? item.publicCredit : null;
    parsed.push({ id: item.id, placement: item.placement, altText: item.altText, altTextJa: item.altTextJa, publicCredit, previewUrl: item.previewUrl });
  }
  return { version, assets: parsed };
}

/** The placement a host's one image goes to: a person shows a face, anything else a logo. */
export const placementFor = (kind: ProviderKind | null): MediaPlacement => kind === "PERSON" ? "PROVIDER_PHOTO" : "BUSINESS_LOGO";

/** The image the host shows, by the same rule as the public pages (`providerImageFor`). */
export function hostImage(collection: MediaCollection, kind: ProviderKind | null): MediaAsset | null {
  return providerImageFor({
    providerPhoto: collection.assets.find((asset) => asset.placement === "PROVIDER_PHOTO"),
    businessLogo: collection.assets.find((asset) => asset.placement === "BUSINESS_LOGO"),
  }, kind);
}

/** The read-aloud text for the host's image, in both languages. */
export function hostImageAlt(placement: MediaPlacement, name: string, nameEn: string | null): { altTextJa: string; altText: string } {
  const logo = placement === "BUSINESS_LOGO";
  return { altTextJa: `${name}の${logo ? "ロゴ" : "写真"}`, altText: `${logo ? "Logo" : "Photo"} of ${nameEn?.trim() || name}` };
}

type HostNames = { name: string; nameEn: string | null };

/**
 * After a rename, the images whose read-aloud text was made from the old name get it from the new one (there is no field to
 * type it in). Texts a person wrote stay. Null when nothing changes.
 */
export function renamedMediaBody(collection: MediaCollection, before: HostNames, after: HostNames) {
  let changed = false;
  const media = collection.assets.map(({ id, placement, altText, altTextJa, publicCredit }) => {
    const old = hostImageAlt(placement, before.name, before.nameEn);
    const next = hostImageAlt(placement, after.name, after.nameEn);
    const renamed = { altText: altText === old.altText ? next.altText : altText, altTextJa: altTextJa === old.altTextJa ? next.altTextJa : altTextJa };
    changed ||= renamed.altText !== altText || renamed.altTextJa !== altTextJa;
    return { id, placement, ...renamed, publicCredit };
  });
  return changed ? { version: collection.version, media } : null;
}

/** The assets to remove after a new image went in: the other placement's, so the host keeps one image. */
export const otherPlacementAssets = (collection: MediaCollection, placement: MediaPlacement): MediaAsset[] =>
  collection.assets.filter((asset) => asset.placement !== placement);

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export function base64UrlUtf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}

/* ---------- あなた (member profile) ---------- */

export const EMPTY_TEXT: MemberProfileText = { role: null, area: null, quote: null, intro: null };

export function parseMemberState(value: unknown): MemberProfileState | null {
  if (!isObject(value) || !("draft" in value) || !("publication" in value) || !("proxyPermission" in value)) return null;
  const { draft, publication, proxyPermission } = value;
  if (draft !== null && (!isObject(draft) || typeof draft.name !== "string" || !isObject(draft.ja) || typeof draft.version !== "number" || typeof draft.photoReady !== "boolean")) return null;
  if (publication !== null && (!isObject(publication) || typeof publication.id !== "string" || typeof publication.version !== "number" || typeof publication.visible !== "boolean")) return null;
  if (proxyPermission !== null && !isObject(proxyPermission)) return null;
  return value as unknown as MemberProfileState;
}

export type MemberField = "name" | "role" | "intro";
export type MemberEdit = { field: "name"; value: string } | { field: "role" | "intro"; ja: string; en: string };

/** The picture's read-aloud text follows the name (the Store speaks the same sentence on upload). */
export const memberPhotoAlt = (name: string): string => `${name}の写真`;

/**
 * The whole PUT body for one edit: everything not edited goes back as saved, so no area, quote, credit or English of another
 * field is lost. A Japanese field emptied takes its English with it (English needs its Japanese).
 */
export function memberSaveBody(draft: MemberProfileDraft | null, edit: MemberEdit, publish: boolean) {
  const name = edit.field === "name" ? normalizeProfileText(edit.value) : draft?.name ?? "";
  const ja: { -readonly [K in keyof MemberProfileText]: string | null } = { ...(draft?.ja ?? EMPTY_TEXT) };
  const en: { -readonly [K in keyof MemberProfileText]: string | null } = { ...(draft?.en ?? EMPTY_TEXT) };
  if (edit.field !== "name") {
    ja[edit.field] = orNull(edit.ja);
    en[edit.field] = ja[edit.field] ? orNull(edit.en) : null;
  }
  const photo = draft?.photo ? { assetId: draft.photo.assetId, credit: draft.photo.credit, alt: edit.field === "name" ? memberPhotoAlt(name) : draft.photo.alt } : null;
  const hasEnglish = Object.values(en).some(Boolean);
  return { name, ja, en: hasEnglish ? en : null, photo, expectedVersion: draft?.version ?? null, ...(publish ? { publish: true } : {}) };
}

/** The PUT that takes the photo off the draft (everything else as saved). */
export function memberRemovePhotoBody(draft: MemberProfileDraft) {
  return { name: draft.name, ja: draft.ja, en: draft.en, photo: null, expectedVersion: draft.version };
}

/** After an unknown result: does the draft the re-read returned hold the edit? */
export function memberMatches(state: MemberProfileState, edit: MemberEdit): boolean {
  const draft = state.draft;
  if (!draft) return false;
  if (edit.field === "name") return draft.name === normalizeProfileText(edit.value);
  const ja = orNull(edit.ja);
  return (draft.ja[edit.field] ?? null) === ja && (draft.en?.[edit.field] ?? null) === (ja ? orNull(edit.en) : null);
}

/** The member's own profile text for the dialogs and rows. */
export function memberView(state: MemberProfileState | null) {
  const draft = state?.draft ?? null;
  return {
    name: draft?.name ?? "",
    role: draft?.ja.role ?? "",
    roleEn: draft?.en?.role ?? "",
    intro: draft?.ja.intro ?? "",
    introEn: draft?.en?.intro ?? "",
    hasPhoto: Boolean(draft?.photo && draft.photoReady),
  };
}

/** What is still missing before the profile can be published, in the order the screen says it. */
export function memberMissing(state: MemberProfileState | null): string[] {
  const view = memberView(state);
  return [!view.hasPhoto && "写真", !view.name && "名前", !view.intro && "紹介文"].filter((item): item is string => item !== false);
}

/**
 * A save goes straight to the experience page only while the page already shows what this screen shows. When the office
 * changed the draft after the publication, one field's save must not publish the rest unseen: the bar asks first.
 */
export const publishesOnSave = (state: MemberProfileState): boolean =>
  state.publication !== null && state.draft?.version === state.publication.version;

/** The texts that have Japanese and no English yet. */
export function missingEnglish(draft: MemberProfileDraft): ("role" | "intro")[] {
  return (["role", "intro"] as const).filter((field) => draft.ja[field] && !draft.en?.[field]);
}

/** The texts a publish makes English for first. None when English translation cannot be used (#912): it would fail every time. */
export const englishToMake = (draft: MemberProfileDraft, canTranslate: boolean): ("role" | "intro")[] => (canTranslate ? missingEnglish(draft) : []);

/** The PUT that adds English to the draft (everything else as saved). */
export function memberEnglishBody(draft: MemberProfileDraft, english: Partial<Record<"role" | "intro", string>>) {
  return { name: draft.name, ja: draft.ja, en: { ...(draft.en ?? EMPTY_TEXT), ...english }, photo: draft.photo, expectedVersion: draft.version };
}

export type PublishBar =
  | { kind: "none" }
  | { kind: "missing"; missing: string[] }
  | { kind: "ready" }
  | { kind: "updated"; by: "ADMIN" | "MEMBER"; missing: string[] };

/** The bar at the bottom: only before the first publication, or when the draft differs from what is published. */
export function publishBar(state: MemberProfileState | null): PublishBar {
  if (!state) return { kind: "none" };
  const { draft, publication } = state;
  const missing = memberMissing(state);
  if (publication) return draft && !publishesOnSave(state) ? { kind: "updated", by: draft.updatedBy.kind, missing } : { kind: "none" };
  return missing.length ? { kind: "missing", missing } : { kind: "ready" };
}

export const missingLine = (missing: readonly string[]): string => `${missing.join("と")}を入れると公開できます。`;

/* ---------- トースト・英語 ---------- */

/** The toast after a save. A save from a published profile (or the host's own) reaches the experience page at once. */
export function savedToast(input: { live: boolean; englishMade: boolean; englishFailed: boolean }): string {
  if (input.englishFailed) return "保存しました。英語は作れませんでした";
  if (input.live) return input.englishMade ? "保存しました。英語も作り、体験ページに反映しました" : "保存しました。体験ページに反映されました";
  return input.englishMade ? "保存しました。英語も作りました" : "保存しました";
}

/** Japanese is there and English is empty: the save makes the English. */
export const needsEnglish = (ja: string, en: string): boolean => normalizeProfileText(ja).length > 0 && normalizeProfileText(en).length === 0;

/** The count line under a field: what is left, or how many are over. */
export function remainingLabel(text: string, limit: number): { text: string; over: boolean } {
  const length = [...normalizeProfileText(text)].length;
  return length > limit ? { text: `${length - limit}文字超えています`, over: true } : { text: `あと${limit - length}文字`, over: false };
}
