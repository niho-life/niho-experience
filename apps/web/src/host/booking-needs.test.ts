import { describe, expect, it } from "vitest";
import { bookingNeeds, bookingRowMeta, bookingWordsLines, deadlineAside, NEED_WARN_MINUTES, peopleJa } from "./booking-needs";
import { MOCK_KITCHEN_BOOKINGS, MOCK_NOW, MOCK_TODAY } from "./mock/bookings";
import { MOCK_KITCHEN_EXPERIENCES } from "./mock/experiences";
import { BOOKING_STATUS } from "./status";
import type { HomeTodo } from "./home";
import type { HostBooking } from "./types";

const one = (patch: Partial<HostBooking> & { id: string }): HostBooking => ({ ...MOCK_KITCHEN_BOOKINGS.find((booking) => booking.id === "bk-2038")!, ...patch });
const needs = (patch: Partial<Parameters<typeof bookingNeeds>[0]> = {}) => bookingNeeds({ bookings: MOCK_KITCHEN_BOOKINGS, ota: [], todos: [], experiences: MOCK_KITCHEN_EXPERIENCES, today: MOCK_TODAY, now: MOCK_NOW, complete: true, ...patch });
const todo = (key: string, patch: Partial<HomeTodo> = {}): HomeTodo => ({ key, status: null, aside: null, title: key, detail: "", approval: null, action: { label: "見る", href: "/host/x", primary: false }, ...patch });

describe("要対応: what waits for the host, nearest deadline first", () => {
  it("lists the requests by their deadline, each opening its booking and none answering from the row", () => {
    const rows = needs().filter((need) => need.kind === "approval");
    expect(rows.map((need) => [need.name, need.bookingId, need.action.label])).toEqual([
      ["Lucas & Mia Chen", "bk-2041", "内容を見て承認"],
      ["Ana Souza", "bk-2044", "内容を見て承認"],
    ]);
    // 10/21 15:30 → 22:00 is 6 hours, and 10/23 12:00 is 44 hours: only the first is near.
    expect(rows.map((need) => need.aside)).toEqual([{ text: "あと 6 時間", tone: "warn" }, { text: "あと 44 時間", tone: "muted" }]);
    // The preview has more than one experience, so the row names which one (with only one it would not).
    expect(rows[0]!.meta).toBe("大人2人 ・ 10月22日（木）18:00 ・ Kamakura Community Dinner with Locals");
    expect(needs({ experiences: [MOCK_KITCHEN_EXPERIENCES[0]!] })[0]!.meta).toBe("大人2人 ・ 10月22日（木）18:00");
    // Nothing a row does changes a booking: they all lead to a booking, never carry an approval.
    for (const need of needs()) expect(need.action.href === null || need.kind === "todo").toBe(true);
  });

  it("puts a deadline before no deadline, and the earlier day first", () => {
    const rows = needs({ bookings: [one({ id: "b-no", status: "pending", respondBy: null, date: "2026-10-22" }), one({ id: "b-late", status: "pending", respondBy: "2026-10-23T09:00", date: "2026-10-30" }), one({ id: "b-soon", status: "pending", respondBy: "2026-10-22T09:00", date: "2026-10-31" })] });
    expect(rows.map((need) => need.bookingId)).toEqual(["b-soon", "b-late", "b-no"]);
  });

  it("keeps an owed refund whatever its day, after the requests, with its state in words", () => {
    const refund = one({ id: "b-refund", status: "refund_needed", date: "2026-10-05", guest: "Past Guest" });
    const rows = needs({ bookings: [refund, ...MOCK_KITCHEN_BOOKINGS.filter((booking) => booking.status === "pending")] });
    expect(rows.map((need) => need.kind)).toEqual(["approval", "approval", "refund"]);
    expect(rows[2]).toMatchObject({ name: "Past Guest", state: BOOKING_STATUS.refund_needed, action: { label: "内容を見て返金", href: null } });
  });

  it("counts a payment under review once all bookings are read, instead of the session's todo; before that the todo stands in", () => {
    const review = one({ id: "b-review", status: "payment_review", date: "2026-10-28", start: "18:00", experienceId: "community-dinner", offerId: "offer-dinner" });
    const sessionTodo = todo("site-payment-review/2026-10-28T18:00/community-dinner/offer-dinner", { title: "確認待ちの支払い" });
    const complete = needs({ bookings: [review], todos: [sessionTodo] });
    expect(complete.map((need) => [need.kind, need.bookingId])).toEqual([["payment-review", "b-review"]]);
    expect(complete[0]!.meta).toContain("席はまだ確保されていません");
    const partial = needs({ bookings: [review], todos: [sessionTodo], complete: false });
    expect(partial.map((need) => need.kind)).toEqual(["todo"]);
    // A review in the past is not waiting for a session any more.
    expect(needs({ bookings: [{ ...review, date: "2026-10-01" }] })).toEqual([]);
  });

  it("names a cancellation asked of NIHO support, and which experience when there are several", () => {
    const asked = one({ id: "b-ask", site: { salesKind: "INDEPENDENT_10", cancellation: { requested: true } } as HostBooking["site"] });
    const [row] = needs({ bookings: [asked] });
    expect(row).toMatchObject({ kind: "cancel-request", state: { label: "取消の依頼" } });
    const two = needs({ bookings: [asked], experiences: [...MOCK_KITCHEN_EXPERIENCES, { ...MOCK_KITCHEN_EXPERIENCES[0]!, id: "other", title: "Another" }] });
    expect(two[0]!.meta).toContain(MOCK_KITCHEN_EXPERIENCES[0]!.title);
  });

  it("brings in a reservation site's booking that needs checking, and leads a new one to its booking in place", () => {
    const checking = one({ id: "ota-1", guest: "Solo", date: "2026-10-30", ota: { siteLabel: "Viator", needsReview: true } as HostBooking["ota"] });
    const fresh = todo("ota-new/ota-2", { title: "GetYourGuide で新しい予約", detail: "10/22", action: { label: "予約を見る", href: "/host/bookings?ota=ota-2", primary: true } });
    const rows = needs({ bookings: [], ota: [checking], todos: [fresh, todo("ota-new/ota-1")] });
    expect(rows.map((need) => [need.kind, need.bookingId])).toEqual([["ota-review", "ota-1"], ["todo", "ota-2"]]);
    expect(rows[1]).toMatchObject({ name: "GetYourGuide で新しい予約", meta: "10/22", action: { label: "予約を見る", href: null } });
  });

  it("leaves a todo for another screen as a link and keeps only its warning aside", () => {
    const rows = needs({ bookings: [], todos: [todo("other", { aside: { text: "新着", tone: "muted" } }), todo("urgent", { aside: { text: "あと 1 時間", tone: "warn" } })] });
    expect(rows.map((need) => [need.action.href, need.aside])).toEqual([["/host/x", null], ["/host/x", { text: "あと 1 時間", tone: "warn" }]]);
  });

  it("says warn from a day before the deadline and when it has passed", () => {
    expect(deadlineAside("2026-10-22T15:30", MOCK_NOW)).toEqual({ text: "あと 24 時間", tone: "warn" });
    expect(NEED_WARN_MINUTES).toBe(1440);
    expect(deadlineAside("2026-10-22T15:31", MOCK_NOW).tone).toBe("muted");
    expect(deadlineAside("2026-10-21T15:00", MOCK_NOW)).toEqual({ text: "期限を過ぎています", tone: "warn" });
  });
});

