"use client";

import { useId, type ReactNode } from "react";
import { bookingWhen, shortDateTime } from "@/host/bookings";
import {
  OTA_BOOKING_ERASED_TEXT,
  OTA_BOOKING_NO_DETAILS_TEXT,
  OTA_BOOKING_PENDING_TEXT,
  OTA_BOOKING_REVIEW_TEXT,
  otaBookingOnSiteText,
  otaStatusLabel,
} from "@/host/ota-bookings";
import { telHref } from "@/host/session";
import type { HostBooking } from "@/host/types";
import { InitialAvatar, StatusPill } from "./ui";

/** Where an OTA booking came from: the site's name as a small badge (予約's rows and the detail, #194). */
export function OtaSourceBadge({ site }: { site: string }) {
  return (
    <span className="text-caption inline-flex h-6 shrink-0 items-center rounded-full border border-line-strong bg-canvas px-2.5 whitespace-nowrap text-muted">
      <span className="sr-only">予約サイト </span>
      {site}
    </span>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="mt-8 border-t border-line pt-6">
      <h3 id={id} className="text-heading mb-2 font-sans text-ink">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** Label + value, as the bookings' own detail. */
function Rows({ rows }: { rows: readonly (readonly [string, ReactNode])[] }) {
  return (
    <dl>
      {rows.map(([label, value]) => (
        <div key={label} className="text-body grid grid-cols-[88px_minmax(0,1fr)] items-baseline gap-3 border-b border-line py-3 last:border-b-0">
          <dt className="text-meta text-muted">{label}</dt>
          <dd className="min-w-0 [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const LINK = "text-label text-moss underline underline-offset-2";

/**
 * 予約 › one booking made on a reservation site (#194 PR B, owner decision 2026-11-01): who booked, how many, how to reach
 * them and the site's booking reference, so the host can find it there. The site keeps the booking: cancelling, refunding
 * and writing to the guest happen there, so this says so and offers no action. No amount (the ledger keeps none).
 */
export function HostOtaBookingDetail({ booking, experienceTitle, today, headingId }: { booking: HostBooking; experienceTitle: string; today: string; headingId: string }) {
  const ota = booking.ota!;
  const notesId = useId();
  const people = ota.party ? `${booking.guests}名（${ota.party}）` : `${booking.guests}名`;
  const contact: (readonly [string, ReactNode])[] = [
    ...(ota.email ? [["メール", <a key="email" href={`mailto:${ota.email}`} className={LINK}>{ota.email}</a>] as const] : []),
    ...(ota.phone ? [["電話", <a key="phone" href={telHref(ota.phone)} className={LINK}>{ota.phone}</a>] as const] : []),
    ...(ota.languageTag ? [["言語", <span key="language" lang={ota.languageTag}>{ota.languageTag}</span>] as const] : []),
  ];
  return (
    <section aria-labelledby={headingId}>
      <div className="flex items-center gap-5">
        <InitialAvatar name={booking.guest} className="size-16 text-section" />
        <div className="min-w-0 flex-1">
          <h2 id={headingId} tabIndex={-1} className="text-section font-sans [overflow-wrap:anywhere] focus:outline-none">
            {booking.guest}
          </h2>
          <p className="text-meta mt-1 text-muted">{bookingWhen(booking)}</p>
          <div className="mt-2"><StatusPill status={otaStatusLabel(booking, today)} /></div>
        </div>
      </div>
      <p className="text-body mt-5 rounded-2xl bg-sand px-4 py-3 text-ink">{otaBookingOnSiteText(ota.siteLabel)}</p>
      {ota.pending ? <p className="text-label mt-3 text-warn">{OTA_BOOKING_PENDING_TEXT}</p> : null}
      {ota.needsReview ? <p className="text-label mt-3 text-warn">{OTA_BOOKING_REVIEW_TEXT}</p> : null}
      {/* What the guest wrote to the site, first: 食べものやアレルギーは、ここにしか書かれない (README 4). */}
      {!ota.erased && ota.hasDetails && ota.notes ? (
        <section aria-labelledby={notesId} className="mt-6 rounded-2xl bg-warn-pale px-5 py-4">
          <h3 id={notesId} className="text-heading text-warn">予約サイトへのメモ</h3>
          <p className="text-body mt-2 whitespace-pre-line text-ink [overflow-wrap:anywhere]" lang={ota.languageTag ?? undefined}>{ota.notes}</p>
        </section>
      ) : null}

      <Section title="申込内容">
        <Rows
          rows={[
            ["予約サイト", <OtaSourceBadge key="site" site={ota.siteLabel} />],
            ["体験", experienceTitle || booking.offer],
            ["人数", people],
            ...(ota.bookingReference ? [["予約番号", <span key="reference" className="font-mono tabular-nums">{ota.bookingReference}</span>] as const] : []),
          ]}
        />
      </Section>
      <Section title="予約者">
        {ota.erased ? (
          <p className="text-body text-muted">{OTA_BOOKING_ERASED_TEXT}</p>
        ) : !ota.hasDetails ? (
          <p className="text-body text-muted">{OTA_BOOKING_NO_DETAILS_TEXT}</p>
        ) : (
          <Rows rows={[["名前", booking.guest], ...contact]} />
        )}
      </Section>
      <Section title="時系列">
        <ol>
          {booking.timeline.map((event, index) => (
            <li key={index} className="text-meta flex gap-3 py-1">
              <time dateTime={`${event.at}+09:00`} className="w-[92px] shrink-0 text-muted tabular-nums">
                {shortDateTime(event.at)}
              </time>
              <span className="min-w-0 [overflow-wrap:anywhere]">{event.text}</span>
            </li>
          ))}
        </ol>
      </Section>
    </section>
  );
}
