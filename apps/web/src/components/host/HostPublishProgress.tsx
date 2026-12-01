"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { publishChecklist, type ChecklistRow, type ChecklistStage, type ProgressProduct } from "@/host/publish-progress";
import type { PublicationStatus } from "./publication-stages";
import { consoleButtonClass, HOST_SURFACE, LIST_ROW_DETAIL, LIST_ROW_TITLE } from "./host-ui";
import { SectionTitle } from "./ui";
import { hostApiPath } from "@/lib/host/api-path";

/*
 * ホームの「公開までの道のり」(#706): ① 体験のページを公開する (口座は要らない) と ② 予約の受付を始める の2段。
 * 行は体験の `pageBlockers`／`bookingBlockers`／`bookingOpen` から決まり (host/publish-progress.ts)、押すと、それをする既存の画面
 * へ行く。体験の一覧 API (体験の画面が読むもの) を、ここで1回読む。読めないときは、何も出さない（任意のカード）。
 */

const HEADING = "home-publish-progress";

type ApiProduct = {
  id?: unknown; status?: unknown; publicationBlockers?: unknown; pageBlockers?: unknown; bookingBlockers?: unknown; bookingOpen?: unknown;
  draft?: { publicTitle?: unknown };
  salesPlan?: unknown;
};
const STATUSES: readonly string[] = ["DRAFT", "PUBLISHED", "STOPPED", "RESTART_REQUIRED", "SUSPENDED"];
const strings = (value: unknown): string[] | undefined => Array.isArray(value) && value.every((item) => typeof item === "string") ? value : undefined;

/** 売り方：`null` はまだ選んでいない。形が分からないときは、何も言わない（確かめられない）。 */
function salesPlanFrom(value: unknown): Pick<ProgressProduct, "salesPlan"> {
  if (value === null) return { salesPlan: null };
  if (typeof value !== "object" || value === undefined) return {};
  const current = (value as { current?: { plan?: unknown } }).current;
  return { salesPlan: typeof current?.plan === "string" ? { plan: current.plan } : {} };
}

/** The list API's products, as the checklist reads them; one that does not look right is left out. */
export function progressProductsFrom(body: unknown): ProgressProduct[] {
  const list = typeof body === "object" && body !== null && Array.isArray((body as { products?: unknown }).products) ? (body as { products: ApiProduct[] }).products : [];
  return list.flatMap((item): ProgressProduct[] => {
    if (typeof item?.id !== "string" || typeof item.status !== "string" || !STATUSES.includes(item.status)) return [];
    const publicationBlockers = strings(item.publicationBlockers);
    if (!publicationBlockers) return [];
    const pageBlockers = strings(item.pageBlockers);
    const bookingBlockers = strings(item.bookingBlockers);
    return [{
      id: item.id, title: typeof item.draft?.publicTitle === "string" ? item.draft.publicTitle : "", status: item.status as PublicationStatus, publicationBlockers,
      ...(pageBlockers ? { pageBlockers } : {}), ...(bookingBlockers ? { bookingBlockers } : {}),
      ...(typeof item.bookingOpen === "boolean" ? { bookingOpen: item.bookingOpen } : {}),
      ...salesPlanFrom(item.salesPlan),
    }];
  });
}

function Row({ row, quiet }: { row: ChecklistRow; quiet: boolean }) {
  return (
    <li className="flex min-h-11 items-center gap-3 border-t border-line px-4 py-2.5 first:border-t-0 md:px-5">
      <span aria-hidden="true" className={["text-caption", (`grid size-[22px] shrink-0 place-items-center rounded-full   ${row.done ? "bg-leaf-pale text-moss" : "border border-line-strong text-transparent"}`)].filter(Boolean).join(" ")}>{row.done ? "✓" : "·"}</span>
      <span className="sr-only">{row.done ? "済み: " : "まだ: "}</span>
      <div className="min-w-0 flex-1">
        <p className={`${LIST_ROW_TITLE} ${row.done ? "text-muted" : ""}`}>{row.title}</p>
        <p className={`${LIST_ROW_DETAIL} ${row.done ? "max-md:hidden" : ""}`}>{row.detail}</p>
      </div>
      <Link href={row.href} className={consoleButtonClass(row.next && !quiet ? "primary" : "secondary", "sm", "shrink-0")}>{row.action}</Link>
    </li>
  );
}