describe("what a row says of the guest", () => {
  it("writes the people as the mock does", () => {
    expect(peopleJa({ adults: 2, children: 0, guests: 2 })).toBe("大人2人");
    expect(peopleJa({ adults: 2, children: 1, guests: 3 })).toBe("大人2人・子ども1人");
    expect(peopleJa({ adults: 0, children: 0, guests: 3 })).toBe("3人");
  });

  it("says the language of a booking made here, and none for a reservation site's", () => {
    const here = one({ id: "x", adults: 2, children: 1, guests: 3, language: "en" });
    expect(bookingRowMeta(here)).toBe("大人2人・子ども1人 ・ 英語");
    expect(bookingRowMeta({ ...here, ota: {} as HostBooking["ota"] })).toBe("大人2人・子ども1人");
  });

  it("gives every line the guest wrote, in one flow each, and nothing when there is none", () => {
    const lines = bookingWordsLines({ note: "ナッツアレルギー\n  ベジタリアン\n", answers: [{ question: "食事", answer: "えび\nかに" }, { question: "空", answer: "  " }] });
    expect(lines).toEqual([{ label: "メモ", text: "ナッツアレルギー / ベジタリアン" }, { label: "食事", text: "えび / かに" }]);
    expect(bookingWordsLines({ note: " ", answers: [] })).toEqual([]);
    const long = "a".repeat(600);
    expect(bookingWordsLines({ note: long, answers: [] })[0]!.text).toBe(long);
  });
});
