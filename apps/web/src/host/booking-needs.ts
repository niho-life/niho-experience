import { dateWithWeekdayJa, minutesBetween, remainingJa } from "./format";
import type { HomeTodo } from "./home";
import { guestLanguageLabel, sessionKey } from "./bookings";
import { otaStatusLabel } from "./ota-bookings";
import { guestWords } from "./session";
import { BOOKING_STATUS, type StatusLabel } from "./status";
import type { HostBooking } from "./types";

/*
 * 予約 › 要対応 (#838): what the host has to answer or look at, put first on これから. One row each, in the order a host
 * should take them: requests waiting for an answer (the nearest deadline first), then what involves money (a refund to
 * make, a cancellation asked for), what reservation sites sent, and the rest of the screen's own todos. Nothing here
 * changes a booking: a row only leads to where it is answered. 承認 in particular is never done from a row: it opens the
 * booking, where the dialog asks first (README 5, host-airy-v1).
 *
 * A row reads the same everywhere (#865): the guest's name, under it the day, the experience and the people, the reason as
 * its pill (never said twice), and one button, 内容を見る. A payment under review is not here: the host has nothing to do
 * for it (NIHO support settles it), so it is a quiet line under 進行中 (`bookingWaiting`), still on the screen.
 */

/** A request is "near" when its deadline is within this many minutes (the warn tone). */
export const NEED_WARN_MINUTES = 24 * 60;

const SITE_PAYMENT_REVIEW_PREFIX = "site-payment-review/";
const OTA_NEW_PREFIX = "ota-new/";

export type BookingNeedKind = "approval" | "refund" | "cancel-request" | "ota-review" | "todo";

/** The one button of a row that opens a booking. */
export const NEED_ACTION_LABEL = "内容を見る";

export interface BookingNeed {
  key: string;
  kind: BookingNeedKind;
  /** The booking its action opens beside the list; null where the action leads to another screen. */
  bookingId: string | null;
  name: string;
  /** Under the name: the day, the experience (with more than one) and the people. The reason is the pill's. */
  meta: string;
  /** "あと 5 時間": warn within a day of the deadline or past it, quiet before. */
  aside: { text: string; tone: "warn" | "muted" } | null;
  state: StatusLabel | null;
  /** `href` is where it leads when there is no booking to open (another screen's address, before the provider is added). */
  action: { label: string; href: string | null };
}

export interface BookingNeedsInput {
  /** This site's (or the preview's) bookings that were read. */
  bookings: readonly HostBooking[];
  /** The bookings made on reservation sites. */
  ota: readonly HostBooking[];
  /** The screen's own todos (payment reviews by session, new OTA bookings), as the page read them. */
  todos: readonly HomeTodo[];
  experiences: readonly { id: string; title: string }[];
  today: string;
  /** YYYY-MM-DDTHH:MM in Japan. */
  now: string;
}

export interface BookingWaitingInput {
  bookings: readonly HostBooking[];
  todos: readonly HomeTodo[];
  experiences: readonly { id: string; title: string }[];
  today: string;
  /** Every booking of the list was read: no page is left, so the per-booking payment reviews are all there are. */
  complete: boolean;
}

/** "大人2人・子ども1人", or "3人" when the split is not known (a booking made on a reservation site). */
export function peopleJa(booking: Pick<HostBooking, "adults" | "children" | "guests">): string {
  if (booking.adults === 0 || booking.adults + booking.children !== booking.guests) return `${booking.guests}人`;
  return `大人${booking.adults}人${booking.children ? `・子ども${booking.children}人` : ""}`;
}

const when = (booking: Pick<HostBooking, "date" | "start">) => `${dateWithWeekdayJa(booking.date)}${booking.start}`;
const byDay = (a: HostBooking, b: HostBooking) => `${a.date}T${a.start}`.localeCompare(`${b.date}T${b.start}`) || a.id.localeCompare(b.id);

/** Requests with a deadline first, the nearest first; then the others by their day. */
function byDeadline(a: HostBooking, b: HostBooking): number {
  if (Boolean(a.respondBy) !== Boolean(b.respondBy)) return a.respondBy ? -1 : 1;
  return (a.respondBy ?? "").localeCompare(b.respondBy ?? "") || byDay(a, b);
}

