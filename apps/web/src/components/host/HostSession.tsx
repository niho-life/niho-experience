"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { actionTime, bookingsHref, bookingStatusLabel, respondByLabel } from "@/host/bookings";
import type { HostSessionView } from "@/host/console-data";
import { shortDateWithWeekdayJa, todayInJapan } from "@/host/format";
import { messagesHref } from "@/host/messages";
import {
  ATTENDANCE_CHOICES,
  ATTENDANCE_LOCKED_TEXT,
  attendanceCounts,
  attendanceNotice,
  attendanceSummary,
  canCancelSession,
  canRecordAttendance,
  cancelOutcomeText,
  cancelResultText,
  cancelSession,
  dietarySummary,
  guestOrigin,
  guestTags,
  guestWords,
  mergeCancelResults,
  NO_DIETARY_TEXT,
  NO_SHOW_NOTE,
  peopleShort,
  recordAttendance,
  sessionCancelPlan,
  sessionCancelTargets,
  sessionCountLines,
  sessionHeading,
  sessionPhase,
  sessionPhaseLine,
  sessionSections,
  telHref,
  type SessionCancelReason,
  type SessionCancelResult,
} from "@/host/session";
import { cancelSiteSession, recordOtaAttendance, recordSiteAttendance } from "@/host/actions";
import { asksToContact, isSiteCancelNotDone, isSiteCancelResultUnknown, SITE_BOOKING_PAYMENT_REVIEW_TEXT, SITE_CONTACT_ASK, SITE_SESSION_SUPPORT_TEXT, siteCancellationLines, siteOtaStayLines } from "@/host/site-bookings";
import { SITE_ATTENDANCE_FAILED_TEXT, siteSessionCountLines } from "@/host/site-sessions";
import type { HostAttendance, HostBooking } from "@/host/types";
import { DISABLED, useFocusAfterRender } from "./editor-parts";
import { DANGER_BUTTON } from "./HostBookingDialogs";
import { HostContactLink } from "./HostContactLink";
import { HostIcon } from "./HostIcon";
import { OtaSourceBadge } from "./HostOtaBookingDetail";
import { OTA_BOOKING_PENDING_TEXT, otaStatusLabel } from "@/host/ota-bookings";
import { SessionCancelDialog, SessionContactDialog, type SessionContact } from "./HostSessionDialogs";
import { SiteCancelResultUnknown, SiteSessionCancelDialog, type SiteCancelChoice } from "./HostSiteCancelDialogs";
import { HostSubHeader } from "./HostSubHeader";
import { consoleButtonClass, HOST_SURFACE } from "./host-ui";
import { HostPageBody, InitialAvatar, SectionTitle, StatusPill, SubPageHead } from "./ui";

const CANCELLED_HEADING = "session-cancelled";
/** This site's bookings: how often the screen's clock moves on, so 出欠 opens at the start without a reload. */
const CLOCK_MS = 30_000;
const NOTICE = "flex items-start gap-1.5 rounded-xl bg-leaf-pale px-3 py-2 text-meta   text-moss";
/** What did not happen (a cancellation the store did not carry out), and the guests a cancellation leaves booked elsewhere: a caution, not a success. */
const NOTICE_WARN = "rounded-xl bg-warn-pale px-3 py-2 text-meta text-warn [overflow-wrap:anywhere]";

