"use client";

import type { ReactNode } from "react";
import { rowDate } from "@/host/sales";
import { amountLabel, type ReservationSale } from "@/host/sales-overview";
import { HostRow } from "./HostRow";
import { HostSegmented } from "./HostSegmented";
import { salesRowContext, useSalesWorkspace, type SalesTab } from "./HostSalesWorkspace";
import { InitialAvatar, StatusPill } from "./ui";

const TABS = [{ key: "reservations", label: "予約ごと" }, { key: "payouts", label: "入金" }] as const;

/** 明細: 予約ごと (a row opens its 内訳) or 入金. Both stay mounted, so the payouts keep streaming in behind the first. */
export function HostSalesLedger({ label, rows, payouts, salesFailed = false }: { label: string; rows: readonly ReservationSale[]; payouts: ReactNode; salesFailed?: boolean }) {
  const { tab, setTab, remember, openSale } = useSalesWorkspace();

  const groups = new Map<string, ReservationSale[]>();
  for (const row of rows) {
    const group = groups.get(row.date);
    if (group) group.push(row);
    else groups.set(row.date, [row]);
  }

  return (
    <section id="sales-ledger" tabIndex={-1} aria-label={`${label}の明細`} className="mt-14 min-w-0 focus:outline-none md:mt-16">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h2 className="text-section">明細</h2>
        <HostSegmented label="明細の種類" current={tab} items={TABS} onSelect={(key) => setTab(key as SalesTab)} />
      </div>
      <div id="sales-ledger-reservations" hidden={tab !== "reservations"} className="mt-4"
        onClickCapture={(event) => remember(event.target instanceof Element ? event.target.closest("button") : null)}>
        {groups.size ? [...groups].map(([date, bookings]) => <div key={date} className="mt-6 first:mt-0">
          <h3 className="text-heading py-2 text-muted"><time dateTime={date}>{rowDate(date).dateLabel}</time></h3>
          <ul>
            {bookings.map((row) => <li key={row.key}>
              <HostRow
                leading={<InitialAvatar name={row.guest ?? row.title} className="size-11 text-label" />}
                title={<span className="flex flex-wrap items-center gap-x-3 gap-y-1">{row.title}{row.labels.map((status) => <StatusPill key={status.label} status={status} />)}</span>}
                meta={salesRowContext(row) || undefined}
                trailing={<span className="text-label block text-right tabular-nums [overflow-wrap:anywhere]">
                  <span className="sr-only">受取額 </span>
                  {row.amounts.map(({ currency, received }) => <span key={currency} className={`block ${received !== null && received < 0 ? "text-danger" : ""}`}>{amountLabel(received, currency)}</span>)}
                </span>}
                onClick={() => openSale(row)}
              />
            </li>)}
          </ul>
        </div>) : <p className="text-body py-12 text-center text-muted">{salesFailed ? "予約の明細を読み込めませんでした。" : "この月の売上はまだありません"}</p>}
      </div>
      <div id="sales-ledger-payouts" hidden={tab !== "payouts"} className="mt-4">
        {payouts}
      </div>
    </section>
  );
}
