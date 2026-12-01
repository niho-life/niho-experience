import Link from "next/link";

export interface HostSegmentedItem {
  key: string;
  label: string;
  /** Shown only when given (0 included). */
  count?: number;
  /** A link item; without it the item is a button. */
  href?: string;
}

/**
 * 絞り込みと切替 (host-airy-v1, #837): the one control for filters and switches. 44px high, a sand groove with the chosen item in white.
 * Items with `href` make a `<nav>` of links (`aria-current="page"`); items without make a `role="group"` of buttons (`aria-pressed`) that call
 * `onSelect`. It scrolls sideways when it does not fit; the page never does. `stretch` shares the width between the items.
 */
export function HostSegmented({ label, current, items, onSelect, stretch = false }: { label: string; current: string; items: readonly HostSegmentedItem[]; onSelect?: (key: string) => void; stretch?: boolean }) {
  const linked = items.some((item) => item.href !== undefined);
  const item = "text-label inline-flex h-11 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full px-5 transition-colors md:px-6";
  const state = (on: boolean) => on ? "bg-canvas text-ink shadow-[0_1px_4px_rgb(28_28_26/0.12)]" : "text-muted hover:text-ink";
  const width = stretch ? "flex w-full" : "inline-flex max-w-full";
  const tabs = items.map((entry) => {
    const on = entry.key === current;
    const content = <>{entry.label}{entry.count === undefined ? null : <span className="text-meta tabular-nums">{entry.count}</span>}</>;
    return entry.href !== undefined
      ? <Link key={entry.key} href={entry.href} aria-current={on ? "page" : undefined} className={`${item} ${stretch ? "flex-1" : ""} ${state(on)}`}>{content}</Link>
      : <button key={entry.key} type="button" aria-pressed={on} onClick={() => onSelect?.(entry.key)} className={`${item} ${stretch ? "flex-1" : ""} ${state(on)}`}>{content}</button>;
  });
  const frame = `${width} gap-1 overflow-x-auto rounded-full bg-sand p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden`;
  return linked
    ? <nav aria-label={label} data-host-segmented className={frame}>{tabs}</nav>
    : <div role="group" aria-label={label} data-host-segmented className={frame}>{tabs}</div>;
}