export interface HostSessionProps {
  session: HostSessionView;
  /**
   * The moment the session is seen from (YYYY-MM-DDTHH:MM, JST; the preview's fixed one in mock mode): whether it has
   * started, and when an action is dated. This site's bookings move on from it with the time in Japan.
   */
  now: string;
  /** The URL's own `?providerId=` (when well formed), carried on every link. */
  providerId: string | null;
  pageNotice?: string;
  /**
   * Bookings made on this site (#285 slice 8b, experience DB, http mode): calling the session off cancels every
   * confirmed booking (paid bookings are refunded in full, slice 7, `providerId` is the provider shown). `messages`: each guest leads
   * to their booking's thread (slice 6b). `attendance`: 出欠 is kept in the experience DB (#107, its flag), sent for
   * `providerId`. Absent when only OTA bookings are shown.
   */
  site?: { providerId?: string; messages?: boolean; attendance?: boolean; preview?: true } | null;
  /**
   * Bookings made on reservation sites among the session's (#194 PR B): their guests with their site's badge and the
   * phone the site gave, never cancelled or written to from here (their site does that). `attendance`: their 出欠 is
   * kept in the experience DB (0039), sent for `site.providerId`.
   */
  ota?: { attendance: boolean } | null;
}

/** Label 72px + value, as a booking's 申込内容. */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[72px_minmax(0,1fr)] gap-2 py-[5px] text-body ">
      <dt className="text-label  text-muted">{label}</dt>
      <dd className="min-w-0 [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

/** A guest's food wishes and 支払い済み: words in small tags (not states: no dot). */
function Tags({ booking }: { booking: HostBooking }) {
  const tags = guestTags(booking);
  if (!tags.length) return null;
  return (
    <ul aria-label="タグ" className="mt-2 flex flex-wrap gap-1.5">
      {tags.map((tag) => (
        <li key={tag.label} className={["text-caption", (`inline-flex h-6 items-center rounded-full px-2.5   ${tag.tone === "food" ? "bg-leaf-pale text-moss" : "bg-sand text-muted"}`)].filter(Boolean).join(" ")}>
          {tag.label}
        </li>
      ))}
    </ul>
  );
}

/** 申込メモ and the answers, in the guest's own words, in full: nothing a guest wrote about food or health is cut (#838). */
function Words({ booking }: { booking: HostBooking }) {
  const { note, answers } = guestWords(booking);
  if (!note && !answers.length) return null;
  return (
    <div lang={booking.language} className="mt-2 flex flex-col gap-1 rounded-xl bg-sand/60 px-3 py-2 text-body ">
      {note ? <p className="whitespace-pre-line [overflow-wrap:anywhere]">{note}</p> : null}
      {answers.map((answer, index) => (
        <p key={index} className="whitespace-pre-line [overflow-wrap:anywhere]">
          <span className="text-meta text-muted">{answer.question} </span>
          {answer.answer}
        </p>
      ))}
    </div>
  );
}

const SEGMENT = "inline-flex h-11 items-center justify-center gap-1 rounded-full border px-3 text-caption ";

/**
 * 来た / 来なかった: 44px toggles, both unpressed while 未記録; disabled before the start, and while a mark is being
 * kept (`saving`, this site's bookings). `noShowNote`: what 来なかった means for the guest, where it is so.
 */
function Attendance({ booking, open, saving = false, noShowNote = true, onMark }: { booking: HostBooking; open: boolean; saving?: boolean; noShowNote?: boolean; onMark: (value: HostAttendance) => void }) {
  return (
    <>
      <div role="group" aria-label={`${booking.guest} さんの出欠`} aria-busy={saving || undefined} className="mt-3 grid max-w-[320px] grid-cols-2 gap-2">
        {ATTENDANCE_CHOICES.map((choice) => {
          const pressed = booking.attendance === choice.value;
          return (
            <button
              key={choice.value}
              type="button"
              aria-pressed={pressed}
              disabled={!open || saving}
              onClick={() => onMark(choice.value)}
              className={`${SEGMENT} ${DISABLED} ${pressed ? (choice.value === "attended" ? "border-moss bg-leaf-pale text-moss" : "border-ink-soft bg-sand text-ink") : "border-line-strong bg-canvas text-muted hover:bg-sand"}`}
            >
              {pressed ? <HostIcon name="check" className="size-4" /> : null}
              {choice.label}
            </button>
          );
        })}
      </div>
      {saving ? <p className="mt-1.5 text-meta text-muted">記録しています…</p> : booking.attendance === "no_show" && noShowNote ? <p className="mt-1.5 text-meta text-muted">{NO_SHOW_NOTE}</p> : null}
    </>
  );
}

