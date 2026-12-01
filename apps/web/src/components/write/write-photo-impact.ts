import type { WriteCover } from "@/lib/write/client-types";

/** 写真の掲載権利を取り消すと何が起きるか（#870）。確認の画面に「どの写真が、どこで使われているか」を出すための判定。 */
export interface PhotoImpact {
  /** カバー写真に使っているか。 */
  readonly cover: boolean;
  /** 本文の中の写真の数。 */
  readonly body: number;
  /** 記事が公開中か。公開中なら、取り消しは公開中の記事にも直ちに及ぶ。 */
  readonly published: boolean;
}

/** 本文（Markdown）の中で、この写真を置いた行の数。`![alt](niho-guide-asset:…)` の1行が1か所。 */
export function figureCount(markdown: string, assetId: string): number {
  const uri = `niho-guide-asset:${assetId.toLowerCase()}`;
  return markdown.split("\n").filter((line) => {
    const trimmed = line.trim();
    return trimmed.startsWith("![") && trimmed.toLowerCase().includes(uri);
  }).length;
}

export function photoImpact(input: { readonly markdown: string; readonly cover: Pick<WriteCover, "assetId"> | null | undefined; readonly assetId: string; readonly published: boolean }): PhotoImpact {
  return {
    cover: input.cover?.assetId.toLowerCase() === input.assetId.toLowerCase(),
    body: figureCount(input.markdown, input.assetId),
    published: input.published,
  };
}

/** 画面に出す文。使われている場所は分かる範囲で言う（ほかの記事で使われているかは、写真が記事ごとなので無い）。 */
export function photoImpactLines(impact: PhotoImpact): readonly string[] {
  const places = [impact.cover ? "カバー写真" : null, impact.body > 0 ? `本文の写真 ${impact.body}か所` : null].filter((item): item is string => item !== null);
  return [
    places.length ? `使われている場所：${places.join("・")}` : "この記事では、いまは使われていません。",
    ...(impact.published ? ["公開中の記事からも、直ちに外れます。"] : []),
    "元に戻すには、写真を追加し直して、掲載許諾をもう一度確認します。",
  ];
}
