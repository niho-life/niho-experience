import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { HostCalendarData } from "@/experience/calendar-contract";
import { HostCalendarDayPanel, type HostCalendarDayPanelProps } from "./HostCalendarDayPanel";

vi.mock("next/image", () => ({ default: ({ src, alt, className }: { src: string; alt: string; className?: string }) => createElement("img", { src, alt, className }) }));
vi.mock("next/link", () => ({ default: ({ href, children, className }: { href: string; children: unknown; className?: string }) => createElement("a", { href, className }, children as string) }));

type Occurrence = HostCalendarData["occurrences"][number];

function occurrence(hour: number, over: Partial<Occurrence> = {}): Occurrence {
  const day = "2026-12-05";
  return {
    id: `occ-${hour}`, ruleId: "rule", sourceLocalDate: day, localDate: day, localStartTime: `${hour}:00`, timeZone: "Asia/Tokyo",
    startUtc: `${day}T${String(hour - 9).padStart(2, "0")}:00:00.000Z`, endUtc: `${day}T${String(hour - 7).padStart(2, "0")}:00:00.000Z`,
    durationMinutes: 120, capacity: 8, bookingCutoffMinutes: 120, busyBufferBeforeMinutes: 0, busyBufferAfterMinutes: 0, status: "OPEN", rescheduled: false,
    experienceId: "dinner", experienceTitle: "合成の料理体験", availableSeats: 3, availabilityReason: "AVAILABLE", confirmedSeats: 5, heldSeats: 0, canReschedule: true, ...over,
  };
}

function calendar(over: Partial<HostCalendarData> = {}): HostCalendarData {
  return {
    scope: "MEMBER", preview: false, canEdit: true, experiences: [{ id: "dinner", title: "合成の料理体験" }], rules: [], occurrences: [], busyIntervals: [],
    google: { connected: false, canManage: true, blockingEnabled: false, syncStatus: "STALE" }, ...over,
  };
}

function props(over: Partial<HostCalendarDayPanelProps> = {}, detail: Partial<HostCalendarDayPanelProps["detail"]> = {}): HostCalendarDayPanelProps {
  const item = occurrence(18);
  return {
    day: "2026-12-05", ready: true, failed: false, items: [item], selected: item, warnedIds: new Set(), data: calendar({ occurrences: [item] }), locked: false, showAdd: true, canAdd: true,
    feedback: null, google: null, onPick: () => undefined, onAdd: () => undefined,
    detail: {
      providerId: "provider", productEditBase: "/host/experiences", canOpenBookings: true, canOpenProduct: true, dataFresh: true, saving: false, pending: false, anchorsBusy: false,
      channelState: { kind: "disabled" }, salesChange: null, onCommand: () => undefined, onSales: () => undefined, onAirbnbBusy: () => undefined, ...detail,
    },
    ...over,
  };
}
const render = (over: Partial<HostCalendarDayPanelProps> = {}, detail: Partial<HostCalendarDayPanelProps["detail"]> = {}) => renderToStaticMarkup(createElement(HostCalendarDayPanel, props(over, detail)));

