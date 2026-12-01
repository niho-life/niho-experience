import { HOST_HOME_PATH } from "@/lib/host/routes";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { WriteEditor } from "@/components/write/WriteEditor";
import { markdownToWriteDocument, UnsupportedWriteContentError } from "@/lib/write/document";
import { writerProducts } from "@/lib/write/article-products";
import { loadWritePageAccess } from "@/lib/write/page-access";
import { privateGuideArticle, validArticleId, writeApiError } from "@/lib/write/server";
import { writeChrome } from "../chrome";

export const metadata: Metadata = { title: "記事を編集" };

async function readArticle(context: Awaited<ReturnType<typeof loadWritePageAccess>>, articleId: string) {
  if (!context.ok) return { ok: false as const, status: 503 };
  try {
    const article = await context.context.repository.getArticle(context.context.actorId, articleId);
    const [categories, assets, products] = await Promise.allSettled([
      context.context.repository.listActiveCategories(),
      context.context.repository.listReadyMediaAssets(context.context.actorId, articleId),
      article.subject.kind === "PROVIDER"
        ? context.context.products.listProducts({ providerId: article.subject.providerId, actorId: context.context.actorId })
        : writerProducts(context.context.actorId),
    ]);
    return {
      ok: true as const,
      article,
      categories: categories.status === "fulfilled" ? categories.value : [],
      assets: assets.status === "fulfilled" ? assets.value : [],
      products: products.status === "fulfilled" ? products.value : [],
      categoriesAvailable: categories.status === "fulfilled",
      assetsAvailable: assets.status === "fulfilled",
      productsAvailable: products.status === "fulfilled",
    };
  }
  catch (error) { return { ok: false as const, status: writeApiError(error).status }; }
}

export default async function WriteArticlePage({ params }: { readonly params: Promise<{ readonly articleId: string }> }) {
  const { articleId } = await params;
  if (!validArticleId(articleId)) notFound();
  const path = `/write/${encodeURIComponent(articleId)}`;
  const access = await loadWritePageAccess(path);
  if (!access.ok) return <main id="main" className="write-state"><h1>記事を編集</h1><p>{access.reason === "forbidden" ? "現在の記事ライター権限、またはこの記事を編集できるホストのオーナー権限がありません。保存済み下書きは残っています。" : access.reason === "preparing" ? "記事の機能は、まだ使えません。準備が整うまで、保存や公開は受け付けません。保存済み下書きは残っています。" : "記事の権限を確認できません。保存済み下書きは残っています。時間をおいてお試しください。"}</p><Link href={HOST_HOME_PATH}>ホスト画面へ戻る</Link></main>;
  const loaded = await readArticle(access, articleId);
  if (!loaded.ok && loaded.status === 404) notFound();
  if (!loaded.ok) return <main id="main" className="mx-auto max-w-3xl px-4 py-12"><h1 className="text-title">記事を編集</h1><p className="mt-4">記事を読み込めません。</p></main>;
  let initialDocument = null;
  try { initialDocument = markdownToWriteDocument(loaded.article.content.markdown); }
  catch (error) { if (!(error instanceof UnsupportedWriteContentError)) throw error; }
  return <WriteEditor
    guide={privateGuideArticle(loaded.article)}
    categories={loaded.categories}
    assets={loaded.assets}
    products={loaded.products.filter((product) => product.status === "PUBLISHED").map((product) => ({ id: product.id, providerId: product.providerId, slug: product.slug, title: product.publicTitle }))}
    initialDocument={initialDocument}
    chrome={writeChrome(access.context)}
    categoriesAvailable={loaded.categoriesAvailable}
    assetsAvailable={loaded.assetsAvailable}
    productsAvailable={loaded.productsAvailable}
  />;
}
