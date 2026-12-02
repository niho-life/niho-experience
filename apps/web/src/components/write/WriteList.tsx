/* eslint-disable @next/next/no-img-element -- private authenticated cover thumbnails */
"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { HostEmptyState } from "@/components/host/HostEmptyState";
import { HostIcon } from "@/components/host/HostIcon";
import { hostActionClass } from "@/components/host/host-ui";
import { HostSegmented } from "@/components/host/HostSegmented";
import type { WriteCategory, WriteGuide } from "@/lib/write/client-types";
import { ARTICLE_FILTERS, articleCardModel, articleFilterCounts, filterArticles, noMatchCopy, showArticleHosts, type ArticleCardModel, type ArticleFilter, type ArticleTone } from "./write-list-model";
import { WriteNewButton } from "./WriteNewButton";
import { WriteWorkspace, type WriteChromeProps } from "./WriteWorkspace";
import { WriterLinkInbox } from "./WriterLinkInbox";

/** 色は点だけ。状態は必ず文字でも出す（決めごと10）。 */
const TONE_DOT: Record<ArticleTone, string> = { live: "bg-moss", changed: "bg-warn", draft: "bg-line-strong", stopped: "bg-muted", ops: "bg-danger" };
const TONE_TEXT: Record<ArticleTone, string> = { live: "text-muted", changed: "text-warn", draft: "text-muted", stopped: "text-muted", ops: "text-danger" };

function ArticleCard({ card, href }: { readonly card: ArticleCardModel; readonly href: string }) {
  return (
    <Link href={href} className="write-card group flex flex-col gap-4 rounded-[20px]">
      <span className="write-card-photo block overflow-hidden rounded-[20px] bg-sand">
        {card.coverAssetId
          ? <img src={`/write/api/guides/${encodeURIComponent(card.id)}/media/${encodeURIComponent(card.coverAssetId)}`} alt="" loading="lazy" className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.02]" />
          : <span aria-hidden="true" className="text-meta flex size-full flex-col items-center justify-center gap-3 p-6 text-center text-muted"><HostIcon name="article" outline className="size-9" /><span className="line-clamp-2 [overflow-wrap:anywhere]">{card.category}</span></span>}
      </span>
      <span className="flex min-w-0 flex-col gap-2">
        <span lang={card.titleLang} className="text-heading line-clamp-2 [overflow-wrap:anywhere]">{card.title}</span>
        <span className={`text-nav flex items-start gap-2 ${TONE_TEXT[card.status.tone]}`}>
          <span aria-hidden="true" className={`mt-[6px] size-2 shrink-0 rounded-full ${TONE_DOT[card.status.tone]}`} />
          <span className="min-w-0 [overflow-wrap:anywhere]">{card.status.text}{card.updated ? <> ・ <span className="whitespace-nowrap">{card.updated}</span></> : null}</span>
        </span>
        <span className="text-meta flex flex-wrap items-center gap-x-3 gap-y-1 text-muted">
          <span lang={card.language.language} className="text-caption shrink-0 rounded-full border border-line-strong px-2.5 py-px">{card.language.name}</span>
          {card.pair ? <span className="text-caption shrink-0">対：<span lang={card.pair.language}>{card.pair.name}</span></span> : null}
          {(card.coverAssetId ? [card.category, ...card.details] : card.details).length
            ? <span className="min-w-0 [overflow-wrap:anywhere]">{(card.coverAssetId ? [card.category, ...card.details] : card.details).join(" ・ ")}</span>
            : null}
        </span>
      </span>
    </Link>
  );
}

export function WriteList({ chrome, articles, categories, experience, newPath = "/write/new" }: {
  readonly chrome: WriteChromeProps;
  readonly articles: readonly WriteGuide[];
  readonly categories: readonly WriteCategory[];
  readonly experience: string | null;
  /** 「新しい記事」の行き先（`/write/new`）。 */
  readonly newPath?: string;
}) {
  const [filter, setFilter] = useState<ArticleFilter>("ALL");
  const [query, setQuery] = useState("");
  const visible = filterArticles(articles, filter, query);
  const counts = useMemo(() => articleFilterCounts(articles), [articles]);
  const showHost = showArticleHosts(articles, chrome.providers);
  const returnPath = experience ? `/write?experience=${encodeURIComponent(experience)}` : "/write";
  const experienceQuery = experience ? `?experience=${encodeURIComponent(experience)}` : "";
  const now = useMemo(() => new Date(), []);
  return <WriteWorkspace chrome={chrome} writePath={returnPath}>
    <main id="main" className="write-list-page mx-auto w-full max-w-[1120px] px-5 pt-10 pb-24 md:px-10 md:pt-12">
      <header className="write-page-head mb-8 flex flex-wrap items-center gap-x-6 gap-y-4 md:mb-10">
        <h1 className="text-title min-w-0 flex-1 xl:flex-none">記事</h1>
        <WriteNewButton providers={chrome.providers} writerStatus={chrome.writerStatus ?? "disabled"} experience={experience} newPath={newPath} triggerClassName={articles.length ? "xl:order-3" : "xl:order-3 xl:ml-auto"} />
        {articles.length ? (
          <div className="order-3 flex w-full min-w-0 flex-wrap items-center gap-x-5 gap-y-4 xl:order-2 xl:w-auto xl:flex-1 xl:justify-end">
            <label className="flex h-12 w-full min-w-0 items-center gap-3 rounded-full border border-line-strong bg-canvas px-5 focus-within:outline focus-within:outline-3 focus-within:outline-moss sm:w-auto">
              <HostIcon name="search" className="size-[18px] shrink-0 text-muted" />
              <span className="sr-only">題名・URLで検索</span>
              <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="題名・URLで検索" className="text-body min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted sm:w-40 sm:flex-none" />
            </label>
            <HostSegmented label="状態で絞り込む" current={filter} onSelect={(key) => setFilter(key as ArticleFilter)} items={ARTICLE_FILTERS.map((item) => ({ key: item.key, label: item.label, count: counts[item.key] }))} />
          </div>
        ) : null}
      </header>
      {chrome.writerStatus === "authorized" ? <WriterLinkInbox /> : null}
      {articles.length ? <>
        <p className="sr-only" role="status">{visible.length}件</p>
        {visible.length
          ? <ul className="write-card-grid grid gap-x-10 gap-y-14">
              {visible.map((guide) => <li key={guide.id} className="min-w-0"><ArticleCard card={articleCardModel(guide, { providers: chrome.providers, categories, showHost, now })} href={`/write/${encodeURIComponent(guide.id)}${experienceQuery}`} /></li>)}
            </ul>
          : <HostEmptyState {...noMatchCopy(query, filter)} action={<button type="button" className={hostActionClass("outline")} onClick={() => { setQuery(""); setFilter("ALL"); }}>すべての記事を見る</button>} />}
      </> : <section className="write-empty">
        <HostEmptyState title="最初の記事を書きましょう" text="「新しい記事」を押すと、すぐ書けます。公開するまで旅行者には見えません。" />
        <ol className="write-steps mx-auto mt-2 grid max-w-[640px] grid-cols-2 gap-3 sm:grid-cols-4">
          {["下書きを作る", "本文を書く", "公開前チェック", "公開"].map((step, index) => <li key={step} className="text-meta flex items-center gap-3 rounded-2xl bg-sand px-4 py-3"><span aria-hidden="true" className="text-nav grid size-6 shrink-0 place-items-center rounded-full bg-leaf">{index + 1}</span>{step}</li>)}
        </ol>
      </section>}
    </main>
  </WriteWorkspace>;
}
