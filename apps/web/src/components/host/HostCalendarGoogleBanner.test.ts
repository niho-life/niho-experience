import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { HostCalendarData } from "@/experience/calendar-contract";
import { HostCalendarGoogleBanner } from "./HostCalendarGoogleSheet";

const google = (over: Partial<HostCalendarData["google"]> = {}): HostCalendarData["google"] => ({ connected: true, canManage: true, blockingEnabled: true, syncStatus: "FAILED", ...over });
const render = (value: HostCalendarData["google"], disabled = false, salesStopped = false) => renderToStaticMarkup(createElement(HostCalendarGoogleBanner, { google: value, providerId: "provider", disabled, salesStopped, onSync: () => undefined }));

describe("HostCalendarGoogleBanner (#839)", () => {
  it("is shown on the same condition as before: Google blocks sales and the sync is not fresh", () => {
    expect(render(google({ syncStatus: "FRESH" }))).toBe("");
    expect(render(google({ blockingEnabled: false }))).toBe("");
    expect(render(google({ blockingEnabled: false, syncStatus: "STALE" }))).toBe("");
    expect(render(google({ syncStatus: "STALE" }))).not.toBe("");
    expect(render(google())).not.toBe("");
  });

  it("is a band that is announced at once when the failed read stops sales, with the two ways out for a manager", () => {
    const html = render(google());
    expect(html).toContain('data-host-notice="stop"');
    expect(html).toContain('role="alert"');
    expect(html).toContain("Google の予定を確認できません。受付を止めています");
    expect(html).toContain("いま確認する");
    expect(html).toContain("/host/calendar/google/connect");
    expect(html).toContain("つなぎ直す");
    expect(render(google({ canManage: false }))).not.toContain("いま確認する");
    expect(render(google({ canManage: false }))).not.toContain("つなぎ直す");
    expect(render(google(), true)).toMatch(/disabled=""[^>]*>いま確認する/);
  });

  it("is one quiet line while the period is only not yet confirmed, and never says sales are stopped", () => {
    const html = render(google({ syncStatus: "STALE" }));
    expect(html).toContain('data-host-notice="quiet"');
    expect(html).toContain('role="status"');
    expect(html).toContain("この期間の予定はまだ確認できていません");
    expect(html).not.toContain("受付を止めています");
    expect(html).not.toContain("いま確認する");
    expect(html).not.toContain("<button");
  });

  it("is a band, not a line, once the unconfirmed period has actually stopped an occurrence from being open", () => {
    const html = render(google({ syncStatus: "STALE" }), false, true);
    expect(html).toContain('data-host-notice="warn"');
    expect(html).toContain("この期間の予定はまだ確認できていません");
    expect(html).not.toContain('data-host-notice="quiet"');
    // The failed read stays the strongest band however it is asked.
    expect(render(google(), false, true)).toContain('data-host-notice="stop"');
    // And the condition to show anything at all is untouched by it.
    expect(render(google({ syncStatus: "FRESH" }), false, true)).toBe("");
    expect(render(google({ blockingEnabled: false, syncStatus: "STALE" }), false, true)).toBe("");
  });
});
