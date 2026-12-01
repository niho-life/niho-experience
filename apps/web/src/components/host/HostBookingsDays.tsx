import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { bookingRowMeta, bookingWordsLines } from "@/host/booking-needs";
import { bookingStatusLabel, sessionHref, type BookingDay, type BookingExperience, type BookingFilter, type BookingGroup } from "@/host/bookings";
import { addDays, dateWithWeekdayJa } from "@/host/format";
import { otaStatusLabel } from "@/host/ota-bookings";
import { BOOKING_STATUS } from "@/host/status";
import type { HostBooking } from "@/host/types";
import { HostRow } from "./HostRow";
import { HOST_SURFACE } from "./host-ui";
import { OtaSourceBadge } from "./HostOtaBookingDetail";
import { InitialAvatar, StatusPill } from "./ui";

/** What a guest wrote at booking, every line of it, in the warning color under the row (安全に関わる言葉は畳まない). */
function words(booking: HostBooking): ReactNode {
  const lines = bookingWordsLines(booking);
  if (lines.length === 0) return undefined;
  return lines.map((line, index) => (
    <span key={index} className="block">{line.label}：<span lang={booking.language}>{line.text}</span></span>
  ));
}

/** The state is said unless it is the plain 確定 of an upcoming booking (the mock leaves that one out). */
function stateOf(booking: HostBooking, filter: BookingFilter, today: string): ReactNode {
  const status = booking.ota ? otaStatusLabel(booking, today) : bookingStatusLabel(booking, today);
  if (filter === "upcoming" && booking.status === "confirmed" && status.label === BOOKING_STATUS.confirmed.label) return undefined;
  return <StatusPill status={status} />;
}

/** One session: its day-time, the experience and the seats, opening the session (この回), above its bookings. */
function SessionHead({ group, cover, providerId, linked, date }: { group: BookingGroup; cover?: string | null; providerId: string | null; linked: boolean; date: string }) {
  const end = group.bookings[0]?.end;
  const body = (
    <>
      {cover ? <Image src={cover} alt="" width={72} height={72} className="size-[72px] shrink-0 rounded-[14px] object-cover" unoptimized /> : null}
      <span className="min-w-0 flex-1">
        <span className="text-heading block tabular-nums"><span className="sr-only">{dateWithWeekdayJa(date)} </span>{group.start}{end ? ` – ${end}` : ""}</span>
        {group.title ? <span className="text-meta block text-muted [overflow-wrap:anywhere]">{group.title}</span> : null}
      </span>
      <span className="text-label shrink-0 tabular-nums"><span className="sr-only">席 </span>{group.seats}</span>
      {linked ? <span className="text-action-sm hidden shrink-0 underline underline-offset-4 sm:inline">この回を見る</span> : null}
    </>
  );
  const frame = "flex min-h-[72px] items-center gap-4 md:gap-5";
  return (
    <h3 className="text-heading">
      {linked ? <Link href={sessionHref({ providerId, ...group })} className={`${frame} rounded-xl hover:bg-sand/50`}>{body}</Link> : <span className={frame}>{body}</span>}
    </h3>
  );
}

/**
 * これから・過去・取消済み by day (#838): under each day, its sessions as cards; in a card, the guests who booked as rows with
 * their memo and answers un-folded. A row opens the booking beside the list. Without a heading above it the reader would not
 * know which day a row belongs to, so every day has its own.
 */
export function HostBookingsDays({ days, filter, today, experiences, providerId, selectedId, bookingHref }: {
  days: readonly BookingDay[];
  filter: BookingFilter;
  today: string;
  experiences: readonly BookingExperience[];
  providerId: string | null;
  selectedId: string | null;
  bookingHref: (bookingId: string) => string;
}) {
  const tomorrow = addDays(today, 1);
  const near = (date: string) => (filter !== "upcoming" ? null : date === today ? "今日" : date === tomorrow ? "明日" : null);
  return (
    <>
      {days.map((day) => (
        <div key={day.date} className="mb-12 md:mb-14">
          <h2 className="text-section mb-4 font-sans md:mb-5">
            {dateWithWeekdayJa(day.date)}
            {near(day.date) ? <span className="text-meta ml-3 text-muted">{near(day.date)}</span> : null}
          </h2>
          <div className="grid gap-4">
            {day.groups.map((group) => (
              <div key={group.key} className={`${HOST_SURFACE} px-5 pt-4 pb-1 md:px-6 md:pt-5`}>
                <SessionHead
                  group={group}
                  cover={experiences.find((experience) => experience.id === group.experience)?.coverUrl}
                  providerId={providerId}
                  // An OTA booking waiting for staff has no session to open.
                  linked={!group.bookings.every((booking) => booking.ota && !booking.offerId)}
                  date={day.date}
                />
                <ul className="mt-3 border-t border-line">
                  {group.bookings.map((booking) => {
                    const chosen = booking.id === selectedId;
                    return (
                      <li key={booking.id} className={chosen ? "-mx-3 rounded-2xl bg-sand px-3 md:-mx-4 md:px-4" : ""}>
                        <HostRow
                          leading={<InitialAvatar name={booking.guest} className="size-10 text-label" />}
                          title={<span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">{booking.guest}{booking.ota ? <OtaSourceBadge site={booking.ota.siteLabel} /> : null}</span>}
                          meta={bookingRowMeta(booking)}
                          note={words(booking)}
                          trailing={stateOf(booking, filter, today)}
                          href={bookingHref(booking.id)}
                          current={chosen}
                        />
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </div>
      ))}
    </>
  );
}