/** The time left to answer, in the warn tone from a day before the deadline (and once it has passed). */
export function deadlineAside(respondBy: string, now: string): NonNullable<BookingNeed["aside"]> {
  return { text: remainingJa(respondBy, now), tone: minutesBetween(now, respondBy) <= NEED_WARN_MINUTES ? "warn" : "muted" };
}

/** The ref an `ota-new/<ref>` todo names, or null for any other todo. */
function otaNewRef(todo: Pick<HomeTodo, "key">): string | null {
  return todo.key.startsWith(OTA_NEW_PREFIX) ? todo.key.slice(OTA_NEW_PREFIX.length) : null;
}

export function bookingNeeds({ bookings, ota, todos, experiences, today, now }: BookingNeedsInput): BookingNeed[] {
  // With more than one experience the row says which one it is about.
  const named = experiences.length > 1;
  const titleOf = (booking: HostBooking) => (named ? (experiences.find((experience) => experience.id === booking.experienceId)?.title ?? null) : null);
  const line = (booking: HostBooking, ...parts: (string | null)[]) => [when(booking), titleOf(booking), ...parts].filter(Boolean).join(" ・ ");

  const approvals = bookings
    .filter((booking) => booking.status === "pending" && booking.date >= today)
    .sort(byDeadline)
    .map((booking): BookingNeed => ({
      key: `approval/${booking.id}`,
      kind: "approval",
      bookingId: booking.id,
      name: booking.guest,
      meta: line(booking, peopleJa(booking)),
      aside: booking.respondBy ? deadlineAside(booking.respondBy, now) : null,
      state: BOOKING_STATUS.pending,
      action: { label: NEED_ACTION_LABEL, href: null },
    }));

  // 要返金 stays whatever its day: a refund that is owed does not stop being owed when the session passes.
  const refunds = bookings
    .filter((booking) => booking.status === "refund_needed")
    .sort(byDay)
    .map((booking): BookingNeed => ({
      key: `refund/${booking.id}`,
      kind: "refund",
      bookingId: booking.id,
      name: booking.guest,
      meta: line(booking, peopleJa(booking)),
      aside: null,
      state: BOOKING_STATUS.refund_needed,
      action: { label: NEED_ACTION_LABEL, href: null },
    }));

  // A guest asked NIHO support to cancel after free cancellation ended: support answers, the host should know.
  const requests = bookings
    .filter((booking) => booking.status === "confirmed" && booking.site?.cancellation?.requested)
    .sort(byDay)
    .map((booking): BookingNeed => ({
      key: `cancel-request/${booking.id}`,
      kind: "cancel-request",
      bookingId: booking.id,
      name: booking.guest,
      meta: line(booking, peopleJa(booking)),
      aside: null,
      state: { label: "取消の依頼", tone: "wait" },
      action: { label: NEED_ACTION_LABEL, href: null },
    }));

  const checking = ota
    .filter((booking) => booking.status === "confirmed" && booking.date >= today && booking.ota?.needsReview)
    .sort(byDay)
    .map((booking): BookingNeed => ({
      key: `ota-review/${booking.id}`,
      kind: "ota-review",
      bookingId: booking.id,
      name: booking.guest,
      meta: line(booking, peopleJa(booking)),
      aside: { text: booking.ota!.siteLabel, tone: "muted" },
      state: otaStatusLabel(booking, today),
      action: { label: NEED_ACTION_LABEL, href: null },
    }));
  const checkingIds = new Set(checking.map((need) => need.bookingId));

  const rest = todos
    .filter((todo) => {
      // Payments under review are a quiet line of their own (`bookingWaiting`), not something to answer.
      if (todo.key.startsWith(SITE_PAYMENT_REVIEW_PREFIX)) return false;
      const ref = otaNewRef(todo);
      return !(ref && checkingIds.has(ref));
    })
    .map((todo): BookingNeed => {
      const ref = otaNewRef(todo);
      // A new booking from a reservation site reads like the other rows: the guest, the day, the experience and the people; the site beside the pill.
      const fresh = ref ? ota.find((booking) => booking.id === ref) : undefined;
      if (ref && fresh) {
        return {
          key: `todo/${todo.key}`,
          kind: "todo",
          bookingId: ref,
          name: fresh.guest,
          meta: line(fresh, peopleJa(fresh)),
          aside: { text: fresh.ota!.siteLabel, tone: "muted" },
          state: todo.status,
          action: { label: NEED_ACTION_LABEL, href: null },
        };
      }
      return {
        key: `todo/${todo.key}`,
        kind: "todo",
        bookingId: ref,
        name: todo.title,
        meta: todo.detail,
        aside: todo.aside?.tone === "warn" ? todo.aside : null,
        state: todo.status,
        action: { label: ref ? NEED_ACTION_LABEL : (todo.action?.label ?? "見る"), href: ref ? null : (todo.action?.href ?? null) },
      };
    });

  return [...approvals, ...refunds, ...requests, ...checking, ...rest];
}