/** An OTA booking its site has not confirmed yet (#194): its pill and why there is no attendance. */
function OtaPending({ booking, today }: { booking: HostBooking; today: string }) {
  return (
    <div className="mt-2.5">
      <StatusPill status={otaStatusLabel(booking, today)} />
      <p className="mt-1.5 text-meta   text-warn">{OTA_BOOKING_PENDING_TEXT} 確定するまで出欠は付けられません。</p>
    </div>
  );
}

/**
 * One guest: who, how many, from where, how to reach them on the day, what to look out for, and the way to their
 * thread (`messageHref` null where there is none).
 */
function GuestRow({ booking, messageHref, aside, children }: { booking: HostBooking; messageHref: string | null; aside?: ReactNode; children?: (nameId: string) => ReactNode }) {
  const nameId = `guest-${booking.id}`;
  return (
    <li className="border-t border-line px-4 py-3.5 first:border-t-0 md:px-5">
      <div className="flex items-start gap-3">
        <InitialAvatar name={booking.guest} className="mt-0.5 size-9 text-meta" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
            <div className="min-w-0 flex-[1_1_160px]">
              <h3 id={nameId} className="font-sans text-heading    [overflow-wrap:anywhere]">
                {booking.guest}
              </h3>
              <p className="text-meta  text-muted">
                {peopleShort(booking)} · {guestOrigin(booking)}
                {booking.phone ? (
                  <>
                    {" · "}
                    <a href={telHref(booking.phone)} className="text-action  whitespace-nowrap text-moss underline underline-offset-2">
                      <span className="sr-only">電話 </span>
                      {booking.phone}
                    </a>
                  </>
                ) : null}
              </p>
              {aside}
            </div>
            {messageHref ? (
              <Link href={messageHref} aria-describedby={nameId} className={consoleButtonClass("secondary", "sm")}>
                メッセージ
              </Link>
            ) : null}
          </div>
          <Tags booking={booking} />
          <Words booking={booking} />
          {children?.(nameId)}
        </div>
      </div>
    </li>
  );
}

/**
 * この回 (#107, the journey mock's H3): one session on the day. Its times, guests, meeting line
 * and food wishes; each booking's guest with their phone (when they gave one, only here), their
 * words and 来た / 来なかった from the start; the requests apart, answered in 予約; 参加者に連絡する
 * (one thread at a time, #106) and, before the start, この回を中止.
 *
 * Mock mode: attendance and the cancellation change this screen only (the preview note says
 * nothing is kept), and no booking fails to cancel. TODO(#87): send them to NIHO
 * (niho-app#19321) and show what it reads back, with NIHO's result for each booking.
 *
 * This site's bookings (`site`, #285 slices 8b and 7): the guests with their phones, words and payments under review
 * (確認待ち, counted with the participants as the booking list counts them), and, before the start, この回を中止 with paid bookings refunded;
 * afterwards each guest's row says how their booking was cancelled and where its refund is. With `site.attendance`
 * (#107) the capacity and 来た / 来なかった, kept in the experience DB one booking at a time: the screen shows what the
 * store kept, and a failure leaves the mark as it was.
 */
