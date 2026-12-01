import { describe, expect, it } from "vitest";
import type { HostCalendarData } from "@/experience/calendar-contract";
import { ASK_OWNER_TEXT, googleCheckedLabel, googleDateLabel, googleState, mergeGoogleRead, type GoogleStateOptions } from "./google-state";

type Google = HostCalendarData["google"];
const base: Google = { connected: true, canManage: true, blockingEnabled: true, syncStatus: "FRESH" };
const state = (over: Partial<Google> = {}, options: Partial<GoogleStateOptions> = {}) => googleState({ ...base, ...over }, { today: "2026-12-01", ...options });

describe("googleState (#860): one reading of the Google row for the button, the line, the band and the sheet", () => {
  it("未接続: the way in is the sheet; only the OWNER is told to connect", () => {
    const owner = state({ connected: false });
    expect(owner).toMatchObject({ kind: "none", word: "未接続", line: "Google カレンダーとつなぐ", dot: "none", band: null, canSync: false, canReconnect: false, askOwner: false });
    expect(state({ connected: false, canManage: false })).toMatchObject({ kind: "none", line: "Google カレンダーは未接続です", band: null });
  });

  it("接続中: connected and the read is current says so, with no band, whoever looks", () => {
    for (const canManage of [true, false]) {
      expect(state({ canManage })).toMatchObject({ kind: "ok", word: "接続中", line: "Google カレンダーと接続中", dot: "ok", pill: "ok", band: null, canSync: false, canReconnect: false, askOwner: false });
    }
    // Google not stopping sales: nothing to wait for, nothing to say beyond connected.
    expect(state({ blockingEnabled: false })).toMatchObject({ kind: "ok", band: null });
  });

  it("確認しています: a late read is not the attention colour, offers nothing to press, and is one quiet line", () => {
    const checking = state({ syncStatus: "STALE" });
    expect(checking).toMatchObject({ kind: "checking", word: "確認中", line: "Google の予定を確認しています", dot: "none", pill: "draft", canSync: false, canReconnect: false, askOwner: false });
    expect(checking.band).toEqual({ tone: "quiet", text: "Google の予定を確認しています" });
    // Even when an occurrence is waiting on it, the first moments are only a line: it is about to be read again by itself.
    expect(state({ syncStatus: "STALE" }, { salesStopped: true }).band?.tone).toBe("quiet");
    expect(state({ syncStatus: "STALE", blockingEnabled: false }).band).toBeNull();
    expect(state({ syncStatus: "STALE", canManage: false })).toMatchObject({ kind: "checking", canSync: false, askOwner: false });
  });

  it("確認できていません: after the screen has read again and it is still late, the OWNER gets 「いま確認する」 and the others are told whom to ask", () => {
    const owner = state({ syncStatus: "STALE" }, { stalled: true });
    expect(owner).toMatchObject({ kind: "checking", word: "未確認", dot: "warn", pill: "wait", canSync: true, canReconnect: false, askOwner: false });
    expect(owner.line).toBe("Google の予定をまだ確認できていません。確認できるまで、新しい予約を止めています");
    expect(owner.band).toEqual({ tone: "quiet", text: owner.line });
    // It is a band only when something in view is closed because of it, and then it says that.
    const stopped = state({ syncStatus: "STALE" }, { stalled: true, salesStopped: true });
    expect(stopped.band?.tone).toBe("warn");
    // Every occurrence that needs Google is closed by a late read, not some: the sentence is the same whatever is in view.
    expect(stopped.line).toBe(owner.line);
    expect(stopped.line).not.toContain("一部");
    const other = state({ syncStatus: "STALE", canManage: false }, { stalled: true });
    expect(other).toMatchObject({ canSync: false, askOwner: true });
    expect(state({ syncStatus: "STALE", blockingEnabled: false }, { stalled: true })).toMatchObject({ line: "Google の予定をまだ確認できていません", band: null });
  });

  it("読めない: a failed read says new bookings are stopped, and offers 「いま確認する」 and 「つなぎ直す」 to the OWNER only", () => {
    const owner = state({ syncStatus: "FAILED" });
    expect(owner).toMatchObject({ kind: "failed", word: "読めません", line: "Google の予定を読めないため、新しい予約を止めています", dot: "warn", pill: "wait", canSync: true, canReconnect: true, askOwner: false });
    expect(owner.band).toEqual({ tone: "stop", text: owner.line });
    expect(state({ syncStatus: "FAILED", canManage: false })).toMatchObject({ canSync: false, canReconnect: false, askOwner: true });
    // The same failure does not stop anything when Google is not what closes bookings: it is said, but not as a band.
    expect(state({ syncStatus: "FAILED", blockingEnabled: false })).toMatchObject({ line: "Google の予定を読めていません", band: null });
  });

  it("接続が切れた: permission taken back, or a connection nobody can read, says so, what happens to bookings, and offers only 「つなぎ直す」", () => {
    for (const syncStatus of ["FAILED", "STALE", "FRESH"] as const) {
      const lost = state({ needsReconnect: true, syncStatus });
      expect(lost, syncStatus).toMatchObject({ kind: "reconnect", word: "接続が切れています", dot: "warn", pill: "wait", canSync: false, canReconnect: true, askOwner: false });
      expect(lost.line).toBe("Google との接続が切れました。新しい予約を止めています。いまの予約はそのままです");
      expect(lost.band).toEqual({ tone: "stop", text: lost.line });
    }
    expect(state({ needsReconnect: true, canManage: false })).toMatchObject({ canReconnect: false, askOwner: true });
    expect(state({ needsReconnect: true, blockingEnabled: false })).toMatchObject({ line: "Google との接続が切れました。いまの予約はそのままです", band: null });
  });

  it("一部だけ: a current read that ends before the view does says where it ends, only while Google stops sales, and never as an alarm by itself", () => {
    const partial = state({ coveredThrough: "2027-12-02" });
    expect(partial).toMatchObject({ kind: "partial", word: "接続中", line: "2027年12月2日より先は、Google の予定をまだ読んでいません", dot: "ok", pill: "ok", canSync: false, canReconnect: false });
    expect(partial.band).toEqual({ tone: "quiet", text: partial.line });
    expect(state({ coveredThrough: "2026-12-20" }).line).toBe("12月20日より先は、Google の予定をまだ読んでいません");
    expect(state({ coveredThrough: "2026-12-20" }, { salesStopped: true }).band?.tone).toBe("warn");
    expect(state({ coveredThrough: "2026-12-20", blockingEnabled: false })).toMatchObject({ kind: "ok", band: null });
  });

  it("never writes 「要確認」 for Google, in any state, for anyone", () => {
    for (const canManage of [true, false]) for (const blockingEnabled of [true, false]) for (const stalled of [true, false]) {
      for (const over of [{ connected: false }, {}, { syncStatus: "STALE" as const }, { syncStatus: "FAILED" as const }, { needsReconnect: true }, { coveredThrough: "2027-01-05" }]) {
        const text = JSON.stringify(state({ canManage, blockingEnabled, ...over }, { stalled }));
        expect(text, JSON.stringify([over, canManage, blockingEnabled, stalled])).not.toContain("要確認");
      }
    }
  });

  it("tells a non-OWNER whom to ask whenever something needs doing, and never offers them a button", () => {
    for (const over of [{ syncStatus: "FAILED" as const }, { needsReconnect: true }]) {
      const view = state({ canManage: false, ...over });
      expect(view.askOwner).toBe(true);
      expect(view.canSync || view.canReconnect).toBe(false);
    }
    expect(ASK_OWNER_TEXT).toBe("オーナーに確認を頼んでください");
  });

  it("writes dates in the host's days: the year only when it is not this year, and the last read in Japan time", () => {
    expect(googleDateLabel("2026-12-05", "2026-12-01")).toBe("12月5日");
    expect(googleDateLabel("2027-01-05", "2026-12-01")).toBe("2027年1月5日");
    expect(googleCheckedLabel("2026-12-01T09:25:00.000Z")).toBe("12月1日 18:25");
    expect(googleCheckedLabel("2026-12-31T15:05:00.000Z")).toBe("1月1日 00:05");
  });

  it("takes from a quiet re-read only Google's state, the busy times and each occurrence's availabilityReason, never the versions a form is saved against", () => {
    const item = (over: Record<string, unknown> = {}) => ({
      id: "rule@2026-12-05", ruleId: "rule", sourceLocalDate: "2026-12-05", localDate: "2026-12-05", localStartTime: "18:00", timeZone: "Asia/Tokyo" as const,
      startUtc: "2026-12-05T09:00:00.000Z", endUtc: "2026-12-05T11:00:00.000Z", durationMinutes: 120, capacity: 8, bookingCutoffMinutes: 120,
      busyBufferBeforeMinutes: 0, busyBufferAfterMinutes: 0, status: "OPEN" as const, rescheduled: false, experienceId: "dinner", experienceTitle: "合成の料理体験",
      availableSeats: 3, availabilityReason: "GOOGLE_SYNC_UNAVAILABLE" as const, confirmedSeats: 5, heldSeats: 0, canReschedule: true, overrideVersion: 1, salesStateVersion: 1, ...over,
    });
    const view = (occurrences: ReturnType<typeof item>[], google: Google, busy: { startUtc: string; endUtc: string }[] = []): HostCalendarData => ({
      scope: "MEMBER", preview: false, canEdit: true, experiences: [{ id: "dinner", title: "合成の料理体験" }], rules: [], occurrences, busyIntervals: busy, google,
    });
    const current = view([item()], { ...base, syncStatus: "STALE" });
    // Another screen saved in the meantime: newer versions, a moved time, another status, a new occurrence.
    const result = view([
      item({ availabilityReason: "AVAILABLE", overrideVersion: 2, salesStateVersion: 2, localStartTime: "19:00", status: "CLOSED", availableSeats: 0 }),
      item({ id: "rule@2026-12-06", localDate: "2026-12-06" }),
    ], { ...base, syncStatus: "FRESH", lastCheckedAt: "2026-12-01T10:00:00.000Z" }, [{ startUtc: "2026-12-05T01:00:00.000Z", endUtc: "2026-12-05T02:00:00.000Z" }]);
    const merged = mergeGoogleRead(current, result);
    expect(merged.google).toEqual(result.google);
    expect(merged.busyIntervals).toEqual(result.busyIntervals);
    expect(merged.occurrences).toHaveLength(1);
    expect(merged.occurrences[0]).toMatchObject({ availabilityReason: "AVAILABLE", overrideVersion: 1, salesStateVersion: 1, localStartTime: "18:00", status: "OPEN", availableSeats: 3 });
    // An occurrence the re-read does not mention keeps what it had.
    expect(mergeGoogleRead(current, view([], { ...base })).occurrences[0]).toEqual(current.occurrences[0]);
    // The operator's calendar has no Google at all: nothing is taken.
    expect(mergeGoogleRead({ ...current, scope: "OPERATOR" }, result)).toEqual({ ...current, scope: "OPERATOR" });
  });
});
