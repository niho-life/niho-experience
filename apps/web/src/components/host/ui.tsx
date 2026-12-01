import { HostHeadingActions } from "./HostHeadingActions";
import Link from "next/link";
import type { ReactNode } from "react";
import { ratingStars } from "@/host/reviews";
import type { StatusLabel } from "@/host/status";
import { HOST_HEADING } from "./host-ui";
import { AccountPhoto } from "./AccountPhoto";
import { HostIcon } from "./HostIcon";

/*
 * Host console parts (mock v2 of the provider workspace, #84). Same tokens as the
 * traveler site (canvas / ink / leaf / moss, Fraunces + Nunito) at the denser sizes
 * of a work screen. Nothing here goes below 12px (docs/design-system.md §2.2).
 */

export interface HostAccount {
  displayName: string;
  iconUrl: string | null;
  /** The photo behind `iconUrl`, tried when that one cannot be read (a NIHO photo that expired): the person's own profile photo. */
  fallbackIconUrl?: string | null;
}

/** `width` (#837): `page` 1120px, `read` 880px, `form` 720px, each with its paddings inside; without it, the earlier 1040px. */
export type HostPageWidth = "page" | "read" | "form";
const PAGE_WIDTHS: Readonly<Record<HostPageWidth | "default", string>> = {
  default: "max-w-[1040px]",
  page: "max-w-[1120px]",
  read: "max-w-[880px]",
  form: "max-w-[720px]",
};

/**
 * Page column: mock v2 paddings. Inside the host console (`data-host-ui`, from md) the airy ones: 40px at the sides,
 * 48px above and 96px below. Admin has no `data-host-ui` and keeps its own.
 */
export function HostPageBody({ children, className = "", width }: { children: ReactNode; className?: string; width?: HostPageWidth }) {
  return <div className={`mx-auto w-full ${PAGE_WIDTHS[width ?? "default"]} px-6 pt-3.5 pb-6 max-[360px]:px-4 md:px-9 md:pt-7 md:pb-10 md:[[data-host-ui]_&]:px-10 md:[[data-host-ui]_&]:pt-12 md:[[data-host-ui]_&]:pb-24 ${className}`.trim()}>{children}</div>;
}

/** Page title (the display serif; Japanese falls back to Mincho) and the page's own actions on the right. */
export function PageHead({ title, children, dock = false, className = "" }: { title: string; children?: ReactNode; dock?: boolean; className?: string }) {
  return (
    <div className={`relative mb-5 flex items-center justify-between gap-4 md:mb-[18px] md:items-end md:[[data-host-ui]_&]:mb-10 ${className}`.trim()}>
      <h1 data-host-page-title={dock ? "" : undefined} className={["text-title", (dock ? "min-w-0     md:font-display   " : "min-w-0 font-display     ")].filter(Boolean).join(" ")}>{title}</h1>
      {children ? dock ? <HostHeadingActions>{children}</HostHeadingActions> : <div className="flex min-w-0 items-center gap-2">{children}</div> : null}
    </div>
  );
}

/**
 * The title of a screen under a section (この回 under 予約): "‹" back to the section on PC, where
 * phones have HostSubHeader instead, and the title, which may wrap.
 */
export function SubPageHead({ backHref, backLabel, title }: { backHref: string; backLabel: string; title: string }) {
  return (
    <div className="mb-3.5 flex items-center gap-3 md:mb-[18px]">
      <Link href={backHref} aria-label={`${backLabel}へ戻る`} className="grid size-10 shrink-0 place-items-center rounded-full bg-sand hover:bg-line max-md:hidden">
        <HostIcon name="chevronLeft" className="size-[18px]" />
      </Link>
      <h1 className="min-w-0 font-display text-title    [overflow-wrap:anywhere] ">{title}</h1>
    </div>
  );
}

/** The small label at the top of a panel (次にすること, 提供者情報). `focusable` lets the page move focus to it after an action. */
export function SectionTitle({ id, focusable = false, children }: { id?: string; focusable?: boolean; children: ReactNode }) {
  return (
    <h2 id={id} tabIndex={focusable ? -1 : undefined} className={["text-section", (`${HOST_HEADING}   text-ink ${focusable ? "focus:outline-none" : ""}`.trim())].filter(Boolean).join(" ")}>
      {children}
    </h2>
  );
}

/** "予約を見る ›" on the right of a panel's title. */
export function MoreLink({ href, children }: { href: string; children: string }) {
  return (
    <Link href={href} className="inline-flex min-h-6 shrink-0 items-center gap-0.5 text-action-sm  text-muted hover:text-ink">
      {children}
      <HostIcon name="chevronRight" className="size-3.5" />
    </Link>
  );
}

const PILL_TONES: Record<StatusLabel["tone"], string> = {
  ok: "bg-leaf-pale text-moss",
  wait: "bg-warn-pale text-warn",
  draft: "bg-sand text-muted",
  stop: "bg-danger-pale text-danger",
};

/** A state in words, with a small dot in the same color. */
export function StatusPill({ status }: { status: StatusLabel }) {
  return (
    <span className={["text-meta", (`inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full px-2.5   whitespace-nowrap ${PILL_TONES[status.tone]}`)].filter(Boolean).join(" ")}>
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current opacity-75" />
      {status.label}
    </span>
  );
}

/**
 * A review's stars (#108): filled in ink, empty as outlines in the muted color. Screen readers get
 * `label` instead ("5 点中 4 点", or "4 点" in a row that says it is a review).
 */
export function RatingStars({ rating, label, className = "" }: { rating: number; label: string; className?: string }) {
  const { filled, empty } = ratingStars(rating);
  return (
    <span role="img" aria-label={label} className={["text-label", (`inline-block  whitespace-nowrap ${className}`.trim())].filter(Boolean).join(" ")}>
      <span className="text-ink">{filled}</span>
      <span className="text-muted">{empty}</span>
    </span>
  );
}

function initialOf(name: string): string {
  return Array.from(name.trim())[0]?.toUpperCase() ?? "?";
}

/** A name's first letter in a pale circle. The name is always written next to it (or in the control's label). */
export function InitialAvatar({ name, className = "size-7 text-meta" }: { name: string; className?: string }) {
  return (
    <span aria-hidden="true" className={`grid shrink-0 place-items-center rounded-full bg-leaf-pale text-moss ${className}`}>
      {initialOf(name)}
    </span>
  );
}

/** A person's glyph in the pale circle: the account that has no name and no photo (never an initial that is not theirs). */
export function PersonAvatar({ className = "size-7" }: { className?: string }) {
  return (
    <span aria-hidden="true" className={`grid shrink-0 place-items-center rounded-full bg-leaf-pale text-moss ${className}`}>
      <HostIcon name="person" outline className="size-[58%]" />
    </span>
  );
}

/**
 * The NIHO account's face (#859): its photo when there is one (a photo that cannot be read gives way to the next: NIHO's to the person's own),
 * else the initial of its name, else a person's glyph. The name is written next to it, or in the control's label.
 */
export function AccountAvatar({ account, className = "size-7 text-meta" }: { account: HostAccount; className?: string }) {
  const fallback = account.displayName ? <InitialAvatar name={account.displayName} className={className} /> : <PersonAvatar className={className} />;
  return account.iconUrl ? <AccountPhoto sources={account.fallbackIconUrl ? [account.iconUrl, account.fallbackIconUrl] : [account.iconUrl]} className={className} fallback={fallback} /> : fallback;
}