export function HostSession({ session, now, providerId, site = null, ota = null, pageNotice }: HostSessionProps) {
  const [bookings, setBookings] = useState<readonly HostBooking[]>(session.bookings);
  const [notice, setNotice] = useState("");
  /** The notice is a caution (the action did not happen), not a success. */
  const [noticeWarn, setNoticeWarn] = useState(false);
  /** After この回を中止: the reservation sites' guests who stay booked there, one line for each site (#865). */
  const [otaStay, setOtaStay] = useState<readonly string[]>([]);
  const [cancellation, setCancellation] = useState<{ reason: SessionCancelReason; results: SessionCancelResult[] } | null>(null);
  const [asking, setAsking] = useState<"contact" | "cancel" | "siteCancel" | null>(null);
  /**
   * この回を中止 of this site's bookings (#285 slice 7): while it is sent, and what failed. `unknown`: it was sent and its
   * result is not known (#865), so it is not offered again until the host reads the state.
   */
  const [siteCancel, setSiteCancel] = useState<{ busy: boolean; error: string | null; unknown: boolean }>({ busy: false, error: null, unknown: false });
  /** 出欠 of this site's bookings (#107): the bookings whose mark is being kept, and the last failure. */
  const [saving, setSaving] = useState<ReadonlySet<string>>(() => new Set());
  const [attendanceError, setAttendanceError] = useState("");
  const focusLater = useFocusAfterRender();
  // The moment the screen stands at: the page's for the preview (fixed) and the first render; this site's bookings
  // follow the time in Japan from then on (the store still decides by its own clock).
  const [clock, setClock] = useState(now);
  const live = site !== null && !site.preview;
  useEffect(() => {
    if (!live) return;
    const tick = () => {
      const at = Date.now();
      setClock(actionTime(todayInJapan(at), at));
    };
    const timer = window.setInterval(tick, CLOCK_MS);
    return () => window.clearInterval(timer);
  }, [live]);

  const heading = sessionHeading(session);
  const backHref = bookingsHref({ providerId });
  const phase = sessionPhase(session, clock);
  const today = clock.slice(0, 10);
  const { participants, requests } = sessionSections(session.bookings, bookings);
  const counts = site ? siteSessionCountLines(bookings, session.capacity) : sessionCountLines(bookings, session.capacity);
  // 出欠 is recorded in mock mode (on this screen) and for this site's bookings where it is kept (#107), and for the OTA
  // ones where theirs is (#194).
  const recordsAttendance = !site || Boolean(site.providerId && (site.attendance || (ota?.attendance && bookings.some((booking) => booking.ota))));
  const dietary = dietarySummary(bookings);
  // An OTA booking its site has not confirmed takes no mark (#194).
  const attendance = attendanceCounts(bookings.filter((booking) => !booking.ota?.pending));
  const failed = cancellation?.results.filter((result) => !result.ok) ?? [];

  const messageHref = (booking: HostBooking) => {
    // An OTA booking's guest is written to on its site (#194).
    if (booking.ota || booking.site?.salesKind === "NIHO_SUPPORT_15") return null;
    // This site's bookings (#285 slice 6b): the booking's thread, or its empty one, among this site's threads.
    return site?.messages ? messagesHref({ providerId, booking: booking.id }) : null;
  };
  const contacts: SessionContact[] = [...participants, ...requests].flatMap((booking) => {
    const href = messageHref(booking);
    return href ? [{ id: booking.id, guest: booking.guest, people: `${booking.guests}人`, status: booking.status === "confirmed" ? null : bookingStatusLabel(booking, today), href }] : [];
  });
  // OTA bookings are cancelled on their site (#194): calling the session off here leaves them as they are.
  const own = bookings.filter((booking) => !booking.ota);
  const otaGuests = bookings.length - own.length;
  // This site's bookings are called off with their own action (paid bookings are refunded by the store), below.
  const cancellable = !site && canCancelSession(own, phase, cancellation !== null);
  const siteConfirmed = site ? own.filter((booking) => booking.status === "confirmed") : [];
  const hasOfficeBooking = siteConfirmed.some((booking) => booking.site?.salesKind === "NIHO_SUPPORT_15");
  const siteCancellable = !site?.preview && Boolean(site?.providerId) && phase === "before" && siteConfirmed.length > 0 && !hasOfficeBooking;
  const siteRefundYen = siteConfirmed.reduce((total, booking) => total + booking.amountYen, 0);
  const siteCancellationLabel = siteRefundYen === 0
    ? "この回を中止する（無料予約を取り消す）"
    : siteConfirmed.some((booking) => booking.amountYen === 0)
      ? "この回を中止する（有料予約は全額返金）"
      : "この回を中止する（全員に全額返金）";

  const showNotice = (text: string, warn = false) => {
    setNotice(text);
    setNoticeWarn(warn);
  };

  /** Live: the OWNER calls the session off; the store answers the session as it is now. */
  const cancelSite = async (choice: SiteCancelChoice) => {
    if (!site?.providerId || siteCancel.busy || siteCancel.unknown) return;
    setSiteCancel({ busy: true, error: null, unknown: false });
    let result: Awaited<ReturnType<typeof cancelSiteSession>>;
    try {
      result = await cancelSiteSession({
        providerId: site.providerId, date: session.date, start: session.start, experience: session.experienceId, offer: session.offerId,
        commandId: crypto.randomUUID(), reason: choice.reason, note: choice.note,
      });
    } catch {
      // Sent, and the answer was lost: it may have gone through with its refunds (#865).
      setSiteCancel({ busy: false, error: null, unknown: true });
      return;
    }
    if (!result.ok) {
      setSiteCancel({ busy: false, ...(isSiteCancelResultUnknown(result.message) ? { error: null, unknown: true } : { error: result.message, unknown: false }) });
      return;
    }
    // The store answers this site's bookings; the OTA ones stay as they were.
    if (result.session) setBookings([...result.session.bookings, ...bookings.filter((booking) => booking.ota)]);
    setSiteCancel({ busy: false, error: null, unknown: false });
    const notDone = isSiteCancelNotDone(result.message);
    showNotice(result.message, notDone);
    // What this cancels is this site's bookings only: say which guests stay booked on their reservation sites.
    setOtaStay(notDone ? [] : siteOtaStayLines(bookings));
  };

  const mark = (id: string, value: HostAttendance) => {
    const booking = bookings.find((item) => item.id === id);
    if (!booking || booking.ota?.pending || !canRecordAttendance(booking, phase)) return;
    if (site) {
      void markSite(booking, value);
      return;
    }
    setBookings(bookings.map((item) => (item.id === id ? recordAttendance(item, value, phase) : item)));
    showNotice(attendanceNotice(booking, value));
  };

  /** Live (#107): the store keeps the mark once the session has started by its clock; the row shows what it kept. */
  const markSite = async (booking: HostBooking, value: HostAttendance) => {
    if (!site?.providerId || saving.has(booking.id)) return;
    setSaving((current) => new Set(current).add(booking.id));
    setAttendanceError("");
    let result: Awaited<ReturnType<typeof recordSiteAttendance>>;
    try {
      result = booking.ota
        ? await recordOtaAttendance({ providerId: site.providerId, ref: booking.id, attendance: value })
        : await recordSiteAttendance({ providerId: site.providerId, bookingId: booking.id, attendance: value });
    } catch {
      result = { ok: false, message: SITE_ATTENDANCE_FAILED_TEXT };
    }
    setSaving((current) => {
      const next = new Set(current);
      next.delete(booking.id);
      return next;
    });
    if (!result.ok) {
      setAttendanceError(`${booking.guest} さん: ${result.message}`);
      return;
    }
    const kept = result.attendance;
    setBookings((current) => current.map((item) => (item.id === booking.id ? { ...item, attendance: kept } : item)));
    showNotice(kept ? attendanceNotice(booking, kept) : "");
  };

  /** 中止, or 失敗した予約をもう一度: only what is still to cancel is tried, and each booking's latest result is kept. */
  const cancel = (reason: SessionCancelReason) => {
    const done = cancelSession(own, reason, now);
    const results = cancellation ? mergeCancelResults(cancellation.results, done.results) : done.results;
    setBookings(bookings.map((booking) => done.bookings.find((item) => item.id === booking.id) ?? booking));
    setCancellation({ reason, results });
    focusLater(CANCELLED_HEADING);
  };

  return (
    <>
      <HostSubHeader backHref={backHref} backLabel="予約" title={heading} />
      <HostPageBody>
        <SubPageHead backHref={backHref} backLabel="予約" title={heading} />
        {pageNotice ? <p role="alert" className="mb-4 rounded-2xl bg-warn-pale px-4 py-3 text-warn">{pageNotice}</p> : null}
        {/* Said only where it tells the host something: reservation sites' guests are cancelled on their sites, and where they are not read at all, that they do not appear (#865). */}
        {otaGuests ? (
          <p className="mb-2.5 text-body  text-muted">
            {site && !own.length ? "予約サイトで受けた予約です。取消・返金・予約者とのやりとりは、その予約サイトで行ってください" : "予約サイトの予約の取消・連絡は、その予約サイトで行ってください"}
          </p>
        ) : site && !ota ? (
          <p className="mb-2.5 text-body  text-muted">ほかの予約サイトの予約は、ここには出ません</p>
        ) : null}

        {/* 中止 and its result for each booking. The status line stays in place so the result is announced. */}
        <section aria-labelledby={cancellation ? CANCELLED_HEADING : undefined} className={cancellation ? "mb-3.5 rounded-2xl border border-danger/20 bg-danger-pale px-4 py-3.5 md:px-5" : ""}>
          {cancellation ? (
            <h2 id={CANCELLED_HEADING} tabIndex={-1} className="font-sans text-section    text-danger focus:outline-none">
              中止しました · 新しい予約は受け付けません
            </h2>
          ) : null}
          <p role="status" className={["text-body", (cancellation ? "mt-1   " : "sr-only")].filter(Boolean).join(" ")}>
            {cancellation ? cancelOutcomeText(cancellation.results) : ""}
          </p>
          {cancellation ? (
            <>
              <ul aria-label="予約ごとの結果" className="mt-2">
                {cancellation.results.map((result) => (
                  <li key={result.bookingId} className="flex flex-wrap items-baseline justify-between gap-x-3 border-t border-danger/15 py-2 text-meta ">
                    <span className="text-label  [overflow-wrap:anywhere]">{result.guest}</span>
                    <span className={["text-label", (result.ok ? "text-ink" : " text-danger")].filter(Boolean).join(" ")}>{cancelResultText(result)}</span>
                  </li>
                ))}
              </ul>
              {failed.length ? (
                <button type="button" onClick={() => cancel(cancellation.reason)} className={consoleButtonClass("secondary", "md", "mt-2")}>
                  失敗した予約をもう一度
                </button>
              ) : null}
            </>
          ) : null}
        </section>

        <section aria-labelledby="session-summary" className={`${HOST_SURFACE} px-4 pt-4 pb-3 md:px-5`}>
          <div className="mb-1 flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1">
            <SectionTitle id="session-summary">この回</SectionTitle>
            {cancellation ? (
              <p className="text-meta  text-danger">中止</p>
            ) : (
              <p className={["text-meta", (`  ${phase === "before" ? "text-muted" : "text-moss"}`)].filter(Boolean).join(" ")}>{sessionPhaseLine(session, clock)}</p>
            )}
          </div>
          <dl>
            <Row label="時間">
              <span className="text-label  tabular-nums">
                {session.start}–{session.end}
              </span>{" "}
              · {session.offer}
            </Row>
            <Row label="人数">
              <span className="text-label block ">{counts.main}</span>
              {counts.pending ? <span className="text-label block  text-warn">{counts.pending}</span> : null}
            </Row>
            {session.meetingArea ? (
              <Row label="集合">
                <span lang="en">{session.meetingArea}</span>
              </Row>
            ) : null}
            {/* This site's bookings keep food wishes only among the answers, shown with each guest; and no attendance. */}
            {site ? null : <Row label="食べもの">{dietary || <span className="text-muted">{NO_DIETARY_TEXT}</span>}</Row>}
            {phase !== "before" && recordsAttendance ? <Row label="出欠">{attendanceSummary(attendance)}</Row> : null}
          </dl>
        </section>

        <section aria-labelledby="session-guests" className={`${HOST_SURFACE} mt-3.5`}>
          <div className="px-4 pt-4 pb-2 md:px-5">
            <SectionTitle id="session-guests">参加者</SectionTitle>
            {phase === "before" && recordsAttendance && participants.some((booking) => booking.status === "confirmed") ? <p className="mt-0.5 text-meta text-muted">出欠は{ATTENDANCE_LOCKED_TEXT}</p> : null}
          </div>
          {attendanceError ? <p role="alert" className="mx-4 mb-2 text-body   text-danger md:mx-5">{attendanceError}</p> : null}
          {notice && noticeWarn ? (
            <p role="alert" className={`${NOTICE_WARN} mx-4 mb-2 md:mx-5`}>{notice}{asksToContact(notice) ? <> <HostContactLink /></> : null}</p>
          ) : (
            <p role="status" className={notice ? `${NOTICE} mx-4 mb-2 md:mx-5` : "sr-only"}>
              {notice ? (
                <>
                  <HostIcon name="check" className="mt-0.5 size-4" />
                  {notice}
                </>
              ) : null}
            </p>
          )}
          {otaStay.length ? (
            <ul aria-label="予約サイトの予約はそのままです" className={`${NOTICE_WARN} mx-4 mb-2 md:mx-5`}>
              {otaStay.map((line) => <li key={line}>{line}</li>)}
            </ul>
          ) : null}
          {participants.length ? (
            <ul>
              {participants.map((booking) => (
                <GuestRow
                  key={booking.id}
                  booking={booking}
                  messageHref={messageHref(booking)}
                  aside={booking.ota ? <p className="mt-1 flex flex-wrap items-center gap-1.5"><OtaSourceBadge site={booking.ota.siteLabel} />{booking.ota.bookingReference ? <span className="text-meta text-muted">予約番号 {booking.ota.bookingReference}</span> : null}</p> : null}
                >
                  {() =>
                    site ? (
                      // A payment under review: paid after the hold ended, with no seat kept.
                      booking.status === "payment_review" ? (
                        <div className="mt-2.5">
                          <StatusPill status={bookingStatusLabel(booking, today)} />
                          <p className="mt-1.5 text-meta   text-warn">{SITE_BOOKING_PAYMENT_REVIEW_TEXT}</p>
                        </div>
                      ) : booking.status === "cancelled" ? (
                        // Cancelled on this screen (この回を中止): how it went for this booking, and where its refund is.
                        <div className="mt-2.5">
                          <StatusPill status={bookingStatusLabel(booking, today)} />
                          <ul aria-label="取消と返金" className="mt-1.5 text-meta ">
                            {siteCancellationLines(booking).map((line) => (
                              <li key={line} className={["text-label", (line.startsWith("返金に失敗") ? " text-danger" : "text-ink")].filter(Boolean).join(" ")}>{line}</li>
                            ))}
                          </ul>
                        </div>
                      ) : booking.ota?.pending ? (
                        // Not confirmed by its site yet (#194): no attendance until it is.
                        <OtaPending booking={booking} today={today} />
                      ) : (booking.ota ? ota?.attendance && site.providerId : site.attendance && site.providerId) ? (
                        // 来なかった keeps the guest's thanks and review request as they are: nothing here holds them back yet.
                        <Attendance booking={booking} open={canRecordAttendance(booking, phase)} saving={saving.has(booking.id)} noShowNote={false} onMark={(value) => mark(booking.id, value)} />
                      ) : null
                    ) : booking.ota?.pending ? (
                      <OtaPending booking={booking} today={today} />
                    ) : booking.status === "confirmed" ? (
                      <Attendance booking={booking} open={canRecordAttendance(booking, phase)} onMark={(value) => mark(booking.id, value)} />
                    ) : (
                      <div className="mt-2.5">
                        <StatusPill status={bookingStatusLabel(booking, today)} />
                      </div>
                    )
                  }
                </GuestRow>
              ))}
            </ul>
          ) : (
            <p className="px-4 pb-4 text-muted md:px-5">確定した参加者はいません。</p>
          )}
        </section>

        {requests.length ? (
          <section aria-labelledby="session-requests" className={`${HOST_SURFACE} mt-3.5`}>
            <div className="px-4 pt-4 pb-2 md:px-5">
              <SectionTitle id="session-requests">承認待ち</SectionTitle>
              <p className="mt-0.5 text-meta text-muted">承認とお断りは予約の詳細で行います。</p>
            </div>
            <ul>
              {requests.map((booking) => (
                <GuestRow
                  key={booking.id}
                  booking={booking}
                  messageHref={messageHref(booking)}
                  aside={booking.status === "pending" && booking.respondBy ? <p className="text-meta   text-warn">承認期限 {respondByLabel(booking.respondBy, today)}</p> : null}
                >
                  {(nameId) =>
                    booking.status === "pending" ? (
                      <Link href={bookingsHref({ providerId, booking: booking.id })} aria-describedby={nameId} className={consoleButtonClass("secondary", "sm", "mt-2.5")}>
                        予約の詳細で承認する
                      </Link>
                    ) : (
                      <div className="mt-2.5">
                        <StatusPill status={bookingStatusLabel(booking, today)} />
                      </div>
                    )
                  }
                </GuestRow>
              ))}
            </ul>
          </section>
        ) : null}

        {site && own.length ? (
          <div className="mt-5">
            {siteCancel.unknown ? (
              // Sent, result not known: the same cancellation is not offered again until the state is read (#865).
              <div className="mb-2"><SiteCancelResultUnknown /></div>
            ) : (
              <>
                {siteCancel.error ? <p role="alert" className="mb-2 text-body   text-danger">{siteCancel.error}</p> : null}
                {siteCancellable ? (
                  <button type="button" disabled={siteCancel.busy} aria-busy={siteCancel.busy || undefined} onClick={() => setAsking("siteCancel")} className={`${DANGER_BUTTON} mb-2 max-md:w-full`}>
                    {siteCancel.busy ? "中止しています…" : siteCancellationLabel}
                  </button>
                ) : null}
              </>
            )}
            <p className="text-body  text-muted">{hasOfficeBooking ? `開催中止を検討する場合は、${SITE_CONTACT_ASK}。` : SITE_SESSION_SUPPORT_TEXT} <HostContactLink /></p>
          </div>
        ) : null}
        {contacts.length || cancellable ? (
          <div className="mt-5 flex flex-col gap-2.5 md:flex-row md:flex-wrap">
            {contacts.length ? (
              <button type="button" onClick={() => setAsking("contact")} className={consoleButtonClass("secondary", "md", "max-md:w-full")}>
                参加者に連絡する
              </button>
            ) : null}
            {cancellable ? (
              <button type="button" onClick={() => setAsking("cancel")} className={`${DANGER_BUTTON} max-md:w-full`}>
                この回を中止する（雨天・急病など）
              </button>
            ) : null}
          </div>
        ) : null}
      </HostPageBody>

      {asking === "contact" ? <SessionContactDialog contacts={contacts} onClose={() => setAsking(null)} /> : null}
      {asking === "siteCancel" ? (
        <SiteSessionCancelDialog
          when={`${shortDateWithWeekdayJa(session.date)}${session.start}`}
          bookings={siteConfirmed.length}
          refundYen={siteRefundYen}
          otaStay={siteOtaStayLines(bookings)}
          onConfirm={(choice) => void cancelSite(choice)}
          onClose={() => setAsking(null)}
        />
      ) : null}
      {asking === "cancel" ? (
        <SessionCancelDialog
          when={`${shortDateWithWeekdayJa(session.date)}${session.start}`}
          plan={sessionCancelPlan(sessionCancelTargets(bookings))}
          onConfirm={cancel}
          onClose={() => setAsking(null)}
        />
      ) : null}
    </>
  );
}
