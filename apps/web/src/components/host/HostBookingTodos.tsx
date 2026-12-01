"use client";

import { useId, type ReactNode } from "react";
import Link from "next/link";
import type { BookingNeed } from "@/host/booking-needs";
import { withProvider } from "@/lib/host/routes";
import { hostActionClass } from "./host-ui";
import { InitialAvatar, StatusPill } from "./ui";

/**
 * 要対応 (#838, host-airy-v1): what waits for the host's answer, on top of これから: requests (the nearest deadline first), a
 * payment under review, a cancellation asked for or a refund to make, what reservation sites sent. One row each; its button
 * opens the booking beside the list (承認・返金・取消 are answered there, after the host has read it, so none is a button here).
 * The first row's button is the screen's one leaf button, and only while no booking is open (the open booking has its own).
 */
export function HostBookingTodos({ needs, providerId, bookingHref, leaf, count = needs.length, extra }: {
  needs: readonly BookingNeed[];
  providerId: string | null;
  /** The address that opens a booking beside the list (the page moves there without loading again). */
  bookingHref: (bookingId: string) => string;
  /** The first row's button is leaf-colored. */
  leaf: boolean;
  /** The number beside the title: the rows, and what `extra` adds (the occurrences that need someone, 担当). */
  count?: number;
  /** After the rows, still under 要対応: 担当 (#535), which has its own buttons. */
  extra?: ReactNode;
}) {
  const headingId = useId();
  if (needs.length === 0 && !extra) return null;
  return (
    <section aria-labelledby={headingId} className="mb-12 md:mb-14">
      <h2 className="text-section mb-2 font-sans">
        <span id={headingId}>要対応</span>
        {count > 0 ? <>{" "}<span className="ml-1 tabular-nums text-muted">{count}</span></> : null}
      </h2>
      <ul>
        {needs.map((need, index) => (
          <NeedRow key={need.key} need={need} href={need.bookingId ? bookingHref(need.bookingId) : need.action.href ? withProvider(need.action.href, providerId) : null} leaf={leaf && index === 0} />
        ))}
      </ul>
      {extra}
    </section>
  );
}

function NeedRow({ need, href, leaf }: { need: BookingNeed; href: string | null; leaf: boolean }) {
  const nameId = useId();
  const action = hostActionClass(leaf ? "primary" : "outline", { small: true, extra: "max-md:w-full" });
  return (
    <li className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-line py-5 last:border-b-0">
      <InitialAvatar name={need.name} className="size-12 text-heading" />
      <div className="min-w-[10rem] flex-1">
        <p id={nameId} className="text-label [overflow-wrap:anywhere]">{need.name}</p>
        {/* Each part (the people, the day, what waits) stays whole: a day is not split across two lines. */}
        <p className="text-meta text-muted">{need.meta.split(" ・ ").map((part, index) => <span key={index}>{index ? " ・ " : null}<span className="inline-block [overflow-wrap:anywhere]">{part}</span></span>)}</p>
      </div>
      {need.aside ? <p className={`text-label ${need.aside.tone === "warn" ? "text-warn" : "text-muted"}`}>{need.aside.text}</p> : null}
      {need.state ? <StatusPill status={need.state} /> : null}
      {href ? (
        // A plain link, so it can open in a new tab; the page moves a plain click inside the screen (HostBookings).
        need.bookingId ? <a href={href} aria-describedby={nameId} className={action}>{need.action.label}</a> : <Link href={href} aria-describedby={nameId} className={action}>{need.action.label}</Link>
      ) : null}
    </li>
  );
}
