import type { GuideArticleRecord, GuideDraftCover, GuideMediaAssetSummary } from "@niho-experience/experience-store";
import type { WriteContext } from "./server";

/*
 * 記事の写真は、選ぶだけで使える（#926、オーナー決定 2026-12-02「本人が自分の責任で写真を選択して掲載する」）。上げた写真の許諾（だれが・いつ）と
 * クレジットの値は、サーバーが上げた時に自動で記録する。公開の条件（許諾の記録・クレジットの値）はそのままで、画面から入力を求めないだけ。
 *
 * - クレジット（`guide_media_assets.public_credit`、1〜300 字）は、記事の著者の名前、無ければホストの名前、それも無ければ `PHOTO_CREDIT_FALLBACK`。
 *   公開ページには出さない（#926）。記録には残る。
 * - 許諾の記録 `web_confirmed_at`・`web_confirmed_by_actor_id` は、写真を上げた人（運営の CLI なら運営）の ID と、そのときの時刻（store が入れる）。
 */

/** 著者もホストの名前も無いときのクレジット。 */
export const PHOTO_CREDIT_FALLBACK = "NIHO Travel";
const CREDIT_MAX = 300;

/** 1〜300 字の、制御文字を含まない1行。空になるなら空文字（使えない）。長いときは文字（サロゲートペアを割らない）で切る。 */
function cleanCredit(value: unknown): string {
  if (typeof value !== "string") return "";
  const line = value.replace(/[\p{Cc}\u2028\u2029]/gu, " ").replace(/\s+/g, " ").trim();
  return Array.from(line).slice(0, CREDIT_MAX).join("").trim();
}

/** 先に見つかった、使える名前。どれも使えなければ `PHOTO_CREDIT_FALLBACK`。 */
export function photoCreditText(...names: readonly unknown[]): string {
  for (const name of names) {
    const clean = cleanCredit(name);
    if (clean !== "") return clean;
  }
  return PHOTO_CREDIT_FALLBACK;
}

/** この記事の写真のクレジット：著者の名前（`authorName` は、いま保存しようとしている下書きの著者）、無ければこのホストの名前。 */
export function autoPhotoCredit(
  context: Pick<WriteContext, "ownerProviders">,
  article: Pick<GuideArticleRecord, "subject" | "content">,
  authorName?: string,
): string {
  const providerId = article.subject.kind === "PROVIDER" ? article.subject.providerId : undefined;
  const host = providerId === undefined ? undefined : context.ownerProviders.find((provider) => provider.id === providerId)?.displayName;
  return photoCreditText(authorName, article.content.author?.name, host);
}

/**
 * 保存するカバーに、上げた写真の記録（クレジット・許諾）を入れる。画面が `credit`・`webConfirmed` を送らなくても、古い画面が送ってきても、
 * 記録にあるクレジットと許諾が入る。記録がまだ無い写真（許諾の記録が無い）は、ここで自動の記録を作る。上げた写真が見つからなければ、
 * そのまま返す（store が、いまの条件で受けるか決める）。
 */
export async function coverFromPhotoRecord(
  context: WriteContext,
  articleId: string,
  cover: GuideDraftCover,
  authorName?: string,
): Promise<GuideDraftCover> {
  const assets = await context.repository.listReadyMediaAssets(context.actorId, articleId);
  const asset = assets.find((candidate) => candidate.id.toLowerCase() === cover.assetId.toLowerCase());
  if (asset === undefined) return cover;
  let record: GuideMediaAssetSummary = asset;
  if (!asset.webConfirmed || asset.publicCredit === undefined) {
    const article = await context.repository.getArticle(context.actorId, articleId);
    record = await context.repository.confirmMediaAssetWebRights(context.actorId, articleId, asset.id, autoPhotoCredit(context, article, authorName));
  }
  return { assetId: cover.assetId, alt: cover.alt, credit: record.publicCredit ?? cover.credit, webConfirmed: true };
}
