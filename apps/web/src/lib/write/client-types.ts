export type WriteGuideStatus = "DRAFT" | "PUBLISHED" | "STOPPED" | "OPS_STOPPED";
export type WriteVisibility = "PUBLIC" | "UNLISTED";

export type WriteAuthor = { readonly name: string; readonly role: string; readonly bio: string };
export type WriteCover = { readonly assetId: string; readonly alt: string; readonly credit: string; readonly webConfirmed: boolean };
export type WriteProductLink = { readonly providerId: string; readonly productId: string };

export type WriteGuide = {
  readonly id: string;
  readonly slug: string;
  readonly subject: { readonly kind: "WRITER" } | { readonly kind: "PROVIDER"; readonly providerId: string };
  readonly title: string;
  readonly description: string;
  readonly categorySlug?: string;
  readonly content: { readonly markdown: string; readonly language?: "en" | "ja"; readonly author?: WriteAuthor; readonly checkedOn?: string };
  readonly cover?: WriteCover;
  readonly draftProductLinks: readonly WriteProductLink[];
  readonly pair?: {
    readonly otherArticleId: string;
    readonly otherLanguage: "en" | "ja";
    readonly otherStatus: WriteGuideStatus;
    readonly otherTitle: string;
    readonly translatedFromOther: boolean;
    readonly sourceChangedAtUtc?: string;
  };
  readonly status: WriteGuideStatus;
  readonly opsStopReason?: string;
  readonly opsStopContact?: string;
  readonly revision: number;
  readonly currentPublication?: {
    readonly id: number;
    readonly number: number;
    readonly sourceRevision: number;
    readonly visibility: WriteVisibility;
    readonly publishedAtUtc: string;
  };
  readonly createdAtUtc: string;
  readonly updatedAtUtc: string;
};

export type WriteDraft = {
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  readonly categorySlug?: string;
  readonly content: { readonly markdown: string; readonly language: "en" | "ja"; readonly author?: WriteAuthor; readonly checkedOn?: string };
  readonly cover: WriteCover | null;
  readonly draftProductLinks: readonly WriteProductLink[];
};

export type WriteCategory = { readonly slug: string; readonly labelEn: string; readonly labelJa: string; readonly displayOrder: number };
export type WriteProductChoice = { readonly id: string; readonly providerId: string; readonly slug: string; readonly title: string };
export type WriteMediaAsset = { readonly id: string; readonly width: number; readonly height: number; readonly publicCredit?: string; readonly webConfirmed: boolean; readonly previewUrl?: string };
export type WriteProviderChoice = { readonly id: string; readonly displayName: string };
export type WriteWriterStatus = "disabled" | "authorized" | "revoked" | "unavailable";

export function hasSavedChangesSincePublication(guide: Pick<WriteGuide, "revision" | "currentPublication">): boolean {
  return guide.currentPublication !== undefined && guide.revision > guide.currentPublication.sourceRevision + 1;
}

/**
 * 記事の状態の言葉（#922）。編集画面の帯・一覧のカード・公開の選択肢が、同じ言葉を使う。
 * 下書き／公開中／URL を知っている人だけ／停止中／運営により停止、と、公開していない変更があるとき「まだ公開していない変更があります」。
 */
export const WRITE_STATE_WORDS = {
  draft: "下書き",
  published: "公開中",
  unlisted: "URL を知っている人だけ",
  stopped: "停止中",
  opsStopped: "運営により停止",
  unpublishedChanges: "まだ公開していない変更があります",
} as const;

export function writeStatusLabel(guide: Pick<WriteGuide, "status" | "currentPublication" | "revision">): string {
  if (guide.status === "OPS_STOPPED") return WRITE_STATE_WORDS.opsStopped;
  if (guide.status === "STOPPED") return WRITE_STATE_WORDS.stopped;
  if (guide.status === "DRAFT") return WRITE_STATE_WORDS.draft;
  const visibility = guide.currentPublication?.visibility === "UNLISTED" ? WRITE_STATE_WORDS.unlisted : WRITE_STATE_WORDS.published;
  return hasSavedChangesSincePublication(guide) ? `${visibility}・${WRITE_STATE_WORDS.unpublishedChanges}` : visibility;
}
