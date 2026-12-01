"use client";

import { useState } from "react";
import { SellerContactDetails, type SellerContactDetailsValue } from "@/components/SellerContactDetails";
import { HostCalendarDialog } from "./HostCalendarDialog";
import { hostActionClass } from "./host-ui";
import { HostIcon } from "./HostIcon";

/** What the traveler reads under 特定商取引法に基づく表記, as the dialog shows it (also drawn alone by the public page's test). */
export function SellerDisclosurePanel({ seller }: { seller: SellerContactDetailsValue }) {
  return <div className="rounded-2xl border border-line bg-white">
    <div className="p-4 sm:p-5">
      <h3 className="text-heading">特定商取引法に基づく表記</h3>
      <SellerContactDetails seller={seller} locale="ja" preview />
    </div>
    <p className="border-t border-line px-4 py-3 text-caption text-muted sm:px-5">料金・キャンセル条件・お支払い方法は、体験ごとに自動で載ります。</p>
  </div>;
}

/**
 * 「ページを見る」(#844): the traveler's view of what is typed (the draft, as it is when this is opened) in a dialog, so the
 * 720px column of the settings frame stays one column. The real page opens from the link inside.
 */
export function HostSellerDisclosurePreview({ seller, publishedHref }: { seller: SellerContactDetailsValue; publishedHref?: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} className={hostActionClass("link")}>ページを見る</button>
    {open ? <HostCalendarDialog title="旅行者の見え方" onClose={() => setOpen(false)}>
      {publishedHref ? <a href={publishedHref} target="_blank" rel="noopener noreferrer" className="mb-2 inline-flex min-h-11 items-center gap-1 text-action-sm text-ink underline underline-offset-4">
        実際のページを見る<HostIcon name="external" className="size-3.5" outline />
      </a> : null}
      <SellerDisclosurePanel seller={seller} />
    </HostCalendarDialog> : null}
  </>;
}
