import { HOST_HOME_PATH } from "@/lib/host/routes";
import Link from "next/link";
import type { Metadata } from "next";
import { WriteList } from "@/components/write/WriteList";
import { loadWritePageAccess, writeExperienceQuery } from "@/lib/write/page-access";
import { privateGuideArticle } from "@/lib/write/server";
import { writeChrome } from "./chrome";

export const metadata: Metadata = { title: "記事" };

/** 読み込めないときは、隠さず「もう一度読み込む」を出す（#845、決めごと8）。 */
function State({ message, retry }: { readonly message: string; readonly retry?: string }) {
  return <main id="main" className="write-state"><h1>記事を書く</h1><p>{message}</p>{retry ? <a href={retry}>もう一度読み込む</a> : null}<Link href={HOST_HOME_PATH}>ホスト画面へ戻る</Link></main>;
}

export default async function WriteIndexPage({ searchParams }: { readonly searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = writeExperienceQuery(await searchParams);
  if (!query.ok) return <State message="URL の体験指定が正しくありません。" />;
  const returnPath = query.experience ? `/write?experience=${encodeURIComponent(query.experience)}` : "/write";
  const access = await loadWritePageAccess(returnPath);
  if (!access.ok) return <State message={access.reason === "forbidden" ? "現在の記事ライター権限、または記事を書けるホストのオーナー権限がありません。招待・権限の状態を確認してください。" : access.reason === "preparing" ? "記事の機能は、まだ使えません。準備が整うまで、保存や公開は受け付けません。" : "記事の権限を確認できません。入力や下書きは変更されていません。時間をおいてお試しください。"} retry={access.reason === "unavailable" ? returnPath : undefined} />;
  let guides: ReturnType<typeof privateGuideArticle>[] | null = null;
  let categories: Awaited<ReturnType<typeof access.context.repository.listActiveCategories>> = [];
  try {
    guides = (await access.context.repository.listArticles(access.context.actorId)).map(privateGuideArticle);
  } catch { return <State message="記事を読み込めません。時間をおいてお試しください。" retry={returnPath} />; }
  try { categories = await access.context.repository.listActiveCategories(); } catch { /* category labels are optional list chrome */ }
  return <WriteList chrome={writeChrome(access.context)} articles={guides ?? []} categories={categories} experience={query.experience} />;
}
