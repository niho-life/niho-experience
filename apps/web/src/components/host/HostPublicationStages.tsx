import { consoleButtonClass } from "./host-ui";
import type { PublicationAction, PublicationStages, PublicationStatus } from "./publication-stages";

/** The one next action below the title (#749). It intentionally has no status, public link, or stop action. */
export function HostPublicationActionBand({ stages, status, busy, onRun, onShowBlockers }: {
  stages: PublicationStages;
  status: PublicationStatus;
  busy: boolean;
  onRun: (action: Extract<PublicationAction, "publish-page" | "open-booking">) => void;
  onShowBlockers: (scope: "page" | "booking") => void;
}) {
  if (status === "SUSPENDED") return null;
  const next = stages.page.visible
    ? { scope: "page" as const, action: "publish-page" as const, ...stages.page }
    : stages.booking.visible
      ? { scope: "booking" as const, action: "open-booking" as const, ...stages.booking }
      : null;
  if (!next) return null;

  const label = next.action === "open-booking"
    ? next.label
    : next.label === "変更を公開する" ? "公開ページに反映"
      : next.label === "ページを公開し直す" ? "公開を再開する" : next.label;
  const heading = next.action === "open-booking"
    ? "ページは公開中です。次は予約の受付です。"
    : next.label === "変更を公開する" ? "保存した変更は、まだ公開ページに反映されていません。"
      : next.label === "ページを公開し直す" ? "公開を再開できます。"
        : "次はページの公開です。";

  return <section aria-labelledby="publication-next-action-title" className="mb-4 flex flex-col gap-3 border-y border-line bg-sand/55 px-4 py-3.5 md:flex-row md:items-center md:justify-between md:gap-6">
    <div className="min-w-0">
      <h2 id="publication-next-action-title" className="text-sm font-extrabold">{heading}</h2>
      {next.reason ? <p className="mt-0.5 text-[0.8125rem] leading-normal text-ink-soft">{next.reason}</p> : null}
      {next.blockers.length ? <button type="button" onClick={() => onShowBlockers(next.scope)} className="mt-1 text-[0.8125rem] font-extrabold text-moss underline underline-offset-4">足りない条件を確認</button> : null}
    </div>
    <button type="button" disabled={busy || !next.enabled} onClick={() => onRun(next.action)} className={consoleButtonClass("primary", "md", "shrink-0 max-md:w-full")}>{label}</button>
  </section>;
}
