import { describe, expect, it } from "vitest";
import { addDays, agoJa, dateWithWeekdayJa, durationJa, experienceMeta, minutesBetween, remainingJa, shortDateWithWeekdayJa, todayInJapan, yen } from "./format";
import { homeBadgeCount, homeMonth, homeSessions, homeTodos, homeTodosFailedText, liveHomeTodos, pageTodos, type HomeUpcoming } from "./home";
import { MOCK_KITCHEN_BOOKINGS, MOCK_NOW, MOCK_TODAY } from "./mock/bookings";
import { MOCK_KITCHEN_EXPERIENCES } from "./mock/experiences";
import { MOCK_KITCHEN_REVIEWS } from "./mock/reviews";
import { MOCK_KITCHEN_SALES, MOCK_SALES_PERIOD } from "./mock/sales";
import { MOCK_KITCHEN_THREADS } from "./mock/threads";
import type { HostBooking, HostReview } from "./types";

describe("host formatting", () => {
  it("writes dates, money and durations the Japanese way", () => {
    expect(dateWithWeekdayJa("2026-10-22")).toBe("10月22日（木）");
    expect(dateWithWeekdayJa("2026-10-27")).toBe("10月27日（火）");
    expect(yen(270000)).toBe("¥270,000");
    expect(yen(-60000)).toBe("−¥60,000");
    expect([45, 90, 120].map(durationJa)).toEqual(["45分", "1時間30分", "2時間"]);
  });

  it("takes today's date in Japan, not in the server's time zone", () => {
    expect(todayInJapan(Date.UTC(2026, 9, 21, 14, 59))).toBe("2026-10-21");
    expect(todayInJapan(Date.UTC(2026, 9, 21, 15, 0))).toBe("2026-10-22");
  });

  it("summarizes a listing, or what a draft still needs", () => {
    expect(experienceMeta(MOCK_KITCHEN_EXPERIENCES[0]!)).toBe("火・木・土 18:00 · 2時間 · 定員8 · ¥30,000〜");
    expect(experienceMeta(MOCK_KITCHEN_EXPERIENCES[2]!)).toBe("表紙写真・料金が未入力");
    expect(experienceMeta({ schedule: null, missing: [] })).toBe("日程と料金が未入力");
    // The English of a page written in Japanese is confirmed, not typed in (#110).
    expect(experienceMeta({ schedule: null, missing: ["表紙写真", "料金", "英語の確定"] })).toBe("表紙写真・料金が未入力 · 英語が未確定");
    expect(experienceMeta({ schedule: null, missing: ["英語の確定"] })).toBe("英語が未確定");
  });
});

