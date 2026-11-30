"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { rowDate } from "@/host/sales";
import { amountLabel, type ReservationSale } from "@/host/sales-overview";
import { HostIcon } from "./HostIcon";
import { StatusPill } from "./ui";
import styles from "./host-sales.module.css";

type SalesTab = "reservations" | "payouts";
const tabs: readonly { id: SalesTab; label: string }[] = [{ id: "reservations", label: "予約ごと" }, { id: "payouts", label: "入金" }];
const rowContext = (row: ReservationSale) => [
  row.guest, row.guests !== null ? `${row.guests}名` : null, row.localDate ? `${rowDate(row.localDate).dateLabel}開催` : null,
].filter(Boolean).join(" · ");

export function HostSalesLedger({ label, rows, payouts, salesFailed = false }: { label: string; rows: readonly ReservationSale[]; payouts: ReactNode; salesFailed?: boolean }) {
  const id = useId();
  const [tab, setTab] = useState<SalesTab>("reservations");
  const [selected, setSelected] = useState<ReservationSale | null>(null);
  const tabList = useRef<HTMLDivElement>(null);
  const modal = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (selected && !modal.current?.open) modal.current?.showModal();
  }, [selected]);

  function changeTab(event: KeyboardEvent, index: number) {
    const next = event.key === "Home" ? 0
      : event.key === "End" ? tabs.length - 1
      : event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length
      : event.key === "ArrowRight" ? (index + 1) % tabs.length : null;
    if (next === null) return;
    event.preventDefault();
    setTab(tabs[next]!.id);
    tabList.current?.querySelectorAll("button")[next]?.focus();
  }

  const groups = new Map<string, ReservationSale[]>();
  for (const row of rows) {
    const group = groups.get(row.date);
    if (group) group.push(row);
    else groups.set(row.date, [row]);
  }

  return (
    <section aria-label={`${label}の明細`} className="mt-7 min-w-0 md:mt-9">
      <h2 className="text-lg font-extrabold">明細</h2>
      <div role="tablist" aria-label="売上の明細" ref={tabList} className="mt-2 flex gap-5 border-b border-line">
        {tabs.map(({ id: name, label }, index) => <button key={name} type="button" role="tab" id={`${id}-${name}-tab`}
          aria-controls={`${id}-${name}`} aria-selected={tab === name} tabIndex={tab === name ? 0 : -1}
          onClick={() => setTab(name)} onKeyDown={(event) => changeTab(event, index)}
          className="min-h-11 border-b-2 border-transparent px-1 text-sm font-extrabold text-ink-soft hover:text-ink aria-selected:border-ink aria-selected:text-ink">{label}</button>)}
      </div>
      <div role="tabpanel" id={`${id}-reservations`} aria-labelledby={`${id}-reservations-tab`} hidden={tab !== "reservations"} className="py-3">
        {groups.size ? [...groups].map(([date, bookings]) => <div key={date} className="mt-2 first:mt-0">
          <h3 className="px-2 py-1.5 text-xs font-extrabold text-muted"><time dateTime={date}>{rowDate(date).dateLabel}</time></h3>
          <ul className="divide-y divide-line">
            {bookings.map((row) => <li key={row.key}>
              <button type="button" aria-haspopup="dialog" onClick={(event) => { opener.current = event.currentTarget; setSelected(row); }}
                className="grid min-h-16 w-full grid-cols-[minmax(0,1fr)_max-content_0.75rem] items-center gap-x-2 rounded-xl p-2 text-left hover:bg-sand focus-visible:outline-2 focus-visible:outline-moss sm:grid-cols-[2.25rem_minmax(0,1fr)_max-content_0.875rem] sm:gap-x-3">
                <span aria-hidden="true" className="hidden size-9 place-items-center rounded-xl bg-leaf-pale text-moss sm:grid"><HostIcon name="bookings" outline /></span>
                <span className="min-w-0">
                  <span className="block break-words text-sm font-extrabold">{row.title}</span>
                  {rowContext(row) ? <span className="mt-0.5 block break-words text-xs text-muted">{rowContext(row)}</span> : null}
                  {row.labels.length ? <span className="mt-1 flex flex-wrap gap-1">{row.labels.map((status) => <StatusPill key={status.label} status={status} />)}</span> : null}
                </span>
                <span className="max-w-[min(26vw,12rem)] text-right text-sm font-extrabold tabular-nums [overflow-wrap:anywhere]">
                  <span className="sr-only">受取額 </span>
                  {row.amounts.map(({ currency, received }) => <span key={currency} className={`block ${received !== null && received < 0 ? "text-danger" : ""}`}>{amountLabel(received, currency)}</span>)}
                </span>
                <HostIcon name="chevronRight" className="size-3.5 text-muted" />
              </button>
            </li>)}
          </ul>
        </div>) : <p className="rounded-2xl bg-sand px-4 py-7 text-center text-sm text-muted">{salesFailed ? "予約の明細を読み込めませんでした。" : "この月の売上はまだありません"}</p>}
      </div>
      <div role="tabpanel" id={`${id}-payouts`} aria-labelledby={`${id}-payouts-tab`} hidden={tab !== "payouts"} className="py-3" tabIndex={0}>
        {payouts}
      </div>
      <dialog ref={modal} aria-labelledby={`${id}-dialog-title`} className={styles.detail}
        onClose={() => { setSelected(null); opener.current?.focus({ preventScroll: true }); }}
        onClick={(event) => { if (event.target === event.currentTarget) modal.current?.close(); }}>
        {selected ? <div className="min-w-0">
          <div className="flex items-center justify-between gap-3">
            <h2 id={`${id}-dialog-title`} className="min-w-0 break-words text-lg font-extrabold">予約の内訳</h2>
            <button type="button" onClick={() => modal.current?.close()} aria-label="閉じる" className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-sand"><HostIcon name="close" /></button>
          </div>
          <p className="mt-2 break-words font-extrabold">{selected.title}</p>
          {rowContext(selected) ? <p className="mt-1 break-words text-sm text-muted">{rowContext(selected)}</p> : null}
          {selected.labels.length ? <div className="mt-2 flex flex-wrap gap-1.5">{selected.labels.map((status) => <StatusPill key={status.label} status={status} />)}</div> : null}
          {selected.amounts.map(({ currency, sales, fee, refunds, adjustments, received }) => <dl key={currency} aria-label={currency !== "JPY" ? currency : undefined}
            className="mt-4 divide-y divide-line rounded-xl border border-line px-3 text-sm tabular-nums">
            <AmountLine label="支払い" value={sales} currency={currency} />
            <AmountLine label="手数料" value={fee === null ? null : -fee} currency={currency} />
            {refunds !== 0 ? <AmountLine label="返金" value={-refunds} currency={currency} /> : null}
            {adjustments !== 0 ? <AmountLine label="調整" value={adjustments} currency={currency} /> : null}
            <AmountLine label="受取額" value={received} currency={currency} total />
          </dl>)}
          <div className="mt-5">
            <h3 className="text-sm font-extrabold">受取方法</h3>
            <p className="mt-1 text-sm">{selected.method}</p>
            {selected.timing ? <p className="text-sm text-muted">{selected.timing}</p> : null}
          </div>
          {selected.notes.length ? <ul className="mt-4 space-y-1 rounded-xl bg-sand p-3 text-xs leading-relaxed text-ink-soft">
            {selected.notes.map((note) => <li key={note}>{note}</li>)}
          </ul> : null}
        </div> : null}
      </dialog>
    </section>
  );
}

function AmountLine({ label, value, currency, total = false }: { label: string; value: number | null; currency: string; total?: boolean }) {
  return <div className={`flex justify-between gap-3 py-2.5 ${total ? "font-extrabold" : ""}`}><dt>{label}</dt><dd className="min-w-0 break-words text-right">{amountLabel(value, currency)}</dd></div>;
}
