import { HOST_HOME_PATH } from "@/lib/host/routes";
import type { Metadata } from "next";
import Link from "next/link";
import { WriteNewArticle } from "@/components/write/WriteNewArticle";
import { productChoicesFor, providerOfExperience } from "@/lib/write/article-products";
import { lastWrittenLanguage } from "@/lib/write/language";
import { chooseNewSubject } from "@/lib/write/new-article";
import { loadWritePageAccess, writeNewQuery } from "@/lib/write/page-access";
import { privateGuideArticle } from "@/lib/write/server";
import { writeChrome } from "../chrome";

export const metadata: Metadata = { title: "新しい記事" };

export default async function WriteNewPage({ searchParams }: { readonly searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = writeNewQuery(await searchParams);
  if (!query.ok) return <main id="main" className="mx-auto max-w-3xl px-4 py-12"><h1 className="text-title">新しい記事</h1><p className="mt-4">URL の指定が正しくありません。記事は作成されていません。</p></main>;
  const { experience, as } = query;
  const search = new URLSearchParams([...(experience ? [["experience", experience]] : []), ...(as ? [["as", as]] : [])]).toString();
  const access = await loadWritePageAccess(search ? `/write/new?${search}` : "/write/new");
  if (!access.ok) return <main id="main" className="write-state"><h1>新しい記事</h1><p>{access.reason === "forbidden" ? "現在の記事ライター権限、または記事を書けるホストのオーナー権限がありません。" : access.reason === "preparing" ? "記事機能を準備中です。公開サイトの切替が完了するまで、下書きは作成されません。" : "記事の権限を確認できません。入力は変更されていません。"}</p><Link href={HOST_HOME_PATH}>ホスト画面へ戻る</Link></main>;
  const context = access.context;
  const listPath = experience ? `/write?experience=${encodeURIComponent(experience)}` : "/write";

  // 直前に書いた記事（名義と言語の初期値）。読めなくても、書き始められる（日本語で、ホストの先頭の名義から）。
  let articles: ReturnType<typeof privateGuideArticle>[] = [];
  try { articles = (await context.repository.listArticles(context.actorId)).map(privateGuideArticle); } catch { /* 初期値が既定になるだけ */ }
  const recent = articles.reduce<(typeof articles)[number] | null>((latest, article) => !latest || article.updatedAtUtc > latest.updatedAtUtc ? article : latest, null);
  const subject = chooseNewSubject({
    writer: context.writerStatus === "authorized",
    hostIds: context.ownerProviders.map((host) => host.id),
    as,
    experienceOwner: as === null && experience !== null ? await providerOfExperience(context, experience) : null,
    recent: recent?.subject ?? null,
  });
  if (!subject) return <main id="main" className="write-state"><h1>新しい記事</h1><p>この名義では、記事を書けません。記事は作成されていません。</p><Link href={listPath}>記事の一覧へ戻る</Link></main>;

  const [categories, products] = await Promise.allSettled([context.repository.listActiveCategories(), productChoicesFor(context, subject)]);
  return <WriteNewArticle
    // 名義・体験が替わる移動（戻る・進む、別の名義の「新しい記事」）では、画面ごと作り直す：前の画面の記事 ID・名義を持ち越さない。
    key={`${subject.kind === "PROVIDER" ? subject.providerId : "writer"}:${experience ?? ""}`}
    chrome={writeChrome(context)}
    subject={subject}
    language={lastWrittenLanguage(articles, subject)}
    categories={categories.status === "fulfilled" ? categories.value : []}
    products={products.status === "fulfilled" ? products.value : []}
    experience={experience}
    categoriesAvailable={categories.status === "fulfilled"}
    productsAvailable={products.status === "fulfilled"}
  />;
}