describe("HostCalendarDayPanel (#839)", () => {
  it("claims nothing about a day while its data is not on hand, and does not say 'loading' once the read failed", () => {
    const loading = render({ ready: false, data: null, items: [], selected: null });
    expect(loading).toContain("読み込んでいます");
    expect(loading).not.toContain("開催はありません");
    const failed = render({ ready: false, failed: true, data: null, items: [], selected: null, feedback: createElement("p", null, "読み込めませんでした") });
    expect(failed).not.toContain("読み込んでいます");
    expect(failed).not.toContain("開催はありません");
    expect(failed).toContain("読み込めませんでした");
  });

  it("says a day has no occurrences and offers the one add action beside it (disabled while it cannot be used)", () => {
    const empty = render({ items: [], selected: null });
    expect(empty).toContain("開催はありません");
    expect(empty).toContain("この日に開催を追加");
    expect(empty).not.toContain('disabled=""');
    expect(render({ items: [], selected: null, canAdd: false })).toMatch(/<button[^>]*disabled=""[^>]*>この日に開催を追加/);
    const readOnly = render({ items: [], selected: null, showAdd: false });
    expect(readOnly).not.toContain("この日に開催を追加");
    expect(readOnly).toContain("このカレンダーは変更できません");
  });

  it("shows one occurrence's detail straight away: the time, then 受付, 予約 and 日時", () => {
    const html = render();
    expect(html).toContain("18:00–20:00");
    expect(html).toContain("予約を受付中");
    expect(html).toContain("あと3人");
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-label="予約受付"');
    expect(html).toContain("5 / 8人");
    expect(html).toContain("日時");
    expect(html).not.toContain('role="group"');
  });

  it("does not say 受付中 while travelers cannot book: the switch stays on, the words say why not", () => {
    const item = occurrence(18, { availabilityReason: "GOOGLE_SYNC_UNAVAILABLE" });
    const html = render({ items: [item], selected: item });
    expect(html).toContain("いまは受け付けていません");
    expect(html).not.toContain("予約を受付中");
    expect(html).toMatch(/role="switch"[^>]*checked=""|checked=""[^>]*role="switch"/);
  });

  it("switches between a day's occurrences with the shared segmented control, the chosen one pressed, and does not move while locked", () => {
    const a = occurrence(11);
    const b = occurrence(18, { experienceId: "tea", experienceTitle: "合成の茶会体験" });
    const html = render({ items: [a, b], selected: b, warnedIds: new Set([a.id]) });
    expect(html).toContain("data-host-segmented");
    expect(html).toContain('aria-label="12月5日(土)の開催"');
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html).toContain("11:00 合成の料理体験 要確認");
    expect(html).toContain("18:00 合成の茶会体験");
    expect(html).not.toContain("inert");
    const locked = render({ items: [a, b], selected: b, locked: true });
    expect(locked).toContain("inert");
    expect(render({ items: [occurrence(18)] })).not.toContain("data-host-segmented");
    const same = render({ items: [occurrence(11), occurrence(18)], selected: b });
    expect(same).toContain(">11:00<");
    expect(same).not.toContain("11:00 合成の料理体験");
  });

  it("writes 「受付を休止中」 with the bookings that stay, and no seat count for an OPERATOR", () => {
    const closed = occurrence(18, { status: "CLOSED", availabilityReason: "MANUALLY_CLOSED", confirmedSeats: 3 });
    const html = render({ items: [closed], selected: closed, data: calendar({ occurrences: [closed] }) });
    expect(html).toContain("受付を休止中");
    expect(html).toContain("新しい予約は入りません");
    expect(html).toContain("いまの予約（3人）はそのままです");
    const operator = occurrence(18, { confirmedSeats: undefined, availableSeats: undefined, heldSeats: undefined, canReschedule: false });
    const own = render({ items: [operator], selected: operator, data: calendar({ scope: "OPERATOR", occurrences: [operator] }) });
    expect(own).not.toMatch(/\d \/ \d人/);
    expect(own).not.toContain(">予約<");
  });

  it("says why 日時 cannot change when there are bookings, and offers no controls to a viewer", () => {
    const booked = occurrence(18, { canReschedule: false, confirmedSeats: 2 });
    expect(render({ items: [booked], selected: booked, data: calendar({ occurrences: [booked] }) })).toContain("予約があるため変更できません");
    const viewer = render({ data: calendar({ canEdit: false, occurrences: [occurrence(18)] }) });
    expect(viewer).not.toContain('role="switch"');
    expect(viewer).toContain("このカレンダーは変更できません");
    expect(render({ data: calendar({ preview: true, occurrences: [occurrence(18)] }) })).not.toContain('role="switch"');
  });

  it("disables the switch while a save runs, its result is unknown, or the data is not fresh", () => {
    const switchDisabled = /<input[^>]*role="switch"[^>]*disabled=""/;
    expect(render({}, { saving: true })).toMatch(switchDisabled);
    expect(render({}, { pending: true })).toMatch(switchDisabled);
    expect(render({}, { dataFresh: false })).toMatch(switchDisabled);
    expect(render({}, { anchorsBusy: true })).toMatch(switchDisabled);
    expect(render()).not.toMatch(switchDisabled);
  });

  it("writes 反映済み only for a synced channel; pending, checking, unread and failed are other words", () => {
    const row = (label: "SYNCED" | "PENDING" | "CHECKING" | "UNVERIFIED" | "ERROR" | "HELD") => ({ kind: "ready" as const, channels: [{ occurrenceId: "occ-18", site: "Synthetic OTA", desired: "OPEN" as const, label }] });
    expect(render({}, { channelState: row("SYNCED") })).toContain("反映済み");
    for (const [label, word] of [["PENDING", "反映待ち"], ["CHECKING", "確認中"], ["UNVERIFIED", "未確認"], ["ERROR", "要確認"], ["HELD", "保留中"]] as const) {
      const html = render({}, { channelState: row(label) });
      expect(html).toContain(word);
      expect(html).not.toContain("反映済み");
    }
    expect(render({}, { channelState: { kind: "loading" } })).not.toContain("反映済み");
    expect(render({}, { channelState: { kind: "error" } })).not.toContain("反映済み");
    expect(render({}, { channelState: { kind: "disabled" } })).not.toContain("掲載先");
  });

  it("says Google's state in a sentence at the foot, as a 44px button to the Google sheet that stops while a save runs", () => {
    expect(render()).not.toContain("Google カレンダー");
    const open = () => undefined;
    const ok = render({ google: { line: "Google カレンダーと接続中", dot: "ok", disabled: false, onOpen: open } });
    expect(ok).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*min-h-11[^>]*>(?:(?!<\/button>).)*Google カレンダーと接続中/);
    expect(ok).toContain("bg-moss");
    expect(ok).not.toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Google カレンダーと接続中/);
    const warn = render({ google: { line: "Google の予定を読めないため、新しい予約を止めています", dot: "warn", disabled: true, onOpen: open } });
    expect(warn).toContain("bg-warn");
    expect(warn).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*新しい予約を止めています/);
    expect(render({ google: { line: "Google の予定を確認しています", dot: "none", disabled: false, onOpen: open } })).not.toContain("bg-warn");
  });

  it("says when booking ends for an open occurrence that has not begun, in the bookings screen's words, and nothing once it is paused or past its deadline (#866)", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-01T09:00:00.000Z"));
      // Starts 12/5 18:00 with a 2-hour deadline.
      expect(render()).toContain("受付は 12/5 16:00 まで");
      const closed = occurrence(18, { status: "CLOSED", availabilityReason: "MANUALLY_CLOSED" });
      expect(render({ items: [closed], selected: closed, data: calendar({ occurrences: [closed] }) })).not.toContain("受付は 12/5");
      expect(render({}, { dataFresh: false })).not.toContain("受付は 12/5");
      vi.setSystemTime(new Date("2026-12-05T08:00:00.000Z"));
      expect(render()).not.toContain("受付は 12/5");
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives an empty day that cannot be added to its reason in place of the action (#866)", () => {
    const html = render({ items: [], selected: null, showAdd: false, addNote: "過ぎた日には開催日を追加できません" });
    expect(html).toContain("過ぎた日には開催日を追加できません");
    expect(html).not.toContain("この日に開催を追加");
    expect(html).not.toContain("このカレンダーは変更できません");
    // A viewer still hears that the calendar is read-only.
    expect(render({ items: [], selected: null, showAdd: false })).toContain("このカレンダーは変更できません");
  });

  it("makes the press area of the switch 44px or more with the label around it", () => {
    const html = render();
    expect(html).toContain('<label for="calendar-sales-occ-18"');
    expect(html).toContain("p-2.5");
  });

  it("keeps the 「元に戻す」 line only for the change just made to this occurrence", () => {
    const closed = occurrence(18, { status: "CLOSED", availabilityReason: "MANUALLY_CLOSED" });
    const html = render({ items: [closed], selected: closed, data: calendar({ occurrences: [closed] }) }, { salesChange: { previous: "OPEN", desired: "CLOSED", undo: false } });
    expect(html).toContain("受付を休止しました");
    expect(html).toContain("元に戻す");
    expect(render({}, { salesChange: { previous: "OPEN", desired: "CLOSED", undo: true } })).not.toContain("元に戻す");
  });

  it("does not open 繰り返し or 掲載先 while a save runs or its result is unknown (nothing else may start meanwhile)", () => {
    const rule = { id: "rule", experienceId: "dinner", startsOn: "2026-12-01", endsOn: "2026-12-31", recurrence: { kind: "DAILY" }, version: 1 } as unknown as HostCalendarData["rules"][number];
    const item = occurrence(18);
    const withRule = { items: [item], selected: item, data: calendar({ occurrences: [item], rules: [rule] }) };
    const channels = { kind: "ready" as const, channels: [{ occurrenceId: "occ-18", site: "Synthetic OTA", desired: "OPEN" as const, label: "SYNCED" as const }] };
    const pressable = (html: string, word: string) => new RegExp(`<button[^>]*>(?:(?!</button>).)*${word}`).test(html);
    const free = render(withRule, { channelState: channels });
    expect(pressable(free, "繰り返し")).toBe(true);
    expect(pressable(free, "掲載先")).toBe(true);
    for (const busy of [{ saving: true }, { pending: true }, { anchorsBusy: true }]) {
      const html = render(withRule, { channelState: channels, ...busy });
      expect(pressable(html, "繰り返し"), JSON.stringify(busy)).toBe(false);
      expect(pressable(html, "掲載先"), JSON.stringify(busy)).toBe(false);
      expect(html).toContain("繰り返し");
    }
  });
});
