"use client";

import { useId } from "react";
import Link from "next/link";
import type { BookingWaiting } from "@/host/booking-needs";
import { withProvider } from "@/lib/host/routes";
import { hostActionClass } from "./host-ui";

/**
 * 進行中 (#865): what waits on someone else, with nothing for the host to do (a payment under review, which NIHO support settles).
 * Quiet on purpose, under 要対応 and above the days: a line that says what is awaited, and a link to the booking. It is not
 * counted as 要対応, and it is not hidden: the host who sees a guest's name here knows the guest paid and holds no seat.
 */
export function HostBookingWaiting({ waiting, providerId, bookingHref }: {
  waiting: readonly BookingWaiting[];
  providerId: string | null;
  /** The address that opens a booking beside the list (the page moves there without loading again). */
  bookingHref: (bookingId: string) => string;
}) {
  const headingId = useId();
  if (waiting.length === 0) return null;
  return (
    <section aria-labelledby={headingId} className="mb-10">
      <h2 id={headingId} className="text-heading mb-1 font-sans text-muted">
        進行中 <span className="ml-1 tabular-nums">{waiting.length}</span>
      </h2>
      <ul>
        {waiting.map((item) => {
          const href = item.bookingId ? bookingHref(item.bookingId) : item.href ? withProvider(item.href, providerId) : null;
          const link = hostActionClass("link", { small: true });
          return (
            <li key={item.key} className="flex flex-col items-start gap-x-5 gap-y-1 border-b border-line py-3 last:border-b-0 md:flex-row md:items-center md:justify-between">
              {/* On a phone the link goes under the words: beside them they would be squeezed into a few characters a line. */}
              <div className="min-w-0 md:flex-1">
                <p className="text-label [overflow-wrap:anywhere]">{item.name}</p>
                <p className="text-meta text-muted [overflow-wrap:anywhere]">{item.meta}</p>
                <p className="text-meta text-muted">{item.text}</p>
              </div>
              {href ? (item.bookingId ? <a href={href} className={link}>内容を見る</a> : <Link href={href} className={link}>内容を見る</Link>) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
