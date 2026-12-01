import type { WriteDraft, WriteGuide } from "@/lib/write/client-types";
import { guideLanguage, writeLanguageLocked } from "@/lib/write/language";

/** 別の画面の変更と競合したあと、自分の入力で置き換えるときに、最新の記事に合わせて直す項目。 */
export interface DraftOnLatest {
  readonly draft: WriteDraft;
  /** 最新に合わせた項目の名前。確認の文に出す（例：「記事のURL」）。 */
  readonly adopted: readonly string[];
}

/**
 * 「自分の入力を残す」で保存する下書き（#870）。公開後に変えられない項目は、最新の値を使い、ほかはこのタブの入力のまま。
 * 公開後は記事のURLと言語を変えられない（store の `saveDraft` が 409 で断る。画面でも、下書きでなくなると読み取り専用・切替なし）。
 * 別のタブが URL や言語を変えて初回公開したあとに、古い値のまま保存し直すと、何度選んでも競合が解けない。
 */
export function draftOnLatest(draft: WriteDraft, latest: Pick<WriteGuide, "slug" | "status" | "content">): DraftOnLatest {
  let next = draft;
  const adopted: string[] = [];
  if (latest.status !== "DRAFT" && draft.slug !== latest.slug) { next = { ...next, slug: latest.slug }; adopted.push("記事のURL"); }
  if (writeLanguageLocked(latest) && draft.content.language !== guideLanguage(latest)) {
    next = { ...next, content: { ...next.content, language: guideLanguage(latest) } };
    adopted.push("記事の言語");
  }
  return { draft: next, adopted };
}
