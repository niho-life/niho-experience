import Link from "next/link";
import type { ReactNode } from "react";
import { HostIcon } from "./HostIcon";

export interface HostRowProps {
  leading?: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
  /** One line to read first (a warning), never folded away. */
  note?: ReactNode;
  /** Text or a mark. With `href` or `onClick` the row is one control, so nothing pressable may go here (use a plain row and its own button). */
  trailing?: ReactNode;
  /** With `href` or `onClick` the whole row is pressable and ends in ›. */
  href?: string;
  onClick?: () => void;
  current?: boolean;
}

/** A row of a list (host-airy-v1, #837): separated by a line, `note` in the warning color under the text. */
export function HostRow({ leading, title, meta, note, trailing, href, onClick, current = false }: HostRowProps) {
  const body = (
    <>
      {leading ? <span className="shrink-0">{leading}</span> : null}
      <span className="min-w-0 flex-1">
        <span className="text-label block [overflow-wrap:anywhere]">{title}</span>
        {meta ? <span className="text-meta block text-muted [overflow-wrap:anywhere]">{meta}</span> : null}
        {note ? <span className="text-meta block text-warn [overflow-wrap:anywhere]">{note}</span> : null}
      </span>
      {trailing ? <span className="shrink-0">{trailing}</span> : null}
      {href !== undefined || onClick ? <HostIcon name="chevronRight" outline className="size-[18px] shrink-0 text-muted" /> : null}
    </>
  );
  const frame = "flex min-h-[72px] w-full items-center gap-5 border-b border-line py-4 text-left last:border-b-0";
  if (href !== undefined) return <Link href={href} aria-current={current ? "page" : undefined} className={`${frame} hover:bg-sand/50`}>{body}</Link>;
  if (onClick) return <button type="button" onClick={onClick} aria-current={current ? "true" : undefined} className={`${frame} hover:bg-sand/50`}>{body}</button>;
  return <div aria-current={current ? "true" : undefined} className={frame}>{body}</div>;
}