describe("host home", () => {
  const todos = (bookings = MOCK_KITCHEN_BOOKINGS, threads = MOCK_KITCHEN_THREADS) => homeTodos(MOCK_KITCHEN_EXPERIENCES, bookings, threads, MOCK_TODAY, MOCK_NOW);

  it("puts each request first, the nearest deadline first, then the threads waiting longest and publication drafts", () => {
    expect(todos().map((todo) => [todo.key, todo.status?.label ?? null, todo.aside?.text ?? null, todo.action?.label ?? null])).toEqual([
      ["booking-bk-2041", "承認待ち", "あと 6 時間", "詳しく見る"],
      ["booking-bk-2044", "承認待ち", "あと 44 時間", "詳しく見る"],
      ["thread-th-3010", "返信待ち", "予約前の質問", "返信する"],
      ["thread-th-3004", "返信待ち", "予約者からの連絡", "返信する"],
      ["thread-th-3012", "返信待ち", "予約前の質問", "返信する"],
      ["draft-kintsugi", "下書き", null, "編集する"],
      ["draft-coffee", "下書き", null, "編集する"],
    ]);
  });

  it("names a request with its day, experience, guests and amount, and approves it here", () => {
    expect(todos()[0]).toEqual({
      key: "booking-bk-2041",
      status: { label: "承認待ち", tone: "wait" },
      aside: { text: "あと 6 時間", tone: "warn" },
      title: "Lucas & Mia Chen さん · 10/22（木）18:00 · Kamakura Community Dinner with Locals · 2名 · ¥60,000",
      detail: "期限を過ぎると自動でお断りになります",
      approval: { bookingId: "bk-2041", booking: { guest: "Lucas & Mia Chen", date: "2026-10-22", start: "18:00", end: "20:00", offer: "Dinner", amountYen: 60000 } },
      action: { label: "詳しく見る", href: "/host/bookings?booking=bk-2041", primary: false },
    });
    expect(todos()[1]!.title).toBe("Ana Souza さん · 10/29（木）18:00 · Kamakura Community Dinner with Locals · 3名 · ¥72,000");
  });

  it("drops requests for past dates and puts requests without a deadline after the others", () => {
    const later: HostBooking = { ...MOCK_KITCHEN_BOOKINGS[0]!, id: "later", respondBy: "2026-10-22T09:00" };
    const open: HostBooking = { ...MOCK_KITCHEN_BOOKINGS[0]!, id: "open", respondBy: null };
    const past: HostBooking = { ...MOCK_KITCHEN_BOOKINGS[0]!, id: "past", date: "2026-10-20" };
    const rows = todos([open, later, past], []).filter((todo) => todo.key.startsWith("booking-"));
    expect(rows.map((todo) => [todo.key, todo.aside?.text ?? null, todo.detail])).toEqual([
      ["booking-later", "あと 17 時間", "期限を過ぎると自動でお断りになります"],
      ["booking-open", null, ""],
    ]);
  });

  it("quotes what the guest wrote in Japanese, or the original NIHO could not translate, and opens the thread", () => {
    const threads = Object.fromEntries(todos().map((todo) => [todo.key, todo]));
    expect(threads["thread-th-3012"]).toMatchObject({
      title: "「こんにちは！ 9 歳の娘と一緒にディナーに参加できますか？ 料…」",
      detail: "Emma Wilson さん · 2 時間前 · 英語から翻訳",
      approval: null,
      action: { label: "返信する", href: "/host/messages?thread=th-3012", primary: true },
    });
    expect(threads["thread-th-3004"]).toMatchObject({ detail: "Sofia Rossi さん · 4 時間前 · 英語から翻訳" });
    expect(threads["thread-th-3010"]).toMatchObject({ title: "「안녕하세요. 휠체어로도 참가할 수 있을까요? 엘리베이터가…」", detail: "Jiwoo Han さん · 6 時間前 · 翻訳できませんでした" });
    // The answered question waits for nobody.
    expect(threads["thread-th-3007"]).toBeUndefined();
  });

  it("counts the requests and the waiting threads for the app icon, not reviews or drafts (#177)", () => {
    expect(homeBadgeCount(homeTodos(MOCK_KITCHEN_EXPERIENCES, MOCK_KITCHEN_BOOKINGS, MOCK_KITCHEN_THREADS, MOCK_TODAY, MOCK_NOW, MOCK_KITCHEN_REVIEWS))).toBe(5);
    expect(homeBadgeCount(homeTodos(MOCK_KITCHEN_EXPERIENCES, [], [], MOCK_TODAY, MOCK_NOW, MOCK_KITCHEN_REVIEWS))).toBe(0);
  });

  it("brings up the reviews without a reply, the newest first, after the threads (#108)", () => {
    const rows = homeTodos(MOCK_KITCHEN_EXPERIENCES, MOCK_KITCHEN_BOOKINGS, MOCK_KITCHEN_THREADS, MOCK_TODAY, MOCK_NOW, MOCK_KITCHEN_REVIEWS);
    expect(rows.map((todo) => todo.key)).toEqual([
      "booking-bk-2041",
      "booking-bk-2044",
      "thread-th-3010",
      "thread-th-3004",
      "thread-th-3012",
      "guest-review-rv-5013",
      "guest-review-rv-5020",
      "guest-review-rv-4906",
      "draft-kintsugi",
      "draft-coffee",
    ]);
    expect(rows[6]).toEqual({
      key: "guest-review-rv-5020",
      status: { label: "未返信", tone: "draft" },
      aside: { text: "レビュー", tone: "muted" },
      rating: 5,
      title: "「ここに暮らす人たちと 6 品を作り、終電の時間まで話し込みまし…」",
      detail: "Oliver さん · イギリス · Kamakura Community Dinner with Locals",
      approval: null,
      action: { label: "読んで返信する", href: "/host/reviews#review-rv-5020", primary: false },
    });
    // Published when written (owner decision 2026-10-31): the newest comes first, to answer like the others.
    expect(rows[5]).toMatchObject({ status: { label: "未返信", tone: "draft" }, rating: 4, detail: "由紀 さん · 日本 · Kamakura Community Dinner with Locals", action: { label: "読んで返信する", href: "/host/reviews#review-rv-5013" } });
    // Replied reviews wait for nothing.
    expect(rows.some((todo) => todo.key === "guest-review-rv-4912")).toBe(false);
  });

  it("brings up three reviews at most, and one line for the rest", () => {
    const more = [5, 6, 7].map((day): HostReview => ({ ...MOCK_KITCHEN_REVIEWS[0]!, id: `extra-${day}`, writtenAt: `2026-10-0${day}T09:00`, privateNote: null }));
    const rows = homeTodos(MOCK_KITCHEN_EXPERIENCES, [], [], MOCK_TODAY, MOCK_NOW, [...MOCK_KITCHEN_REVIEWS, ...more]).filter((todo) => todo.key.startsWith("guest-review"));
    expect(rows.map((todo) => todo.key)).toEqual(["guest-review-rv-5013", "guest-review-rv-5020", "guest-review-extra-7", "guest-reviews-more"]);
    expect(rows[3]).toEqual({
      key: "guest-reviews-more",
      status: null,
      aside: null,
      title: "ほかに 3 件のレビュー",
      detail: "",
      approval: null,
      action: { label: "レビューを見る", href: "/host/reviews", primary: false },
    });
    // Without reviews, no review rows and no line.
    expect(homeTodos(MOCK_KITCHEN_EXPERIENCES, [], [], MOCK_TODAY, MOCK_NOW, []).some((todo) => todo.key.startsWith("guest-review"))).toBe(false);
  });

  it("shows today's sessions however far along, tomorrow's, and the next ones from the day after tomorrow, each opening この回", () => {
    const rows = (sessions: readonly HomeUpcoming[]) => sessions.map(({ dateLabel, detail, seats, bookings, dietary, phase }) => [dateLabel, detail, seats, bookings, dietary, phase?.text ?? null]);
    const sessions = homeSessions(MOCK_KITCHEN_EXPERIENCES, MOCK_KITCHEN_BOOKINGS, MOCK_NOW);
    // Today's tea time is over by 15:30 and nobody's attendance is recorded yet (#107).
    expect(rows(sessions.today)).toEqual([["10月21日（水）", "13:00 開始 · 2時間", "4 / 8人", "2件", "ナッツなし 1 人", "終了 · 出欠が未記録"]]);
    expect(sessions.today[0]).toMatchObject({ phase: { tone: "warn" }, href: "/host/bookings/session?date=2026-10-21&start=13%3A00&experience=community-dinner&offer=offer-tea" });
    // The food wishes count everyone who keeps a seat, as "4 / 8人" does: the vegetarian is still a request.
    expect(rows(sessions.tomorrow)).toEqual([["10月22日（木）", "18:00 開始 · 2時間", "4 / 8人", "2件", "ベジタリアン 1 人", null]]);
    expect(sessions.tomorrow[0]!.href).toBe("/host/bookings/session?date=2026-10-22&start=18%3A00&experience=community-dinner&offer=offer-dinner");
    // The tea time on the 25th only has a booking the traveler asked to cancel: no session to prepare.
    expect(rows(sessions.later)).toEqual([
      ["10月24日（土）", "18:00 開始 · 2時間", "1 / 8人", "1件", "甲殻類なし 1 人", null],
      ["10月27日（火）", "18:00 開始 · 2時間", "3 / 8人", "1件", "", null],
      ["10月29日（木）", "18:00 開始 · 2時間", "3 / 8人", "1件", "生魚なし 1 人", null],
    ]);
    expect(homeSessions(MOCK_KITCHEN_EXPERIENCES, MOCK_KITCHEN_BOOKINGS, MOCK_NOW, 1).later).toHaveLength(1);
    // Today: before, during and after the start, each offer its own session with its own time, length and capacity.
    const tea: HostBooking = { ...MOCK_KITCHEN_BOOKINGS.find((booking) => booking.id === "bk-2033")!, id: "tea", status: "confirmed", date: MOCK_TODAY };
    const dinner: HostBooking = { ...MOCK_KITCHEN_BOOKINGS.find((booking) => booking.id === "bk-2038")!, id: "dinner", date: MOCK_TODAY };
    const phases = (bookings: HostBooking[], now: string) => homeSessions(MOCK_KITCHEN_EXPERIENCES, bookings, now).today.map((row) => [row.detail, row.phase]);
    expect(phases([tea, dinner], MOCK_NOW)).toEqual([
      ["13:00 開始 · 2時間", { text: "終了 · 出欠が未記録", tone: "warn" }],
      ["18:00 開始 · 2時間", { text: "開始前", tone: "muted" }],
    ]);
    expect(phases([tea, dinner], "2026-10-21T14:59").map(([, phase]) => phase)).toEqual([{ text: "開催中", tone: "muted" }, { text: "開始前", tone: "muted" }]);
    // Once everyone's attendance is recorded, an ended session is just over.
    expect(phases([{ ...tea, attendance: "no_show" }], MOCK_NOW)).toEqual([["13:00 開始 · 2時間", { text: "終了", tone: "muted" }]]);
    const today = homeSessions(MOCK_KITCHEN_EXPERIENCES, [tea, dinner], MOCK_NOW);
    expect([today.tomorrow, today.later]).toEqual([[], []]);
  });

  it("counts the time left and the time since in Japanese, rounded down", () => {
    expect(["2026-10-21T15:31", "2026-10-21T16:10", "2026-10-21T21:59", "2026-10-23T15:29", "2026-10-23T15:30", "2026-10-24T18:00"].map((deadline) => remainingJa(deadline, MOCK_NOW))).toEqual([
      "あと 1 分",
      "あと 40 分",
      "あと 6 時間",
      "あと 47 時間",
      "あと 2 日",
      "あと 3 日",
    ]);
    expect(remainingJa(MOCK_NOW, MOCK_NOW)).toBe("期限を過ぎています");
    expect(["2026-10-21T15:30", "2026-10-21T15:00", "2026-10-21T13:24", "2026-10-20T15:31", "2026-10-18T09:00"].map((at) => agoJa(at, MOCK_NOW))).toEqual(["たった今", "30 分前", "2 時間前", "23 時間前", "3 日前"]);
    // Across a month and a year.
    expect(minutesBetween("2026-12-31T23:30", "2027-01-01T00:10")).toBe(40);
    expect([addDays("2026-10-31", 1), addDays("2026-12-31", 1), shortDateWithWeekdayJa("2026-10-22")]).toEqual(["2026-11-01", "2027-01-01", "10/22（木）"]);
  });

  it("sums the month as 売上 does: sales, refunds and what is still to be paid out, without counting payouts as sales", () => {
    expect(homeMonth(MOCK_KITCHEN_SALES, MOCK_SALES_PERIOD.current)).toEqual({
      label: "10月",
      figures: [{ label: "売上", value: "¥390,000" }, { label: "返金", value: "−¥60,000" }, { label: "入金予定", value: "¥139,500" }, { label: "確定した予約", value: "8件" }],
      note: null,
      hasBookings: true,
    });
    expect(homeMonth(MOCK_KITCHEN_SALES, { year: 2026, month: 9 })).toEqual({
      label: "9月",
      figures: [{ label: "売上", value: "¥225,000" }, { label: "確定した予約", value: "4件" }],
      note: null,
      hasBookings: true,
    });
    expect(homeMonth(MOCK_KITCHEN_SALES, { year: 2026, month: 11 })).toEqual({
      label: "11月", figures: [], note: null, hasBookings: false,
    });
    expect(homeMonth(MOCK_KITCHEN_SALES.filter((line) => line.kind === "refund"), { year: 2026, month: 10 })).toEqual({
      label: "10月", figures: [{ label: "返金", value: "−¥60,000" }], note: null, hasBookings: false,
    });
  });
});

