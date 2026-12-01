"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState, type MouseEvent } from "react";
import type { HostAssignmentList } from "@niho-experience/experience-store";
import { cancelSiteBooking, loadMoreSiteBookingList } from "@/host/actions";
import { assignmentFor } from "@/host/assignments";
import { bookingNeeds, bookingWaiting } from "@/host/booking-needs";
import {
  actionTime,
  approveBooking,
  BOOKING_FILTERS,
  bookingDays,
  bookingFilterOf,
  bookingGroups,
  bookingsEmptyTitle,
  bookingsHref,
  sessionHref,
  sessionOfBooking,
  cancelBooking,
  declineBooking,
  type BookingCancellation,
  type BookingExperience,
  type BookingFilter,
} from "@/host/bookings";
import type { HomeTodo } from "@/host/home";
import { yen } from "@/host/format";
import { messagesHref } from "@/host/messages";
import { OTA_BOOKINGS_LIST_TEXT } from "@/host/ota-bookings";
import { isSiteCancelNotDone, isSiteCancelResultUnknown, mergeSiteBookings, mergeSiteExperiences, SITE_BOOKING_LOAD_FAILED_TEXT } from "@/host/site-bookings";
import type { HostBooking } from "@/host/types";
import { HOST_BOOKINGS_PATH } from "@/lib/host/routes";
import { useFocusAfterRender } from "./editor-parts";
import type { SiteCancelChoice } from "./HostSiteCancelDialogs";
import { HostAssignmentDetail, HostAssignments } from "./HostAssignments";
import { HostBookingDetail, type BookingConversationLink } from "./HostBookingDetail";
import { HostBookingsDays } from "./HostBookingsDays";
import { HostBookingsEmpty } from "./HostBookingsEmpty";
import { HostBookingTodos } from "./HostBookingTodos";
import { HostBookingWaiting } from "./HostBookingWaiting";
import { HostCalendarDialog } from "./HostCalendarDialog";
import { HostEmptyState } from "./HostEmptyState";
import { HostHeadingActions } from "./HostHeadingActions";
import { HostIcon } from "./HostIcon";
import { HostNotice } from "./HostNotice";
import { HostOtaBookingDetail } from "./HostOtaBookingDetail";
import { HostPrimaryAction } from "./HostPrimaryAction";
import { HostSegmented } from "./HostSegmented";
import { HostSidePanel } from "./HostSidePanel";
import { HostTranslatePanelStateProvider } from "./HostTranslatePanel";
import { hostActionClass } from "./host-ui";
import { refreshHostBadges } from "./HostBadges";
import { HostPageBody } from "./ui";

