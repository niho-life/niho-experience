"use client";

import Image from "next/image";
import Link from "next/link";
import { HostEmptyState } from "./HostEmptyState";
import { hostActionClass } from "./host-ui";
import { HostIcon } from "./HostIcon";
import { HostNotice } from "./HostNotice";
import { HostPublishProgress, progressProductsFrom } from "./HostPublishProgress";
import { HostErrorMessage } from "./HostProviderRequired";
import { listCard, type ListTone } from "./publication-list";
import { publicationListing } from "./publication-language";
import type { Product } from "./publication-workspace-model";
import { HostPageBody, PageHead } from "./ui";

const DOT: Readonly<Record<ListTone, string>> = { live: "bg-moss", draft: "bg-muted", warn: "bg-warn", stop: "bg-danger" };

/**
 * 体験の一覧（#841、host-airy-v1 Experiences.html）。写真のカードを大きく（PC は2列、角丸 24px）。写真の上に状態を文字つきで、下に体験名と
 * 大人料金。下書きは「あと2項目で公開できます」。保存した変更がまだページに出ていない体験は「未反映の変更あり」を必ず文字で出す。
 * 主操作は「体験を作成」1つ。体験が無いときは HostEmptyState。OWNER には、公開までの道のりを一覧の下に残す（上に置くと、
 * 1403×671 で最初の2件が見えなくなる。HCD 決めごと12）。
 */
export function HostExperienceList({ products, loaded, error, pageNotice, owner, providerId, hostName, hrefFor, onCreate, onReload }: {
  products: readonly Product[];
  /** The list has been read (or failed): until then it says nothing, rather than 「まだ体験がありません」. */
  loaded: boolean;
  error: string;
  pageNotice?: string;
  owner: boolean;
  providerId: string | null;
  /** The name the host is registered under (掲載名): said on the first screen, so the host sees what was registered. */
  hostName?: string;
  hrefFor: (id: string) => string;
  onCreate: () => void;
  onReload: () => void;
}) {
  // 体験がまだ無いときは、空の画面の主ボタン「体験のページを作る」だけを葉色にする（主ボタンは1つ、#891）。
  const empty = loaded && !error && products.length === 0;
  const create = empty ? null : (
    <button type="button" aria-label="体験を作成" onClick={onCreate} className={hostActionClass("primary", { extra: "max-md:w-12 max-md:px-0" })}>
      <HostIcon name="plus" outline className="size-4" /><span className="max-md:sr-only">体験を作成</span>
    </button>
  );
  return (
    <HostPageBody width="page">
      <PageHead title="体験" dock>{create}</PageHead>
      <div className="grid gap-4 empty:hidden">
        {pageNotice ? <HostNotice tone="warn">{pageNotice}</HostNotice> : null}
        {error ? <HostNotice tone="stop" action={<button type="button" onClick={onReload} className={hostActionClass("link")}>読み込み直す</button>}><HostErrorMessage text={error} /></HostNotice> : null}
      </div>
      <section aria-label="体験の一覧" className="mt-6 md:mt-8">
        {products.length ? (
          <ul className="grid gap-x-10 gap-y-12 md:grid-cols-2 md:gap-y-14">
            {products.map((item) => {
              const card = listCard({ ...item, unitAmount: item.draft.unitAmount });
              const cover = item.media.find((asset) => asset.placement === "GALLERY" || !asset.placement);
              const japaneseOnly = item.draft.content.japaneseOnly === true && !publicationListing(item.draft.content).en;
              return (
                <li key={item.id} className="relative min-w-0">
                  <div className="relative aspect-[8/7] overflow-hidden rounded-3xl bg-sand md:aspect-[4/3]">
                    {cover
                      ? <Image src={cover.previewUrl} alt="" fill sizes="(max-width: 767px) calc(100vw - 48px), 520px" unoptimized className="object-cover" />
                      : <span className="text-meta absolute inset-0 grid place-items-center text-muted">写真はまだありません</span>}
                    <div className="absolute top-4 left-4 flex flex-col items-start gap-2">
                      <span className="text-nav inline-flex h-9 items-center gap-2 rounded-full bg-canvas px-4 whitespace-nowrap text-ink">
                        <span aria-hidden="true" className={`size-2 rounded-full ${DOT[card.tone]}`} />{card.statusLabel}
                      </span>
                      {card.unreflected ? <span className="text-nav inline-flex h-9 items-center rounded-full bg-canvas px-4 whitespace-nowrap text-warn">未反映の変更あり</span> : null}
                    </div>
                  </div>
                  <div className="mt-4 min-w-0">
                    <Link
                      href={hrefFor(item.id)}
                      lang={japaneseOnly ? "ja" : "en"}
                      className="text-heading block [overflow-wrap:anywhere] after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:rounded-3xl focus-visible:after:outline-3 focus-visible:after:outline-moss"
                    >
                      {item.draft.publicTitle || "題名なし"}
                    </Link>
                    <p className="text-meta mt-1 text-muted">{card.note}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : loaded && !error ? (
          <HostEmptyState
            title="ホストとして登録できました"
            text={`${hostName ? `「${hostName}」で登録しました。` : ""}次は、体験のページを作ります。写真と、伝えたいことがあれば始められます。`}
            action={<button type="button" onClick={onCreate} className={hostActionClass("primary")}>体験のページを作る</button>}
          />
        ) : !loaded && !error ? (
          <div role="status">
            <span className="sr-only">体験を読み込んでいます</span>
            <div aria-hidden="true" className="grid gap-x-10 gap-y-12 md:grid-cols-2 md:gap-y-14">
              {[0, 1].map((tile) => <div key={tile} className={tile ? "max-md:hidden" : ""}><div className="aspect-[8/7] rounded-3xl bg-sand motion-safe:animate-pulse md:aspect-[4/3]" /><div className="mt-4 h-5 w-3/5 rounded-full bg-sand motion-safe:animate-pulse" /></div>)}
            </div>
          </div>
        ) : null}
      </section>
      {/* Only once the list is read: before that every step would say まだ, and an owner with experiences would be told to make one. */}
      {owner && loaded && !error ? <div className="mt-16 empty:hidden"><HostPublishProgress quiet hostName={hostName ?? "このホスト"} linkProviderId={providerId} providerId={providerId} initialProducts={progressProductsFrom({ products })} /></div> : null}
    </HostPageBody>
  );
}