describe("host home in http mode", () => {
  const pages = [
    { id: "page-draft", title: "Synthetic draft", status: "DRAFT" as const },
    { id: "page-untitled", title: "", status: "DRAFT" as const },
    { id: "page-checked", title: "Synthetic checked", status: "PUBLISHED" as const },
    { id: "page-listed", title: "Synthetic listed", status: "PUBLISHED" as const },
    { id: "page-stopped", title: "Synthetic stopped", status: "UNPUBLISHED" as const },
  ];
  // Asked at 01:00 on 10月30日 in Japan (the day before in UTC).
  const listings = { "page-checked": { status: "REQUESTED" as const, consentedAt: "2026-10-29T16:00:00.000Z" }, "page-listed": { status: "ACTIVE" as const, consentedAt: "2026-10-01T00:00:00.000Z" }, "page-stopped": { status: "REQUESTED" as const, consentedAt: null } };

  it("lists NIHO's drafts to finish, then the published pages NIHO is checking, as the preview's rows", () => {
    expect(pageTodos(pages, listings)).toEqual([
      { key: "draft-page-draft", status: { label: "下書き", tone: "draft" }, aside: null, title: "Synthetic draft の原稿を仕上げる", detail: "", approval: null, action: { label: "編集する", href: "/host/experiences/page-draft", primary: false } },
      { key: "draft-page-untitled", status: { label: "下書き", tone: "draft" }, aside: null, title: "題名なし の原稿を仕上げる", detail: "", approval: null, action: { label: "編集する", href: "/host/experiences/page-untitled", primary: false } },
      { key: "review-page-checked", status: { label: "審査待ち", tone: "wait" }, aside: null, title: "Synthetic checked", detail: "10月30日に申請 · NIHO が確認中", approval: null, action: null },
    ]);
    expect(pageTodos([{ ...pages[2]! }], { "page-checked": { status: "REQUESTED", consentedAt: null } })[0]?.detail).toBe("NIHO が確認中");
    // A listing not read says nothing.
    expect(pageTodos([pages[2]!], {})).toEqual([]);
  });

  it("puts the threads first, then the reviews, then NIHO's pages", () => {
    const todos = liveHomeTodos({ threads: MOCK_KITCHEN_THREADS, reviews: MOCK_KITCHEN_REVIEWS, reviewExperiences: MOCK_KITCHEN_EXPERIENCES, pages, listings, now: MOCK_NOW });
    const kinds = todos.map((todo) => todo.key.replace(/-.*$/, ""));
    expect(kinds.indexOf("guest")).toBeGreaterThan(kinds.lastIndexOf("thread"));
    expect(kinds.indexOf("draft")).toBeGreaterThan(kinds.lastIndexOf("guest"));
    expect(kinds.at(-1)).toBe("review");
    expect(kinds).not.toContain("booking");
    expect(homeBadgeCount(todos)).toBe(todos.filter((todo) => todo.key.startsWith("thread-")).length);
    expect(liveHomeTodos({ threads: [], reviews: [], reviewExperiences: [], pages: [], listings: {}, now: MOCK_NOW })).toEqual([]);
  });

  it("opens each waiting Experience thread directly in メッセージ", () => {
    const live = liveHomeTodos({ threads: MOCK_KITCHEN_THREADS, reviews: [], reviewExperiences: [], pages: [], listings: {}, now: MOCK_NOW });
    const preview = homeTodos(MOCK_KITCHEN_EXPERIENCES, [], MOCK_KITCHEN_THREADS, MOCK_TODAY, MOCK_NOW);
    expect(live.map((todo) => todo.key)).toEqual(preview.filter((todo) => todo.key.startsWith("thread-")).map((todo) => todo.key));
    expect(live.find((todo) => todo.key === "thread-th-3012")?.action).toEqual({ label: "返信する", href: "/host/messages?thread=th-3012", primary: true });
    for (const todo of live) expect(todo.action?.href).toBe(`/host/messages?thread=${todo.key.slice("thread-".length)}`);
    for (const todo of preview.filter((row) => row.key.startsWith("thread-"))) expect(todo.action?.href).toBe(`/host/messages?thread=${todo.key.slice("thread-".length)}`);
  });

  it("names the sources that could not be read", () => {
    expect(homeTodosFailedText(["messages"])).toBe("メッセージを読み込めませんでした。次にすることに出ていないものがあるかもしれません。");
    expect(homeTodosFailedText(["messages", "reviews"])).toBe("メッセージとレビューを読み込めませんでした。次にすることに出ていないものがあるかもしれません。");
    expect(homeTodosFailedText(["messages", "reviews", "experiences"])).toBe("メッセージ、レビュー、NIHO の体験を読み込めませんでした。次にすることに出ていないものがあるかもしれません。");
  });
});
