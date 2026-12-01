import NextImage from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GuideBody } from "@/components/GuideBody";
import { SiteLocaleProvider } from "@/components/SiteLocale";
import { Notice } from "@/components/ui";
import { parseGuideMarkdown } from "@/lib/guide-markdown";
import { guideText } from "@/lib/guide-text";
import { JA_STATIC_COPY_V1 } from "@/lib/ja-static-copy";
import { guideOutline } from "@/lib/guides";
import { loadWritePageAccess } from "@/lib/write/page-access";
import { validArticleId, writeApiError, type WriteContext } from "@/lib/write/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const metadata: Metadata = {
  title: "保存済み下書きのプレビュー",
  referrer: "no-referrer",
  robots: { index: false, follow: false, noarchive: true, nocache: true },
};

async function readPreview(context: WriteContext, articleId: string) {
  try {
    const [article, assets, categories] = await Promise.all([
      context.repository.getArticle(context.actorId, articleId),
      context.repository.listReadyMediaAssets(context.actorId, articleId),
      context.repository.listActiveCategories(),
    ]);
    return { ok: true as const, article, assets, categories };
  } catch (error) {
    return { ok: false as const, status: writeApiError(error).status };
  }
}

function previewBlocks(markdown: string) {
  if (!markdown.trim()) return null;
  try { return parseGuideMarkdown(markdown); }
  catch { return null; }
}

/** The screen's own words are Japanese (the writer's), so the notice says ご注意, not "Heads up" (#922). */
function WritePreviewNotice({ title }: { title: string }) {
  return <SiteLocaleProvider locale="ja" values={JA_STATIC_COPY_V1}><main id="main" className="mx-auto max-w-[46rem] px-4 py-12"><Notice tone="warn" title={title} /></main></SiteLocaleProvider>;
}

export default async function WritePreviewPage({ params }: { readonly params: Promise<{ readonly articleId: string }> }) {
  const { articleId } = await params;
  if (!validArticleId(articleId)) notFound();
  const editPath = `/write/${encodeURIComponent(articleId)}`;
  const access = await loadWritePageAccess(`${editPath}/preview`);
  if (!access.ok) return <WritePreviewNotice title={access.reason === "forbidden" ? "プレビューする OWNER 権限がありません" : "プレビューを読み込めません"} />;
  const loaded = await readPreview(access.context, articleId);
  if (!loaded.ok && loaded.status === 404) notFound();
  if (!loaded.ok) return <WritePreviewNotice title="プレビューを読み込めません" />;
  const { article, assets, categories } = loaded;
  const media = new Map(assets.map((asset) => [asset.id.toLowerCase(), asset]));
  const blocks = previewBlocks(article.content.markdown);
  const missingFigure = blocks?.some((block) => block.type === "figure" && block.assetId && !media.has(block.assetId.toLowerCase())) ?? false;
  const outline = blocks ? guideOutline(blocks) : [];
  // 記事は書かれた言語で見せる（公開ページと同じ言葉、#922）。日本語の記事なら、カテゴリー名も「この記事を書いた人」も日本語。
  const language = article.content.language === "ja" ? "ja" as const : "en" as const;
  const text = guideText(language);
  const matched = categories.find((candidate) => candidate.slug === article.categorySlug);
  const category = (language === "ja" ? matched?.labelJa : matched?.labelEn) ?? text.draftPreview;
  const author = article.content.author;
  const coverAsset = article.cover ? media.get(article.cover.assetId.toLowerCase()) : undefined;
  const coverUrl = coverAsset ? `/write/api/guides/${encodeURIComponent(article.id)}/media/${encodeURIComponent(coverAsset.id)}` : null;

  return (
    <SiteLocaleProvider locale="ja" values={JA_STATIC_COPY_V1}>
    <main id="main" className="container-page pt-6 sm:pt-9">
      <article lang={language} className="mx-auto max-w-[46rem]">
        <div lang="ja" className="mb-5"><Notice tone="warn" title="保存済み下書きのプレビュー · 非公開" /></div>
        <nav lang="ja" aria-label="プレビュー操作" className="flex items-center justify-between gap-4 text-nav"><span>{category}</span><Link href={editPath} className="underline text-action">編集画面へ戻る</Link></nav>
        <header className="pt-5">
          <p className="eyebrow">{category}</p>
          <h1 className="mt-1.5 text-display">{article.title || "無題の記事"}</h1>
          <p className="mt-4 text-muted text-meta">{author ? <><b className="text-ink text-label">{author.name}</b>{author.role ? language === "ja" ? `（${author.role}）` : ` · ${author.role}` : null}</> : <span lang="ja">著者未設定</span>}</p>
        </header>
        {coverUrl && coverAsset ? <figure className="mt-7"><NextImage src={coverUrl} alt={article.cover?.alt ?? ""} width={coverAsset.width} height={coverAsset.height} priority unoptimized className="h-auto w-full rounded-[var(--radius-card)] bg-sand" />{article.cover?.credit ? <figcaption className="mt-2 text-muted text-meta">{article.cover.credit}</figcaption> : null}</figure> : null}
        {article.description ? <p className="mt-6 text-muted text-heading">{article.description}</p> : null}
        <div className="pt-8">
          {blocks && !missingFigure ? (
            <GuideBody
              blocks={blocks}
              outline={outline}
              figureSrc={(figure) => figure.assetId ? `/write/api/guides/${encodeURIComponent(article.id)}/media/${encodeURIComponent(figure.assetId)}` : null}
              figureCredit={(assetId) => media.get(assetId.toLowerCase())?.publicCredit}
            />
          ) : <div lang="ja"><Notice tone="warn" title={missingFigure ? "利用できない本文写真があります" : "本文をまだプレビューできません"} /></div>}
        </div>
        {author ? <section aria-labelledby="writer-preview-author" className="mt-14 border-t border-line pt-6"><h2 id="writer-preview-author" className="font-sans text-section">{text.articleAboutAuthor}</h2><p className="mt-2 text-muted text-meta"><b className="text-ink text-label">{author.name}</b>{author.bio ? <>{language === "ja" ? "・" : " · "}{author.bio}</> : null}</p></section> : null}
      </article>
    </main>
    </SiteLocaleProvider>
  );
}