function StageHead({ number, stage }: { number: 1 | 2; stage: ChecklistStage }) {
  return (
    <>
      <span aria-hidden="true" className={["text-caption", (`mt-0.5 grid size-6 shrink-0 place-items-center rounded-full   ${stage.done ? "bg-moss text-white" : "bg-sand text-ink"}`)].filter(Boolean).join(" ")}>{stage.done ? "✓" : number}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-sans text-heading">{stage.title}{stage.done ? <span className="sr-only">（済み）</span> : null}</span>
        {stage.done ? null : <span className="text-meta block text-muted">{stage.lead}</span>}
      </span>
    </>
  );
}

/** 今いる段だけを開く（#891）。もう一方は見出しと一言だけで、押すと開く。中身（行）がまだ無い段は、見出しだけ。 */
function Stage({ number, stage, quiet }: { number: 1 | 2; stage: ChecklistStage; quiet: boolean }) {
  const head = "flex items-start gap-2.5 px-4 pb-1.5 md:px-5";
  return (
    <div className="border-t border-line pt-3 first:border-t-0 first:pt-0">
      {stage.rows.length === 0
        ? <div className={head}><StageHead number={number} stage={stage} /></div>
        : (
          <details open={stage.open}>
            <summary className={`${head} min-h-11 cursor-pointer list-none [&::-webkit-details-marker]:hidden`}><StageHead number={number} stage={stage} /></summary>
            <ul>{stage.rows.map((row) => <Row key={row.key} row={row} quiet={quiet} />)}</ul>
          </details>
        )}
    </div>
  );
}

/** The card, from products already in hand (the preview's, tests) or read from the list API. Nothing while loading, on failure, or when every experience takes bookings. */
export function HostPublishProgress({ hostName, linkProviderId, providerId, initialProducts, quiet = false }: { /** The screen already has its one leaf action (体験を作成), so the next step stays outlined. */ quiet?: boolean; hostName: string; linkProviderId: string | null; /** The host the card is for: the list API is asked for it (#709). The URL's own `?providerId=` is only `linkProviderId`. */ providerId?: string | null; initialProducts?: readonly ProgressProduct[] }) {
  const [loadedProducts, setLoadedProducts] = useState<readonly ProgressProduct[] | null>(null);
  useEffect(() => {
    if (initialProducts) return;
    let active = true;
    const url = hostApiPath("/host/api/products", providerId ?? linkProviderId);
    void fetch(url, { cache: "no-store", credentials: "same-origin" })
      .then(async (response) => (response.ok ? progressProductsFrom(await response.json().catch(() => null)) : null))
      .then((read) => { if (active) setLoadedProducts(read); })
      .catch(() => { if (active) setLoadedProducts(null); });
    return () => { active = false; };
  }, [initialProducts, linkProviderId, providerId]);
  const products = initialProducts ?? loadedProducts;
  const checklist = products ? publishChecklist(products, hostName, linkProviderId) : null;
  if (!checklist) return null;
  return (
    <section aria-labelledby={HEADING} className={`${HOST_SURFACE} mb-3.5 py-4`}>
      <div className="px-4 pb-2.5 md:px-5">
        <SectionTitle id={HEADING}>公開までの道のり</SectionTitle>
        {checklist.experienceTitle ? <p className="mt-0.5 text-meta  text-muted [overflow-wrap:anywhere]">{checklist.experienceTitle}</p> : null}
      </div>
      <Stage number={1} stage={checklist.stage1} quiet={quiet} />
      <Stage number={2} stage={checklist.stage2} quiet={quiet} />
    </section>
  );
}
