"use client";

import Link from "next/link";
import Image from "next/image";
import { HostBookingTodos } from "./HostBookingTodos";
import { HostCalendarDialog } from "./HostCalendarDialog";
import { requestTodos, type HomeTodo } from "@/host/home";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import type { HostAssignmentList } from "@niho-experience/experience-store";
import { cancelSiteBooking, loadMoreSiteBookingList } from "@/host/actions";
import { assignmentFor } from "@/host/assignments";
import {
  actionTime,
  approveBooking,
  BOOKING_FILTERS,
  bookingFilterOf,
  bookingGroups,
  bookingRowDetail,
  bookingsHref,
  bookingStatusLabel,
  cancelBooking,
  declineBooking,
  sessionHref,
  type BookingCancellation,
  type BookingExperience,
  type BookingGroup,
} from "@/host/bookings";
import { addDays, dateWithWeekdayJa, yen } from "@/host/format";
import { messagesHref } from "@/host/messages";
import { OTA_BOOKINGS_LIST_TEXT, otaStatusLabel } from "@/host/ota-bookings";
import { mergeSiteBookings, mergeSiteExperiences, SITE_BOOKING_LOAD_FAILED_TEXT } from "@/host/site-bookings";
import type { HostBooking } from "@/host/types";
import { useFocusAfterRender } from "./editor-parts";
import type { SiteCancelChoice } from "./HostSiteCancelDialogs";
import { HostAssignmentDetail, HostAssignments } from "./HostAssignments";
import { HostBookingDetail, type BookingConversationLink } from "./HostBookingDetail";
import { HostIcon } from "./HostIcon";
import { HostOtaBookingDetail, OtaSourceBadge } from "./HostOtaBookingDetail";
import { HostSubHeader } from "./HostSubHeader";
import { refreshHostBadges } from "./HostBadges";
import { consoleButtonClass, HOST_SURFACE } from "./host-ui";
import { HostPageBody, PageHead, StatusPill } from "./ui";
import { HOST_CALENDAR_PATH, HOST_EXPERIENCES_PATH, withProvider } from "@/lib/host/routes";

/** The list and one booking side by side from lg (64rem); below it, one of them at a time. */
const TWO_COLUMNS = "(min-width: 64rem)";
const DETAIL_HEADING = "booking-detail-heading";
const rowId = (id: string) => `booking-row-${id}`;

/** When an action happens (called from events, never while rendering). */
function actionNow(today: string): string {
  return actionTime(today, Date.now());
}

/** The select's experiences: one per public title. */
function experienceChoices(experiences: readonly BookingExperience[]): BookingExperience[] {
  const seen = new Set<string>();
  return experiences.filter((experience) => !seen.has(experience.title) && seen.add(experience.title));
}

/** A plain left click moves inside the screen; a click meant for a new tab or window follows the link as usual. */
function plainClick(event: MouseEvent): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

/** A session heading's words: its day and time, the experience and the seats. */
function SessionWords({ group }: { group: BookingGroup }) {
  return (
    <>
      <span className="shrink-0">{group.label}</span>
      <span className="sr-only"> · </span>
      <span className="min-w-0 flex-1 truncate text-muted">{group.title}</span>
      <span className="sr-only"> · </span>
      <span className="shrink-0 tabular-nums">{group.seats}</span>
    </>
  );
}

