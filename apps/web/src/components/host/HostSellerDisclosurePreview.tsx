import { SellerContactDetails, type SellerContactDetailsValue } from "@/components/SellerContactDetails";
import { HostIcon } from "./HostIcon";

export function HostSellerDisclosurePreview({ seller, publishedHref }: { seller: SellerContactDetailsValue; publishedHref?: string }) {
  const panel = <div className="rounded-2xl border border-line bg-white">
    <div className="p-4 sm:p-5">
      <h2 className="text-heading">特定商取引法に基づく表記</h2>
      <SellerContactDetails seller={seller} locale="ja" preview />
    </div>
    <p className="border-t border-line px-4 py-3 text-caption text-muted sm:px-5">料金・キャンセル条件・お支払い方法は、体験ごとに自動で載ります。</p>
  </div>;
  const link = publishedHref ? <a href={publishedHref} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 text-action-sm text-ink underline underline-offset-4">
    実際のページを見る<HostIcon name="external" className="size-3.5" outline />
  </a> : null;
  return <>
    <details className="group rounded-2xl border border-line lg:hidden">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 text-label [&::-webkit-details-marker]:hidden">
        旅行者の見え方<HostIcon name="chevronDown" className="size-4 group-open:rotate-180" />
      </summary>
      <div className="px-3 pb-3">{link}{panel}</div>
    </details>
    <aside aria-label="旅行者の見え方" className="sticky top-[calc(var(--host-top,0px)+1.5rem)] hidden min-w-0 self-start lg:block">
      <div className="mb-2 flex min-h-11 flex-wrap items-center justify-between gap-x-3">
        <p className="text-meta text-muted">旅行者の見え方</p>
        {link}
      </div>
      {panel}
    </aside>
  </>;
}
