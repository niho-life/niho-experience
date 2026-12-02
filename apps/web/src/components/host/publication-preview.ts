import { SITE_PUBLICATION_EDIT_TARGETS, type SitePublicationEditTargets } from "@/components/pages/SitePublicationView";
import { EDITOR_ITEMS, type EditorItem } from "./publication-editor-items";

/*
 * 編集の右に出す、旅行者が見るページ（#840）の言葉と、押すと開く項目。純粋な関数なので、単体で確かめられる。
 */

export type PreviewSource = "published" | "draft";

export const PREVIEW_TEXT = {
  published: "公開中のページ",
  draft: "下書きの見え方",
  pending: "保存した変更は、まだページに出ていません",
  loading: "ページを読み込んでいます…",
  failed: "ページを読み込めませんでした。編集は続けられます。",
  reload: "読み込み直す",
  noLanguage: "この言語のページはまだありません",
  noDraft: "保存した下書きが足りず、まだページの形にできません",
  noPage: "公開中のページはありません",
} as const;

/** What can be shown: the public page while there is one (first), and the saved draft always. */
export function previewSources(published: boolean): readonly PreviewSource[] {
  return published ? ["published", "draft"] : ["draft"];
}

/**
 * The page's parts that open an item of the list on the left, named 「◯◯を編集」. Only the items this experience has (`available`): the others
 * are not offered. Every part of the page maps to the item of the same name.
 */
export function previewEditTargets(available: ReadonlySet<EditorItem>, open: (item: EditorItem) => void): SitePublicationEditTargets {
  return Object.fromEntries(SITE_PUBLICATION_EDIT_TARGETS.flatMap((target) => {
    const item = target as EditorItem;
    return available.has(item) && EDITOR_ITEMS[item] ? [[target, { label: `${EDITOR_ITEMS[item].label}を編集`, onEdit: () => open(item) }]] : [];
  })) as SitePublicationEditTargets;
}