const DETAIL_HEADING = "booking-detail-heading";
/** The history entry that opened a booking from this screen (see keepInPage). */
const BOOKING_OPEN = "nihoBookingOpen";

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
 * 予約 (#90, #838, host-airy-v1 `Bookings`): これから・過去・取消済み, and on これから the 要対応 first (the requests, the payments and
 * refunds, what reservation sites sent, the 担当 to take), then the days with the guests who are coming and what they wrote.
 * A booking is chosen by the host and opens beside the list from lg (a column), or over it as a sheet below; nothing opens
 * on its own (#786), so 承認・返金・取消 are not on the screen until a booking is chosen.
 *
 * The filter, the experience and the booking live in the URL and change with pushState, so the page is not loaded again
 * and the bookings keep what happened to them on this screen (mock mode: 承認・お断り・取消 change them here only; the
 * preview note says nothing is kept). メッセージ leads to the booking's thread (#106). A session's heading opens its own
 * screen (この回, #107).
 */
export function HostBookings({ bookings: initialBookings, experiences: initialExperiences, today, now, providerId, providerDataId, supportPreview, supportHistoryEnabled, feeSummaryEnabled, translateEnabled, standaloneTranslateHref, ownerPublishedExperience = null, upcomingTodos = [], pageNotice, translateRequiresOpenConsole, operatorBookingChangesAvailable = false, live = null, ota = null, assignments: initialAssignments = null }: HostBookingsProps) {
  const searchParams = useSearchParams();
  const [bookings, setBookings] = useState<readonly HostBooking[]>(initialBookings);
  /** Live: the experiences the loaded bookings name, and where the rest of the list starts (null once all are here). */
  const [experiences, setExperiences] = useState(initialExperiences);
  const [filterAnchor, setFilterAnchor] = useState<HTMLElement>();
  const [cursor, setCursor] = useState<string | null>(live?.nextCursor ?? null);
  const [more, setMore] = useState<{ busy: boolean; failed: string | null }>({ busy: false, failed: null });
  const [notice, setNotice] = useState<{ bookingId: string; text: string; warn: boolean } | null>(null);
  /** 担当 (#535): changed by 対応する / 行けません / 担当を外れる, which answer with the list as it is now. */
  const [assignments, setAssignments] = useState<HostAssignmentList | null>(initialAssignments);
  /** 取り消して全額を返金する on a booking made here (#285 slice 7): the one being sent, and what failed. */
  const [siteCancel, setSiteCancel] = useState<{ bookingId: string; busy: boolean; error: string | null } | null>(null);
  /**
   * The bookings whose cancellation was sent and whose result is not known (#865): each is not offered for cancelling again
   * on this screen (any attempt would be a new command beside one that may have gone through); reading the page again settles it.
   */
  const [unknownCancels, setUnknownCancels] = useState<ReadonlySet<string>>(() => new Set());
  const focusLater = useFocusAfterRender();
  const listExperiences = useMemo(() => {
    return ota ? mergeSiteExperiences(experiences, ota.experiences) : experiences;
  }, [ota, experiences]);
  const otaRows = ota?.bookings ?? [];
  const rows: readonly HostBooking[] = [...bookings, ...otaRows];
  /** Every booking of this site is here: no page is left to read. */
  const complete = cursor === null && !(live?.readOnly && live.hasMore);

  const filter = bookingFilterOf(searchParams.get("filter"));
  const choices = experienceChoices(listExperiences);
  const requestedExperience = listExperiences.find((experience) => experience.id === searchParams.get("experience")) ?? null;
  // The select's choice for that title, and every product with the same title.
  const experienceId = requestedExperience ? (choices.find((choice) => choice.title === requestedExperience.title)?.id ?? null) : null;
  const sameExperience = requestedExperience ? new Set(listExperiences.filter((experience) => experience.title === requestedExperience.title).map((experience) => experience.id)) : null;
  // `?ota=` is the push's link to an OTA booking (#194); `?booking=` names any booking of the list.
  const selectedId = searchParams.get("booking") || searchParams.get("ota") || null;
  const query = { providerId, filter, experience: experienceId } as const;
  const listHref = bookingsHref(query);
  const bookingHref = (id: string) => bookingsHref({ ...query, booking: id });

  const inExperience = (row: HostBooking) => !sameExperience || sameExperience.has(row.experienceId);
  const filteredRows = sameExperience ? rows.filter(inExperience) : rows;
  const days = bookingDays(bookingGroups(filteredRows, listExperiences, { filter, experienceId: null }, today));
  const needs = filter === "upcoming"
    ? bookingNeeds({ bookings: bookings.filter(inExperience), ota: otaRows.filter(inExperience), todos: upcomingTodos, experiences: listExperiences, today, now: now ?? actionNow(today) })
    : [];
  // 進行中: what waits on someone else with nothing for the host to do (a payment under review), quiet and still on the screen.
  const waiting = filter === "upcoming" ? bookingWaiting({ bookings: bookings.filter(inExperience), todos: upcomingTodos, experiences: listExperiences, today, complete }) : [];
  const openAssignments = assignments?.open.length ?? 0;
  const hasAssignments = Boolean(assignments && openAssignments + assignments.mine.length > 0);
  const selected = selectedId ? (bookings.find((booking) => booking.id === selectedId) ?? otaRows.find((booking) => booking.id === selectedId.toLowerCase()) ?? null) : null;
  const titleOf = (id: string) => listExperiences.find((experience) => experience.id === id)?.title ?? "";
  /** The booking's thread, or the way to start one while the guest can still be written to. */
  const conversationOf = (booking: HostBooking): BookingConversationLink | null => {
    // This site's bookings (#285 slice 6b): メッセージ opens the booking's thread, or its empty one.
    if (booking.site) return live?.messages && booking.site.salesKind !== "NIHO_SUPPORT_15" ? { href: messagesHref({ providerId, booking: booking.id }), last: null, lastUnknown: true } : null;
    return null;
  };

  /** Another view of this screen, without loading the page again. */
  const go = (href: string) => window.history.pushState(null, "", href);
  /**
   * A plain click on a link to a booking of this screen (a row, a 要対応 button) opens it beside the list instead of loading the page.
   * The first booking opened is one history entry (marked), so 戻る closes it and stays on the list; choosing another while one is open
   * replaces that entry instead of stacking a second.
   */
  const keepInPage = (event: MouseEvent<HTMLElement>) => {
    if (!plainClick(event) || !(event.target instanceof Element)) return;
    const href = event.target.closest("a")?.getAttribute("href");
    if (!href) return;
    const url = new URL(href, window.location.origin);
    if (url.pathname !== HOST_BOOKINGS_PATH || !url.searchParams.has("booking")) return;
    event.preventDefault();
    const target = `${url.pathname}${url.search}`;
    if (selectedId !== null && window.history.state?.[BOOKING_OPEN]) window.history.replaceState({ [BOOKING_OPEN]: true }, "", target);
    else window.history.pushState({ [BOOKING_OPEN]: true }, "", target);
  };
  /** 閉じる: back to the list entry this screen pushed, or (opened by an address, a reload) a list in place of the booking. */
  const closeBooking = () => {
    if (window.history.state?.[BOOKING_OPEN]) window.history.back();
    else window.history.replaceState(null, "", listHref);
  };

  /** Applies an action to one booking. */
  const change = (id: string, apply: (booking: HostBooking, at: string) => HostBooking): { before: HostBooking; after: HostBooking } | null => {
    const before = bookings.find((booking) => booking.id === id);
    if (!before) return null;
    const after = apply(before, now ?? actionNow(today));
    setBookings(bookings.map((booking) => (booking.id === id ? after : booking)));
    refreshHostBadges();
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
   * already cancelled changes nothing and says so (as a caution, with the reason). A result that is not known (the answer
   * was lost on the way, or the booking could not be read back) may have gone through with its refund: the booking is not
   * offered for cancelling again, and the host is asked to read the state (#865).
   */
  const cancelSite = async (id: string, choice: SiteCancelChoice) => {
    if (siteCancel?.busy || unknownCancels.has(id)) return;
    setSiteCancel({ bookingId: id, busy: true, error: null });
    const unknown = () => {
      setUnknownCancels((current) => new Set(current).add(id));
      setSiteCancel(null);
      focusLater(DETAIL_HEADING);
    };
    let result: Awaited<ReturnType<typeof cancelSiteBooking>>;
    try {
      result = await cancelSiteBooking({ providerId: providerDataId, bookingId: id, commandId: crypto.randomUUID(), reason: choice.reason, note: choice.note });
    } catch {
      unknown();
      return;
    }
    if (!result.ok) {
      if (isSiteCancelResultUnknown(result.message)) unknown();
      else setSiteCancel({ bookingId: id, busy: false, error: result.message });
      return;
    }
    const updated = result.booking;
    setBookings((current) => current.map((booking) => (booking.id === id ? updated : booking)));
    refreshHostBadges();
    setSiteCancel(null);
    report(id, result.message, isSiteCancelNotDone(result.message));
  };

  /** After 承認・お断り・取消: the result in words, and focus on the booking's name (the button pressed is gone). `warn`: it did not happen. */
  const report = (id: string, text: string, warn = false) => {
    setNotice({ bookingId: id, text, warn });
    focusLater(DETAIL_HEADING);
  };

  const filterSegmented = (
    // Below md the three share the width (the list's own look on a phone); from md they sit at the right of the title.
    <div className="max-md:[&_[data-host-segmented]]:flex max-md:[&_[data-host-segmented]]:w-full max-md:[&_[data-host-segmented]>*]:flex-1 max-md:[&_[data-host-segmented]>*]:px-3">
      <HostSegmented
        label="予約の絞り込み"
        current={filter}
        items={BOOKING_FILTERS.map((item) => ({ key: item.value, label: item.label }))}
        onSelect={(value) => go(bookingsHref({ providerId, filter: value as BookingFilter, experience: experienceId }))}
      />
    </div>
  );

  const detail = selected?.ota ? (
    <HostOtaBookingDetail key={selected.id} booking={selected} experienceTitle={titleOf(selected.experienceId)} today={today} headingId={DETAIL_HEADING} />
  ) : selected ? (
    <HostBookingDetail
      // Each booking starts with its dialogs closed.
      key={selected.id}
      booking={selected}
      experienceTitle={titleOf(selected.experienceId)}
      today={today}
      headingId={DETAIL_HEADING}
      notice={notice?.bookingId === selected.id ? notice.text : ""}
      noticeWarn={notice?.bookingId === selected.id && notice.warn}
      conversation={conversationOf(selected)}
      sessionLink={selected.site ? sessionHref({ providerId, ...sessionOfBooking(selected) }) : undefined}
      providerId={providerDataId}
      supportPreview={supportPreview}
      supportHistoryEnabled={supportHistoryEnabled}
      feeSummaryEnabled={feeSummaryEnabled}
      translateEnabled={translateEnabled}
      translateRequiresOpenConsole={translateRequiresOpenConsole}
      bookingChangeEndpoint={operatorBookingChangesAvailable && selected.site?.salesKind === "INDEPENDENT_10" ? `/host/api/bookings/change?providerId=${encodeURIComponent(providerDataId)}` : undefined}
      assignment={(() => {
        const found = assignmentFor(assignments, selected);
        return found ? <HostAssignmentDetail providerId={providerDataId} found={found} onList={setAssignments} /> : null;
      })()}
      onApprove={() => {
        if (change(selected.id, approveBooking)) report(selected.id, "申込を承認しました。予約が確定しました");
      }}
      onDecline={() => {
        if (change(selected.id, declineBooking)) report(selected.id, "申込をお断りしました");
      }}
      onSiteCancel={live?.canCancel && selected.site && selected.site.salesKind !== "NIHO_SUPPORT_15" ? (choice) => void cancelSite(selected.id, choice) : undefined}
      siteCancel={siteCancel?.bookingId === selected.id ? siteCancel : undefined}
      siteCancelUnknown={unknownCancels.has(selected.id)}
      onCancel={(cancellation: BookingCancellation) => {
        const done = change(selected.id, (booking, at) => cancelBooking(booking, cancellation, at));
        if (!done) return;
        const refunded = done.after.refundedYen - done.before.refundedYen;
        report(selected.id, refunded > 0 ? `予約を取り消し、${yen(refunded)} を返金しました` : "予約を取り消しました");
      }}
    />
  ) : (
    <section className="py-8">
      <h2 className="text-section font-sans">この予約は見つかりませんでした</h2>
      <p className="text-body mt-1 text-muted">一覧から選び直してください。</p>
    </section>
  );

  // Narrowed to one experience (the 絞り込み): said on the screen, with the way back, so an empty list is not read as "no bookings at all".
  const experienceOnly = sameExperience !== null;
  const showAllExperiences = () => go(bookingsHref({ providerId, filter, experience: null }));
  // Nothing to list in this view: past and cancelled say so; これから says so only when narrowed (without it, it shows the open sessions).
  const showEmptyState = days.length === 0 && (filter !== "upcoming" || (experienceOnly && needs.length === 0 && !hasAssignments));
  return (
    <HostTranslatePanelStateProvider>
    {/* Nothing chosen: the page column alone (centered). One chosen: from lg the list and a column that reaches the window's edge. */}
    <div className={selectedId ? "lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(400px,480px)] lg:items-start" : "mx-auto w-full max-w-[1120px]"}>
      <div className="min-w-0" onClickCapture={keepInPage}>
        <HostPageBody width="read">
          {/* The title and its entries, and the three views at the right of them (below md, under them): one row, so the 要対応 is high on a low screen. */}
          <div className="mb-8 md:mb-10 md:flex md:items-center md:justify-between md:gap-6">
            <div className="mb-5 flex items-center justify-between gap-4 md:mb-0 md:justify-start">
              <h1 data-host-page-title="" className="text-title min-w-0 md:font-display">予約</h1>
              <HostHeadingActions>
                {standaloneTranslateHref ? <Link href={standaloneTranslateHref} aria-label="通訳" className="text-action-sm grid size-11 place-items-center rounded-full bg-sand hover:bg-line">通訳</Link> : null}
                {choices.length > 1 ? <button type="button" aria-label="絞り込み" aria-haspopup="dialog" aria-expanded={Boolean(filterAnchor)} onClick={(event) => setFilterAnchor(event.currentTarget)} className="grid size-11 place-items-center rounded-full bg-sand hover:bg-line"><HostIcon name="settings" outline className="size-[22px]" /></button> : null}
              </HostHeadingActions>
            </div>
            {filterSegmented}
          </div>
          {filterAnchor ? <HostCalendarDialog title="絞り込み" anchor={filterAnchor} onClose={() => setFilterAnchor(undefined)}>
            <label className="text-label grid gap-2">体験
              <select aria-label="体験" value={experienceId ?? ""}
                onChange={(event) => {
                  go(bookingsHref({ providerId, filter, experience: event.currentTarget.value || null }));
                  setFilterAnchor(undefined);
                }}
                className="block min-h-11 w-full min-w-0 rounded-[10px] border border-line-strong bg-canvas px-3 text-body text-ink">
                <option value="">すべての体験</option>
                {choices.map((experience) => <option key={experience.id} value={experience.id}>{experience.title}</option>)}
              </select>
            </label>
          </HostCalendarDialog> : null}
          {pageNotice ? <p role="alert" className="text-body mb-6 rounded-2xl bg-warn-pale px-5 py-4 text-warn">{pageNotice}</p> : null}
          <div className="mb-8 grid gap-1 empty:hidden">
            {requestedExperience && experienceOnly ? (
              // The way back sits with the empty state when there is one, so it is not on the screen twice.
              <HostNotice tone="quiet" action={showEmptyState ? undefined : <button type="button" onClick={showAllExperiences} className={hostActionClass("link", { small: true })}>すべての体験を見る</button>}>
                「{requestedExperience.title}」の予約だけを表示しています
              </HostNotice>
            ) : null}
            {live?.readOnly && !live.preview ? <HostNotice tone="quiet">予約は閲覧のみです。通訳の開始・参加状況・終了だけ行えます</HostNotice> : null}
            {ota ? <HostNotice tone="quiet">{OTA_BOOKINGS_LIST_TEXT}</HostNotice> : null}
          </div>

          {filter === "upcoming" ? (
            <HostBookingTodos needs={needs} providerId={providerId} bookingHref={bookingHref} leaf={selectedId === null} count={needs.length + openAssignments} extra={hasAssignments && assignments ? <HostAssignments providerId={providerDataId} list={assignments} onList={setAssignments} /> : null} />
          ) : null}

          {filter === "upcoming" ? <HostBookingWaiting waiting={waiting} providerId={providerId} bookingHref={bookingHref} /> : null}

          <section aria-label="予約の一覧">
            {days.length ? (
              <HostBookingsDays days={days} filter={filter} today={today} experiences={listExperiences} providerId={providerId} selectedId={selectedId} bookingHref={bookingHref} />
            ) : showEmptyState ? (
              <HostEmptyState title={bookingsEmptyTitle(filter, experienceOnly)} action={experienceOnly ? <HostPrimaryAction variant="outline" small onClick={showAllExperiences}>すべての体験を見る</HostPrimaryAction> : undefined} />
            ) : needs.length === 0 && !hasAssignments ? (
              <HostBookingsEmpty providerId={providerId} providerDataId={providerDataId} today={today} cover={listExperiences.find((experience) => experience.coverUrl)?.coverUrl ?? null} ownerPublishedExperience={ownerPublishedExperience} />
            ) : null}
            {live && cursor ? (
              <div className="mt-2">
                {more.failed ? <p role="alert" className="text-body mb-2 text-muted">{more.failed}</p> : null}
                <HostPrimaryAction variant="outline" small disabled={more.busy} aria-busy={more.busy || undefined} onClick={() => void loadMore()}>
                  {more.busy ? "読み込み中…" : "続きを見る"}
                </HostPrimaryAction>
              </div>
            ) : null}
          </section>
        </HostPageBody>
      </div>

      <HostSidePanel title={selectedId === null ? "予約の詳細" : (selected?.guest ?? "予約の詳細")} open={selectedId !== null} onClose={closeBooking}>
        {detail}
      </HostSidePanel>
    </div>
    </HostTranslatePanelStateProvider>
  );
}