/**
 * What waits on someone else, with nothing for the host to do (#865): a payment under review (paid after the hold ended, no
 * seat kept; NIHO support settles it). Not a 要対応, but not hidden either: a quiet line under 進行中, saying what is awaited.
 * Per booking once every booking is read; before that the session-wide todo (which counts them all) stands in.
 */
export interface BookingWaiting {
  key: string;
  /** The booking its link opens beside the list; null where the link leads to another screen. */
  bookingId: string | null;
  name: string;
  /** The day, the experience (with more than one) and the people. */
  meta: string;
  /** What is awaited, and that the host has nothing to do. */
  text: string;
  /** Where it leads when there is no booking to open (the session's screen, before the provider is added). */
  href: string | null;
}

export const PAYMENT_REVIEW_WAITING_TEXT = "NIHO サポートが支払いを確認します。席はまだ確保されていません。ここですることはありません";

export function bookingWaiting({ bookings, todos, experiences, today, complete }: BookingWaitingInput): BookingWaiting[] {
  const named = experiences.length > 1;
  const titleOf = (booking: HostBooking) => (named ? (experiences.find((experience) => experience.id === booking.experienceId)?.title ?? null) : null);
  const reviewing = complete ? bookings.filter((booking) => booking.status === "payment_review" && booking.date >= today).sort(byDay) : [];
  const reviewedSessions = new Set(reviewing.map(sessionKey));
  const perBooking = reviewing.map((booking): BookingWaiting => ({
    key: `payment-review/${booking.id}`,
    bookingId: booking.id,
    name: booking.guest,
    meta: [when(booking), titleOf(booking), peopleJa(booking)].filter(Boolean).join(" ・ "),
    text: PAYMENT_REVIEW_WAITING_TEXT,
    href: null,
  }));
  const perSession = todos
    .filter((todo) => todo.key.startsWith(SITE_PAYMENT_REVIEW_PREFIX) && !(complete && reviewedSessions.has(todo.key.slice(SITE_PAYMENT_REVIEW_PREFIX.length))))
    .map((todo): BookingWaiting => ({ key: `todo/${todo.key}`, bookingId: null, name: todo.title, meta: todo.detail, text: PAYMENT_REVIEW_WAITING_TEXT, href: todo.action?.href ?? null }));
  return [...perBooking, ...perSession];
}

/** One line of what a guest wrote at booking: its label (メモ, or the question) and the guest's words in one flow of text. */
export interface BookingWordsLine {
  label: string;
  text: string;
}

const oneLine = (text: string) => text.split(/\r?\n/).map((part) => part.trim()).filter(Boolean).join(" / ");

/**
 * 申込メモ and the answers, every line of them and nothing cut: 食べものやアレルギーは、ここにしか書かれない (README 4).
 * Only line breaks are folded into one flow so a row reads on; the booking's detail keeps the original breaks.
 */
export function bookingWordsLines(booking: Pick<HostBooking, "note" | "answers">): BookingWordsLine[] {
  const { note, answers } = guestWords(booking);
  return [
    ...(note ? [{ label: "メモ", text: oneLine(note) }] : []),
    ...answers.map((answer) => ({ label: answer.question, text: oneLine(answer.answer) })),
  ];
}

/** A row's second line: "大人2人 ・ 英語". A booking made on a reservation site names its site in the badge, not a language it does not know. */
export function bookingRowMeta(booking: Pick<HostBooking, "adults" | "children" | "guests" | "language" | "ota">): string {
  return booking.ota ? peopleJa(booking) : `${peopleJa(booking)} ・ ${guestLanguageLabel(booking.language)}`;
}
