"use client";

import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { rowDate } from "@/host/sales";
import { amountLabel, type ReservationSale } from "@/host/sales-overview";
import type { SitePayoutsPanel } from "@/host/site-sales-payouts";
import { HostIcon } from "./HostIcon";
import { hostActionClass } from "./host-ui";
import { StatusPill } from "./ui";
import styles from "./host-sales.module.css";

/*
 * 売上 (#843): 次の入金のカード・明細の行・内訳のパネルは、同じ 1 枚の dialog を共有する。カードも行も押すとここの状態が変わる。
 * 予約の内訳（PC は右のパネル、スマホは下からのシート）と入金の内訳は、同じ作りで開き、閉じたら開いたボタンへフォーカスを戻す。
 */

export type SalesTab = "reservations" | "payouts";
type SalesView = { kind: "sale"; row: ReservationSale } | { kind: "payout" } | null;

interface SalesWorkspace {
  tab: SalesTab;
  setTab: (tab: SalesTab) => void;
  /** The button that was pressed: it gets the focus back when the 内訳 closes. (HostRow's onClick carries no event, so the list says it first.) */
  remember: (opener: HTMLElement | null) => void;
  openSale: (row: ReservationSale) => void;
  openPayout: () => void;
}

const WorkspaceContext = createContext<SalesWorkspace | null>(null);

export function useSalesWorkspace(): SalesWorkspace {
  const workspace = useContext(WorkspaceContext);
  if (!workspace) throw new Error("useSalesWorkspace must be used inside HostSalesWorkspace");
  return workspace;
}

export const salesRowContext = (row: ReservationSale) => [
  row.guest, row.guests !== null ? `${row.guests}名` : null, row.localDate ? `${rowDate(row.localDate).dateLabel}開催` : null,
].filter(Boolean).join(" · ");

/** 口座に届く額はほかのサイトの分も含む。カードの 1 行（#818）。 */
export const SALES_NEXT_PAYOUT_NOTE = "口座に届く額。ほかのサイトの分も含みます";

export function HostSalesWorkspace({ payoutDetail, children }: { payoutDetail: ReactNode; children: ReactNode }) {
  const id = useId();
  const [tab, setTab] = useState<SalesTab>("reservations");
  const [view, setView] = useState<SalesView>(null);
  const modal = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (view && !modal.current?.open) modal.current?.showModal();
  }, [view]);

  const workspace: SalesWorkspace = {
    tab,
    setTab,
    remember: (from) => { opener.current = from; },
    openSale: (row) => setView({ kind: "sale", row }),
    openPayout: () => setView({ kind: "payout" }),
  };
  const titleId = `${id}-dialog-title`;

  return (
    <WorkspaceContext.Provider value={workspace}>
      {children}
      <dialog ref={modal} aria-labelledby={titleId} className={styles.detail}
        onClose={() => { setView(null); opener.current?.focus({ preventScroll: true }); }}
        onClick={(event) => { if (event.target === event.currentTarget) modal.current?.close(); }}>
        {view ? <div className="min-w-0">
          <div className="flex items-center justify-between gap-3">
            <h2 id={titleId} className="text-section min-w-0 break-words">{view.kind === "sale" ? "予約の内訳" : "入金の内訳"}</h2>
            <button type="button" onClick={() => modal.current?.close()} aria-label="閉じる" className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-sand"><HostIcon name="close" /></button>
          </div>
          {view.kind === "sale" ? <SaleDetail row={view.row} /> : <>
            {payoutDetail}
            <button type="button" onClick={() => {
              const ledger = document.getElementById("sales-ledger");
              opener.current = ledger;
              setTab("payouts");
              modal.current?.close();
              ledger?.scrollIntoView({ block: "start" });
            }}
              className={hostActionClass("link", { extra: "mt-6" })}>入金の一覧を見る</button>
          </>}
        </div> : null}
      </dialog>
    </WorkspaceContext.Provider>
  );
}

/** 次の入金: 受取額の次に大きい 1 枚。押すと入金の内訳を開く。送金中が無いときの金額は「—」。 */
export function SalesPayoutCard({ next }: { next: SitePayoutsPanel["next"] }) {
  const { remember, openPayout } = useSalesWorkspace();
  return (
    <button type="button" aria-haspopup="dialog" onClick={(event) => { remember(event.currentTarget); openPayout(); }}
      className="flex w-full min-w-0 items-center gap-6 rounded-2xl border border-line bg-canvas px-6 py-5 text-left hover:bg-sand/50 focus-visible:outline-2 focus-visible:outline-moss lg:w-auto lg:min-w-[22rem] lg:max-w-[26rem]">
      <span className="min-w-0 flex-1">
        <span className="text-meta block text-muted">
          次の入金{next ? <> ・ <time dateTime={next.date}>{rowDate(next.date).dateLabel}</time> 着金予定</> : null}
        </span>
        <span className="text-section block tabular-nums [overflow-wrap:anywhere]">{next?.amount ?? "—"}</span>
        <span className="text-meta block text-muted">{SALES_NEXT_PAYOUT_NOTE}</span>
      </span>
      <HostIcon name="chevronRight" outline className="size-[18px] shrink-0 text-muted" />
    </button>
  );
}

function SaleDetail({ row }: { row: ReservationSale }) {
  const context = salesRowContext(row);
  return (
    <>
      <p className="text-body mt-2 break-words">{row.title}</p>
      {context ? <p className="text-body mt-1 break-words text-muted">{context}</p> : null}
      {row.labels.length ? <div className="mt-2 flex flex-wrap gap-1.5">{row.labels.map((status) => <StatusPill key={status.label} status={status} />)}</div> : null}
      {row.amounts.map(({ currency, sales, fee, refunds, adjustments, received }) => <dl key={currency} aria-label={currency !== "JPY" ? currency : undefined}
        className="mt-6 divide-y divide-line rounded-xl border border-line px-4 text-meta tabular-nums">
        <AmountLine label="支払い" value={sales} currency={currency} />
        <AmountLine label="手数料" value={fee === null ? null : -fee} currency={currency} />
        {refunds !== 0 ? <AmountLine label="返金" value={-refunds} currency={currency} /> : null}
        {adjustments !== 0 ? <AmountLine label="調整" value={adjustments} currency={currency} /> : null}
        <AmountLine label="受取額" value={received} currency={currency} total />
      </dl>)}
      <div className="mt-6">
        <h3 className="text-heading">受取方法</h3>
        <p className="text-body mt-1">{row.method}</p>
        {row.timing ? <p className="text-body text-muted">{row.timing}</p> : null}
      </div>
      {row.notes.length ? <ul className="text-meta mt-5 space-y-1 rounded-xl bg-sand p-4 text-muted">
        {row.notes.map((note) => <li key={note}>{note}</li>)}
      </ul> : null}
    </>
  );
}

function AmountLine({ label, value, currency, total = false }: { label: string; value: number | null; currency: string; total?: boolean }) {
  return <div className={`${total ? "text-label" : "text-body"} flex justify-between gap-3 py-3`}><dt>{label}</dt><dd className="min-w-0 break-words text-right">{amountLabel(value, currency)}</dd></div>;
}
