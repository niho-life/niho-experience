"use client";

import { useEffect, useState } from "react";
import type { HostCalendarData } from "@/experience/calendar-contract";
import { addDays, weekdayJa } from "@/host/format";
import { HOST_CALENDAR_PATH, HOST_EXPERIENCES_PATH, withProvider } from "@/lib/host/routes";
import { HostEmptyState } from "./HostEmptyState";
import { HostPrimaryAction } from "./HostPrimaryAction";
import { HostRow } from "./HostRow";

/** How far ahead the empty list looks for the sessions that are open (the calendar's data reads at most 90 days). */
const LOOK_AHEAD_DAYS = 60;
const SHOWN = 2;

export type Session = { id: string; date: string; start: string; durationMinutes: number; title: string; seatsLeft: number | null; cutoffMinutes: number };
export type Next = { status: "loading" } | { status: "failed" } | { status: "done"; sessions: readonly Session[] };

function endTime(start: string, minutes: number): string {
  const [hours = 0, mins = 0] = start.split(":").map(Number);
  const total = hours * 60 + mins + minutes;
  return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** "12/5" */
function shortDate(date: string): string {
  const [, month = "", day = ""] = date.split("-");
  return `${Number(month)}/${Number(day)}`;
}

/**
 * "受付は 12/4 18:00 まで" (#865): when the session stops taking bookings, the start less the cutoff, as the day and time on the clock
 * of the session's own place. A cutoff of 0 is the start itself.
 */
export function cutoffText(date: string, start: string, cutoffMinutes: number): string {
  if (cutoffMinutes <= 0) return "受付は開始まで";
  const at = new Date(Date.parse(`${date}T${start}:00Z`) - cutoffMinutes * 60_000);
  const part = (value: number) => String(value).padStart(2, "0");
  return `受付は ${at.getUTCMonth() + 1}/${at.getUTCDate()} ${part(at.getUTCHours())}:${part(at.getUTCMinutes())} まで`;
}

/** The sessions that are open and still ahead, from the calendar's own data, nearest first. */
export function nextSessions(data: Pick<HostCalendarData, "occurrences">, today: string, limit = SHOWN): Session[] {
  return data.occurrences
    .filter((item) => item.status === "OPEN" && item.localDate >= today && item.availabilityReason === "AVAILABLE")
    .sort((a, b) => `${a.localDate}T${a.localStartTime}`.localeCompare(`${b.localDate}T${b.localStartTime}`) || a.id.localeCompare(b.id))
    .slice(0, limit)
    .map((item) => ({ id: item.id, date: item.localDate, start: item.localStartTime, durationMinutes: item.durationMinutes, title: item.experienceTitle, seatsLeft: item.availableSeats ?? null, cutoffMinutes: item.bookingCutoffMinutes }));
}

/**
 * これから with no booking (#838): no frame, one photo and one sentence, then the sessions that are open (so the host sees the
 * list is empty because nobody has booked yet, not because nothing is for sale) and the way to the calendar.
 * The photo is the host's own cover when there is one; nothing else is shown in its place.
 */
export function HostBookingsEmpty({ providerId, providerDataId, today, cover, ownerPublishedExperience }: {
  providerId: string | null;
  providerDataId: string;
  today: string;
  cover: string | null;
  /** The OWNER's: whether a published experience exists (null for anyone who may not edit it). */
  ownerPublishedExperience: boolean | null;
}) {
  const [next, setNext] = useState<Next>({ status: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    const url = new URL("/host/calendar/data", location.origin);
    url.search = new URLSearchParams({ providerId: providerDataId, fromDate: today, toDate: addDays(today, LOOK_AHEAD_DAYS) }).toString();
    void fetch(url, { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("calendar");
        const data = (await response.json()) as HostCalendarData;
        setNext({ status: "done", sessions: nextSessions(data, today) });
      })
      .catch((error: unknown) => { if (!(error instanceof DOMException && error.name === "AbortError")) setNext({ status: "failed" }); });
    return () => controller.abort();
  }, [providerDataId, today]);
  return <HostBookingsEmptyView next={next} providerId={providerId} cover={cover} ownerPublishedExperience={ownerPublishedExperience} />;
}

/** What the empty list shows for what the calendar answered (apart from reading it, so it can be looked at and tested). */
export function HostBookingsEmptyView({ next, providerId, cover, ownerPublishedExperience }: { next: Next; providerId: string | null; cover: string | null; ownerPublishedExperience: boolean | null }) {
  const sessions = next.status === "done" ? next.sessions : [];
  const calendar = withProvider(HOST_CALENDAR_PATH, providerId);
  // Someone who may edit has one thing to do when nothing is open: add dates, or finish the experience first.
  const action = ownerPublishedExperience === false
    ? { label: "体験を仕上げる", href: withProvider(HOST_EXPERIENCES_PATH, providerId) }
    : { label: ownerPublishedExperience && sessions.length === 0 && next.status === "done" ? "開催日を追加" : "カレンダーを見る", href: calendar };
  return (
    <div>
      <HostEmptyState title="予約が入ると、ここに並びます" text={sessions.length ? "いま受け付けている開催です。" : "これからの予約はまだありません。"} photo={cover ? { src: cover, alt: "" } : undefined} />
      {next.status === "failed" ? <p role="status" className="text-meta mb-6 text-center text-muted">開催日を読み込めませんでした。カレンダーで確かめられます。</p> : null}
      {sessions.length ? (
        <ul aria-label="受け付けている開催" className="border-t border-line">
          {sessions.map((session) => (
            <li key={session.id}>
              <HostRow
                leading={<span className="block w-[72px]"><span className="text-section block tabular-nums">{shortDate(session.date)}</span><span className="text-meta text-muted">{weekdayJa(session.date)}曜</span></span>}
                title={session.title}
                meta={<span className="tabular-nums">{session.start} – {endTime(session.start, session.durationMinutes)} ・ {cutoffText(session.date, session.start, session.cutoffMinutes)}</span>}
                trailing={session.seatsLeft === null ? undefined : <span className="text-meta text-muted">あと{session.seatsLeft}人</span>}
                href={calendar}
              />
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-10 flex justify-center">
        <HostPrimaryAction href={action.href} variant="outline">{action.label}</HostPrimaryAction>
      </div>
    </div>
  );
}