export interface HostBookingsProps {
  bookings: readonly HostBooking[];
  experiences: readonly BookingExperience[];
  /** The day the list counts from (YYYY-MM-DD, JST). */
  today: string;
  /** The moment actions are dated with: the preview's fixed one (mock mode), or null for the clock. */
  now: string | null;
  /** The URL's own `?providerId=` (when well formed), carried on every link. */
  providerId: string | null;
  /** The provider actually shown (not only the optional URL query). */
  providerDataId: string;
  supportPreview: boolean;
  supportHistoryEnabled: boolean;
  feeSummaryEnabled: boolean;
  /** 通訳を始める (#181): whether the translate BFF is open. */
  translateEnabled: boolean;
  /** OWNER's reservation-free interpreter entry, shown in the page heading when enabled. */
  standaloneTranslateHref?: string;
  /** Empty-list action. Only an OWNER may edit the experience or its dates. */
  ownerPublishedExperience?: boolean | null;
  upcomingTodos?: readonly HomeTodo[];
  /** A requested provider could not be opened; the selected fallback stays usable. */
  pageNotice?: string;
  translateRequiresOpenConsole?: boolean;
  /** Config gate for the Host OWNER's exact INDEPENDENT_10 date changes. */
  operatorBookingChangesAvailable?: boolean;
  /**
   * Bookings made on this site (#285 slice 8, experience DB, http mode): a session's heading opens their この回
   * (slice 8b), and the OWNER may cancel one with a full refund (slice 7). `nextCursor` reads the rest of the list
   * (続きを見る), null when it holds them all. `messages`: each booking leads to its messages with the guest (#285
   * slice 6b; メッセージ opens the booking's thread, or its empty one). `preview`: the preview's synthetic ones
   * (`?mock=site-bookings`), read only. Absent in mock mode otherwise.
   */
  live?: { nextCursor: string | null; hasMore?: boolean; messages?: boolean; preview?: boolean; readOnly?: boolean; canCancel?: boolean } | null;
  /**
   * Bookings made on reservation sites (#194 PR B, EXPERIENCE_OTA_GUEST_DETAILS_ENABLED): on the same list with their
   * site's badge, read only (their site keeps cancelling, refunding and the guest's messages). One opens with `?booking=`
   * or the push's `?ota=`. Their sessions open この回 like this site's. Absent while they are not shown.
   */
  ota?: { bookings: readonly HostBooking[]; experiences: readonly BookingExperience[] } | null;
  /**
   * 担当 (#535 v0, EXPERIENCE_OCCURRENCE_ASSIGNMENT_ENABLED): the occurrences of NIHO-managed requests that need an internal
   * assignee, and the ones this person is on. Absent while the flag is off or for someone who cannot serve.
   */
  assignments?: HostAssignmentList | null;
}

/**
 * 予約 (#90, mock v2 `screenBookings`): the list on the left with its filter chips and the
 * experience select, one booking on the right (PC, 400px, sticky). On phones the booking is a
 * sub screen of its own (`?booking=`): "‹ 予約" instead of the header and the tabs.
 *
 * The filter, the experience and the booking live in the URL and change with pushState, so
 * the page is not loaded again and the bookings keep what happened to them on this screen
 * (mock mode: 承認・お断り・取消 change them here only; the preview note says nothing is kept).
 * メッセージ leads to the booking's thread (#106). A session's heading opens its own screen (この回, #107).
 */
