"use client";

import { useState } from "react";
import { providerBookingLink } from "@/lib/provider-booking-link";

/** 公開メニューの下の行（予約リンクをコピー・自分のサイトに貼る）の形。同じ高さ・同じ余白・同じ向きで並べる（#867）。 */
export const HOST_MENU_ROW = "text-action-sm flex min-h-11 w-full items-center rounded-xl px-3 text-left text-ink hover:bg-sand focus-visible:outline-2 focus-visible:outline-moss";

/**
 * 予約リンクをコピー (#751): this experience's public page with the provider/referral mark. Nothing is stored or issued.
 */
export function HostBookingLinkCopy({ slug, origin, japaneseOnly = false }: { slug: string; origin: string; japaneseOnly?: boolean }) {
  const [state, setState] = useState<{ tone: "ok" | "alert"; text: string; link?: string } | null>(null);
  const link = providerBookingLink({ origin, slug, japaneseOnly });
  if (!link) return null;

  async function copy() {
    setState(null);
    try {
      await navigator.clipboard.writeText(link!);
      setState({ tone: "ok", text: "予約リンクをコピーしました。" });
    } catch {
      // The clipboard may be refused (an in-app browser, a permission): the address is shown to select and copy by hand.
      setState({ tone: "alert", text: "自動でコピーできませんでした。下のリンクを選んでコピーしてください。", link: link! });
    }
  }

  return (
    <div>
      <button type="button" role="menuitem" onClick={() => void copy()} className={HOST_MENU_ROW}>予約リンクをコピー</button>
      {state ? <p role={state.tone === "alert" ? "alert" : "status"} className={["text-meta", (`mt-1    ${state.tone === "alert" ? "text-danger" : "text-moss"}`)].filter(Boolean).join(" ")}>{state.text}</p> : null}
      {state?.link ? <input readOnly value={state.link} onFocus={(event) => event.currentTarget.select()} aria-label="予約リンク" className="mt-1 block w-full rounded-lg border border-line-strong px-3 py-2 font-mono text-body" /> : null}
    </div>
  );
}
