import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { HostCalendarData } from "@/experience/calendar-contract";
import { HostCalendarGoogleBanner } from "./HostCalendarGoogleSheet";
import { googleState, type GoogleStateOptions } from "./google-state";

const google = (over: Partial<HostCalendarData["google"]> = {}): HostCalendarData["google"] => ({ connected: true, canManage: true, blockingEnabled: true, syncStatus: "FAILED", ...over });
const render = (value: HostCalendarData["google"], options: Partial<GoogleStateOptions> = {}, disabled = false) =>
  renderToStaticMarkup(createElement(HostCalendarGoogleBanner, { state: googleState(value, { today: "2026-12-01", ...options }), providerId: "provider", disabled, onSync: () => undefined }));

describe("HostCalendarGoogleBanner (#839, #860)", () => {
  it("shows nothing while the read is current and complete, not connected, or Google is not what closes bookings", () => {
    expect(render(google({ syncStatus: "FRESH" }))).toBe("");
    expect(render(google({ connected: false }))).toBe("");
    expect(render(google({ blockingEnabled: false }))).toBe("");
    expect(render(google({ blockingEnabled: false, syncStatus: "STALE" }), { stalled: true })).toBe("");
    expect(render(google({ syncStatus: "STALE" }))).not.toBe("");
  });

  it("is a band announced at once when the failed read stops bookings, with the two ways out for the OWNER", () => {
    const html = render(google());
    expect(html).toContain('data-host-notice="stop"');
    expect(html).toContain('role="alert"');
    expect(html).toContain("Google の予定を読めないため、新しい予約を止めています");
    expect(html).toContain("いま確認する");
    expect(html).toContain("/host/calendar/google/connect");
    expect(html).toContain("つなぎ直す");
    expect(render(google(), {}, true)).toMatch(/disabled=""[^>]*>いま確認する/);
    expect(render(google(), {}, true)).toMatch(/aria-disabled="true"[^>]*>つなぎ直す/);
  });

  it("tells anyone but the OWNER whom to ask, in place of buttons they may not press", () => {
    const html = render(google({ canManage: false }));
    expect(html).toContain("オーナーに確認を頼んでください");
    expect(html).not.toContain("いま確認する");
    expect(html).not.toContain("つなぎ直す");
    expect(html).not.toContain("<button");
  });

  it("is a band that offers only 「つなぎ直す」 when the connection is gone, and says the bookings already taken stay", () => {
    const html = render(google({ syncStatus: "FRESH", needsReconnect: true }));
    expect(html).toContain('data-host-notice="stop"');
    expect(html).toContain("Google との接続が切れました。新しい予約を止めています。いまの予約はそのままです");
    expect(html).toContain("つなぎ直す");
    expect(html).not.toContain("いま確認する");
  });

  it("is one quiet line while the read is only late, with nothing to press and never the words for stopped sales", () => {
    const html = render(google({ syncStatus: "STALE" }));
    expect(html).toContain('data-host-notice="quiet"');
    expect(html).toContain('role="status"');
    expect(html).toContain("Google の予定を確認しています");
    expect(html).not.toContain("止めています");
    expect(html).not.toContain("いま確認する");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("この期間の予定はまだ確認できていません");
  });

  it("offers 「いま確認する」 once the screen has read again and it is still late, as a band only when an occurrence is actually closed by it", () => {
    const line = render(google({ syncStatus: "STALE" }), { stalled: true });
    expect(line).toContain('data-host-notice="quiet"');
    expect(line).toContain("いま確認する");
    const band = render(google({ syncStatus: "STALE" }), { stalled: true, salesStopped: true });
    expect(band).toContain('data-host-notice="warn"');
    expect(band).toContain("確認できるまで、新しい予約を止めています");
    expect(band).not.toContain("一部");
    expect(render(google({ syncStatus: "FAILED" }), { salesStopped: true })).toContain('data-host-notice="stop"');
  });

  it("is a quiet line saying where the read ends when the view goes past it", () => {
    const html = render(google({ syncStatus: "FRESH", coveredThrough: "2027-12-02" }));
    expect(html).toContain('data-host-notice="quiet"');
    expect(html).toContain("2027年12月2日より先は、Google の予定をまだ読んでいません");
    expect(html).not.toContain("<button");
  });
});