export function HostBookings({ bookings: initialBookings, experiences: initialExperiences, today, now, providerId, providerDataId, supportPreview, supportHistoryEnabled, feeSummaryEnabled, translateEnabled, standaloneTranslateHref, ownerPublishedExperience = null, upcomingTodos = [], pageNotice, translateRequiresOpenConsole, operatorBookingChangesAvailable = false, live = null, ota = null, assignments: initialAssignments = null }: HostBookingsProps) {
  const searchParams = useSearchParams();
  const [bookings, setBookings] = useState<readonly HostBooking[]>(initialBookings);
  /** Live: the experiences the loaded bookings name, and where the rest of the list starts (null once all are here). */
  const [experiences, setExperiences] = useState(initialExperiences);
  const [filterAnchor, setFilterAnchor] = useState<HTMLElement>();
  const [cursor, setCursor] = useState<string | null>(live?.nextCursor ?? null);
  const [more, setMore] = useState<{ busy: boolean; failed: string | null }>({ busy: false, failed: null });
  const [notice, setNotice] = useState<{ bookingId: string; text: string } | null>(null);
  /** 担当 (#535): changed by 対応する / 行けません / 担当を外れる, which answer with the list as it is now. */
  const [assignments, setAssignments] = useState<HostAssignmentList | null>(initialAssignments);
  /** 取り消して全額を返金する on a booking made here (#285 slice 7): the one being sent, and what failed. */
  const [siteCancel, setSiteCancel] = useState<{ bookingId: string; busy: boolean; error: string | null } | null>(null);
  const focusLater = useFocusAfterRender();
  const focusDetail = useRef(false);
  const lastOpened = useRef<string | null>(null);
  const listExperiences = useMemo(() => {
    return ota ? mergeSiteExperiences(experiences, ota.experiences) : experiences;
  }, [ota, experiences]);
  const otaRows = ota?.bookings ?? [];
  const rows: readonly HostBooking[] = [...bookings, ...otaRows];
  const pendingCount = cursor === null && !(live?.readOnly && live.hasMore) ? bookings.filter((booking) => booking.status === "pending").length : null;

  const filter = bookingFilterOf(searchParams.get("filter"));
  const choices = experienceChoices(listExperiences);
  const requestedExperience = listExperiences.find((experience) => experience.id === searchParams.get("experience")) ?? null;
  // The select's choice for that title, and every product with the same title.
  const experienceId = requestedExperience ? (choices.find((choice) => choice.title === requestedExperience.title)?.id ?? null) : null;
  const sameExperience = requestedExperience ? new Set(listExperiences.filter((experience) => experience.title === requestedExperience.title).map((experience) => experience.id)) : null;
  // `?ota=` is the push's link to an OTA booking (#194); `?booking=` names any booking of the list.
  const selectedId = searchParams.get("booking") || searchParams.get("ota") || null;
  const sub = selectedId !== null;
  const query = { providerId, filter, experience: experienceId } as const;
  const listHref = bookingsHref(query);

  const filteredRows = sameExperience ? rows.filter((row) => sameExperience.has(row.experienceId)) : rows;
  const groups = bookingGroups(filteredRows, listExperiences, { filter, experienceId: null }, today);
  const tomorrow = addDays(today, 1);
  const daySection = (date: string) => date === today ? "今日" : date === tomorrow ? "明日" : "これから";
  const todos = filter === "upcoming" && !sub ? [
    ...requestTodos(listExperiences, filteredRows, today, now ?? actionNow(today)),
    ...upcomingTodos,
  ] : [];
  const selected = selectedId ? (bookings.find((booking) => booking.id === selectedId) ?? otaRows.find((booking) => booking.id === selectedId.toLowerCase()) ?? null) : null;
  const first = groups[0]?.bookings[0] ?? null;
  /** From lg the first booking shows until one is chosen; below lg the list does. */
  const shown = sub ? selected : first;
  const shownId = shown?.id ?? null;
  const titleOf = (id: string) => listExperiences.find((experience) => experience.id === id)?.title ?? "";
  /** The booking's thread, or the way to start one while the guest can still be written to. */
  const conversationOf = (booking: HostBooking): BookingConversationLink | null => {
    // This site's bookings (#285 slice 6b): メッセージ opens the booking's thread, or its empty one.
    if (booking.site) return live?.messages && booking.site.salesKind !== "NIHO_SUPPORT_15" ? { href: messagesHref({ providerId, booking: booking.id }), last: null, lastUnknown: true } : null;
    return null;
  };

  // Below lg, opening a booking replaces the list: focus its name. Coming back puts focus on its row again.
  useEffect(() => {
    if (selectedId) {
      lastOpened.current = selectedId;
      if (focusDetail.current) document.getElementById(DETAIL_HEADING)?.focus();
      focusDetail.current = false;
      return;
    }
    const back = lastOpened.current;
    lastOpened.current = null;
    if (back && !window.matchMedia(TWO_COLUMNS).matches) document.getElementById(rowId(back))?.focus();
  }, [selectedId]);

  /** Another view of this screen, without loading the page again. */
  const move = (event: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (!plainClick(event)) return;
    event.preventDefault();
    window.history.pushState(null, "", href);
  };

  const open = (event: MouseEvent<HTMLAnchorElement>, id: string) => {
    if (!plainClick(event)) return;
    event.preventDefault();
    window.history.pushState(null, "", bookingsHref({ ...query, booking: id }));
    if (!window.matchMedia(TWO_COLUMNS).matches) {
      window.scrollTo(0, 0);
      focusDetail.current = true;
    }
  };

  /** Applies an action to one booking. One shown without being chosen (the first of the list) becomes the chosen one, so it stays on screen. */
  const change = (id: string, apply: (booking: HostBooking, at: string) => HostBooking): { before: HostBooking; after: HostBooking } | null => {
    const before = bookings.find((booking) => booking.id === id);
    if (!before) return null;
    const after = apply(before, now ?? actionNow(today));
    setBookings(bookings.map((booking) => (booking.id === id ? after : booking)));
    refreshHostBadges();
    if (selectedId !== id) window.history.replaceState(null, "", bookingsHref({ ...query, booking: id }));
    return { before, after };
  };

  /** 続きを見る: this site's next page joins the list (a booking already on it keeps what it holds). */
  const loadMore = async () => {
    if (!cursor || more.busy) return;
    setMore({ busy: true, failed: null });
    let result: Awaited<ReturnType<typeof loadMoreSiteBookingList>>;
    try {
      result = await loadMoreSiteBookingList({ providerId: providerDataId, cursor });
    } catch {
      setMore({ busy: false, failed: SITE_BOOKING_LOAD_FAILED_TEXT });
      return;
    }
    if (!result.ok) {
      setMore({ busy: false, failed: result.message });
      return;
    }
    setBookings((current) => mergeSiteBookings(current, result.bookings));
    setExperiences((current) => mergeSiteExperiences(current, result.experiences));
    setCursor(result.nextCursor);
    setMore({ busy: false, failed: null });
  };

  /**
   * Live: the OWNER cancels a booking made here with a full refund. The store answers the booking as it is now, which
   * replaces the one on the list. The command's UUID is new for each confirmation: a second confirmation of a booking
   * already cancelled changes nothing and says so.
   */
  const cancelSite = async (id: string, choice: SiteCancelChoice) => {
    if (siteCancel?.busy) return;
    setSiteCancel({ bookingId: id, busy: true, error: null });
    let result: Awaited<ReturnType<typeof cancelSiteBooking>>;
    try {
      result = await cancelSiteBooking({ providerId: providerDataId, bookingId: id, commandId: crypto.randomUUID(), reason: choice.reason, note: choice.note });
    } catch {
      setSiteCancel({ bookingId: id, busy: false, error: SITE_BOOKING_LOAD_FAILED_TEXT });
      return;
    }
    if (!result.ok) {
      setSiteCancel({ bookingId: id, busy: false, error: result.message });
      return;
    }
    const updated = result.booking;
    setBookings((current) => current.map((booking) => (booking.id === id ? updated : booking)));
    refreshHostBadges();
    if (selectedId !== id) window.history.replaceState(null, "", bookingsHref({ ...query, booking: id }));
    setSiteCancel(null);
    report(id, result.message);
  };

  /** After 承認・お断り・取消: the result in words, and focus on the booking's name (the button pressed is gone). */
  const report = (id: string, text: string) => {
    setNotice({ bookingId: id, text });
    focusLater(DETAIL_HEADING);
  };

  return (
    <>
      {sub ? <HostSubHeader backHref={listHref} backLabel="予約" title={rows.find((row) => row.id === selectedId)?.guest ?? "予約"} onBack={(event) => move(event, listHref)} /> : null}
      <HostPageBody>
        <div data-sub={sub ? "detail" : undefined} className="lg:grid lg:grid-cols-[minmax(0,1fr)_400px] lg:items-start lg:gap-5">
          <div className={`min-w-0 ${sub ? "max-lg:hidden" : ""}`}>
            <PageHead title="予約" dock={!sub}>
              {standaloneTranslateHref ? <Link href={standaloneTranslateHref} aria-label="通訳" className="grid size-11 place-items-center rounded-full bg-[#f2f2ef] text-xs font-bold hover:bg-line">通訳</Link> : null}
              {choices.length > 1 ? <button type="button" aria-label="絞り込み" aria-haspopup="dialog" aria-expanded={Boolean(filterAnchor)} onClick={(event) => setFilterAnchor(event.currentTarget)} className="grid size-11 place-items-center rounded-full bg-[#f2f2ef] hover:bg-line"><HostIcon name="settings" outline className="size-[22px]" /></button> : null}
            </PageHead>
            {filterAnchor ? <HostCalendarDialog title="絞り込み" anchor={filterAnchor} onClose={() => setFilterAnchor(undefined)}>
              <label className="grid gap-2 font-bold">体験
                <select aria-label="体験" value={experienceId ?? ""}
                  onChange={(event) => {
                    window.history.pushState(null, "", bookingsHref({ providerId, filter, experience: event.currentTarget.value || null }));
                    setFilterAnchor(undefined);
                  }}
                  className="block min-h-11 w-full min-w-0 rounded-[10px] border border-line-strong bg-canvas px-3 text-base text-ink">
                  <option value="">すべての体験</option>
                  {choices.map((experience) => <option key={experience.id} value={experience.id}>{experience.title}</option>)}
                </select>
              </label>
            </HostCalendarDialog> : null}
            {pageNotice ? <p role="alert" className="mb-4 rounded-2xl bg-warn-pale px-4 py-3 text-warn">{pageNotice}</p> : null}
            {live ? (
              <p className="mb-2.5 text-[0.8125rem] leading-normal text-ink-soft">
                {live.readOnly && !live.preview ? "予約は閲覧のみです。通訳の開始・参加状況・終了だけ行えます" : "このサイトで受けた予約です"}
              </p>
            ) : null}
            {ota ? <p className="mb-2.5 text-[0.8125rem] leading-normal text-ink-soft">{OTA_BOOKINGS_LIST_TEXT}</p> : null}
            {assignments ? <HostAssignments providerId={providerDataId} list={assignments} onList={setAssignments} /> : null}

            <ul aria-label="予約の絞り込み" className="-mx-1.5 mb-1.5 flex gap-2 overflow-x-auto p-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {BOOKING_FILTERS.map((item) => {
                const current = item.value === filter;
                const href = bookingsHref({ providerId, filter: item.value, experience: experienceId });
                return (
                  <li key={item.value} className="shrink-0">
                    <a
                      href={href}
                      aria-current={current ? "page" : undefined}
                      onClick={(event) => move(event, href)}
                      className={`inline-flex h-9 items-center rounded-full border px-3.5 text-[0.8125rem] font-bold whitespace-nowrap ${current ? "border-ink bg-ink text-white" : "border-line-strong bg-canvas text-ink-soft hover:bg-sand"}`}
                    >
                      {item.label}{item.value === "pending" && pendingCount ? ` ${pendingCount}` : ""}
                    </a>
                  </li>
                );
              })}
            </ul>

            {filter === "upcoming" && !sub ? <HostBookingTodos todos={todos} providerId={providerId} onApprove={(id) => {
              setBookings((current) => current.map((booking) => booking.id === id ? approveBooking(booking, now ?? actionNow(today)) : booking));
              refreshHostBadges();
            }} /> : null}
            <section aria-label="予約の一覧" className={`${HOST_SURFACE} overflow-hidden`}>
              {groups.length ? (
                groups.map((group, index) => (
                  <div key={group.key} className="border-t border-line first:border-t-0">
                    {filter === "upcoming" && (index === 0 || daySection(groups[index - 1]!.date) !== daySection(group.date)) ? <h2 className="px-3.5 pt-4 pb-2 text-lg font-bold md:px-4">{daySection(group.date)}</h2> : null}
                    {/* One session: its day and time, the experience and the seats its requests and bookings keep. It opens the session (この回), apart from the rows' bookings. */}
                    <h3 className="font-sans text-xs leading-normal font-extrabold tracking-normal text-ink-soft">
                      {group.bookings.every((row) => row.ota && !row.offerId) ? (
                        // An OTA booking waiting for staff has no session: the heading names it only.
                        <span className="flex min-h-9 items-center gap-2 bg-sand/60 px-3.5 py-2 md:px-4">
                          <SessionWords group={group} />
                        </span>
                      ) : (
                        <Link href={sessionHref({ providerId, ...group })} className="block bg-sand/60 hover:bg-sand focus-visible:outline-offset-[-3px]">
                          {filter === "upcoming" && group.date <= tomorrow ? <BookingSessionCard group={group} cover={listExperiences.find((experience) => experience.id === group.experience)?.coverUrl} /> : <span className="flex min-h-11 items-center gap-2 px-3.5 py-2 md:px-4"><SessionWords group={group} /><HostIcon name="chevronRight" className="size-3.5 text-muted" /></span>}
                        </Link>
                      )}
                    </h3>
                    <ul>
                      {group.bookings.map((booking) => {
                        const chosen = booking.id === selectedId;
                        // From lg, the booking shown on the right without being chosen is marked the same way.
                        const marked = chosen ? "bg-sand" : booking.id === shownId ? "hover:bg-sand/60 lg:bg-sand" : "hover:bg-sand/60";
                        return (
                          <li key={booking.id} className="border-t border-line">
                            <a
                              id={rowId(booking.id)}
                              href={bookingsHref({ ...query, booking: booking.id })}
                              aria-current={chosen ? "true" : undefined}
                              onClick={(event) => open(event, booking.id)}
                              className={`flex min-h-[52px] items-center gap-3 px-3.5 py-3 focus-visible:outline-offset-[-3px] md:px-4 ${marked}`}
                            >
                              <span className="min-w-0 flex-1">
                                <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                  <span className="text-[0.875rem] leading-[1.4] font-extrabold [overflow-wrap:anywhere]">{booking.guest}</span>
                                  {booking.ota ? <OtaSourceBadge site={booking.ota.siteLabel} /> : null}
                                </span>
                                <span className="block text-[0.78125rem] leading-normal text-muted">{bookingRowDetail(booking)}</span>
                              </span>
                              <StatusPill status={booking.ota ? otaStatusLabel(booking, today) : bookingStatusLabel(booking, today)} />
                              <HostIcon name="chevronRight" className="size-4 text-line-strong max-md:hidden" />
                            </a>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))
              ) : (
                <div className="px-4 py-10 text-center md:px-5">
                  <p className="text-lg font-bold">{filter === "upcoming" ? "これからの予約はまだありません" : rows.length ? "該当する予約はありません" : "まだ予約はありません"}</p>
                  {filter === "upcoming" && ownerPublishedExperience !== null ? <Link href={withProvider(ownerPublishedExperience ? HOST_CALENDAR_PATH : HOST_EXPERIENCES_PATH, providerId)} className={`${consoleButtonClass("primary", "sm")} mt-5`}>{ownerPublishedExperience ? "開催日を追加" : "体験を仕上げる"}</Link> : null}
                </div>
              )}
              {live && cursor ? (
                <div className="border-t border-line p-3">
                  {more.failed ? <p role="alert" className="mb-2 text-[0.8125rem] text-ink-soft">{more.failed}</p> : null}
                  <button type="button" disabled={more.busy} onClick={() => void loadMore()} className={consoleButtonClass("secondary", "sm")}>
                    {more.busy ? "読み込み中…" : "続きを見る"}
                  </button>
                </div>
              ) : null}
            </section>
          </div>

          <div className={`min-w-0 ${sub ? "" : "max-lg:hidden"} lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto`}>
            {sub ? (
              <>
                {/* The list, with the page's title, is hidden below lg while one booking is open. */}
                <h1 className="sr-only lg:hidden">予約</h1>
                <a href={listHref} onClick={(event) => move(event, listHref)} className="mb-3 hidden h-9 items-center pr-1.5 text-[0.9375rem] font-extrabold md:inline-flex lg:hidden">
                  <HostIcon name="chevronLeft" className="size-5" />
                  予約<span className="sr-only">へ戻る</span>
                </a>
              </>
            ) : null}
            {shown?.ota ? (
              <HostOtaBookingDetail key={shown.id} booking={shown} experienceTitle={titleOf(shown.experienceId)} today={today} headingId={DETAIL_HEADING} />
            ) : shown ? (
              <HostBookingDetail
                // Each booking starts with its dialogs closed.
                key={shown.id}
                booking={shown}
                experienceTitle={titleOf(shown.experienceId)}
                today={today}
                headingId={DETAIL_HEADING}
                notice={notice?.bookingId === shown.id ? notice.text : ""}
                conversation={conversationOf(shown)}
                providerId={providerDataId}
                supportPreview={supportPreview}
                supportHistoryEnabled={supportHistoryEnabled}
                feeSummaryEnabled={feeSummaryEnabled}
                translateEnabled={translateEnabled}
                translateRequiresOpenConsole={translateRequiresOpenConsole}
                bookingChangeEndpoint={operatorBookingChangesAvailable && shown.site?.salesKind === "INDEPENDENT_10" ? `/host/api/bookings/change?providerId=${encodeURIComponent(providerDataId)}` : undefined}
                assignment={(() => {
                  const found = assignmentFor(assignments, shown);
                  return found ? <HostAssignmentDetail providerId={providerDataId} found={found} onList={setAssignments} /> : null;
                })()}
                onApprove={() => {
                  if (change(shown.id, approveBooking)) report(shown.id, "申込を承認しました。予約が確定しました");
                }}
                onDecline={() => {
                  if (change(shown.id, declineBooking)) report(shown.id, "申込をお断りしました");
                }}
                onSiteCancel={live?.canCancel && shown.site && shown.site.salesKind !== "NIHO_SUPPORT_15" ? (choice) => void cancelSite(shown.id, choice) : undefined}
                siteCancel={siteCancel?.bookingId === shown.id ? siteCancel : undefined}
                onCancel={(cancellation: BookingCancellation) => {
                  const done = change(shown.id, (booking, at) => cancelBooking(booking, cancellation, at));
                  if (!done) return;
                  const refunded = done.after.refundedYen - done.before.refundedYen;
                  report(shown.id, refunded > 0 ? `予約を取り消し、${yen(refunded)} を返金しました` : "予約を取り消しました");
                }}
              />
            ) : sub ? (
              <section className={`${HOST_SURFACE} px-5 py-8`}>
                <h2 className="font-sans text-[0.9375rem] leading-normal font-extrabold tracking-normal">この予約は見つかりませんでした</h2>
                <p className="mt-1 text-ink-soft">一覧から選び直してください。</p>
              </section>
            ) : null}
          </div>
        </div>
      </HostPageBody>
    </>
  );
}


function BookingSessionCard({ group, cover }: { group: BookingGroup; cover?: string | null }) {
  const capacity = group.capacity && group.capacity <= 12 ? group.capacity : null;
  return <span className="flex items-center gap-3.5 px-3.5 py-3.5 md:px-4">
    <span className="min-w-0 flex-1">
      <span className="block text-sm font-normal">{dateWithWeekdayJa(group.date)}</span>
      <span className="block text-xl font-bold text-ink tabular-nums">{group.start}{group.bookings[0]?.end ? `–${group.bookings[0].end}` : ""}</span>
      <span className="block text-sm font-medium">{group.title}</span>
      <span className="inline-flex flex-wrap items-center gap-2 text-sm font-normal">
        {capacity ? <span aria-hidden="true" className="flex flex-wrap gap-1">{Array.from({ length: capacity }, (_, index) => <span key={index} className={`size-2 rounded-full border border-moss ${index < group.guests ? "bg-moss" : ""}`} />)}</span> : null}
        {capacity ? group.seats : `${group.guests}名`}
      </span>
    </span>
    {cover ? <Image src={cover} alt="" width={76} height={76} className="size-[76px] shrink-0 rounded-2xl object-cover" unoptimized /> : null}
  </span>;
}
