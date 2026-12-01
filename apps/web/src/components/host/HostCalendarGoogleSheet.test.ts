import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { HostCalendarData } from "@/experience/calendar-contract";
import { GOOGLE_RECONNECT_ACTION_TEXT, googleDisconnectEffectText, googleLostText } from "@/host/calendar";
import { HostCalendarGoogleSheet } from "./HostCalendarGoogleSheet";
import { googleState } from "./google-state";

vi.mock("next/link", () => ({ default: ({ href, children, className }: { href: string; children: unknown; className?: string }) => createElement("a", { href, className }, children as string) }));

const google = (over: Partial<HostCalendarData["google"]> = {}): HostCalendarData["google"] => ({ connected: true, canManage: true, blockingEnabled: true, syncStatus: "FRESH", ...over });
const render = (value: HostCalendarData["google"]) => renderToStaticMarkup(createElement(HostCalendarGoogleSheet, {
  google: value, state: googleState(value, { today: "2026-12-01" }), providerId: "provider", anchor: undefined as unknown as HTMLElement, disabled: false, saving: false,
  feedback: null, onSync: () => undefined, onDisconnect: async () => true, onPickerSync: () => undefined, onClose: () => undefined,
}));

describe("what Google being cut off, and cutting it off, does (#866)", () => {
  it("says it in the same sentence in the calendar, the sheet and settings, and what to do", () => {
    expect(googleLostText(true)).toBe("Google との接続が切れました。新しい予約を止めています。いまの予約はそのままです");
    expect(googleLostText(false)).toBe("Google との接続が切れました。いまの予約はそのままです");
    // The calendar's state is that sentence.
    expect(googleState(google({ needsReconnect: true }), { today: "2026-12-01" }).line).toBe(googleLostText(true));
    const html = render(google({ needsReconnect: true }));
    expect(html).toContain(googleLostText(true));
    expect(html).toContain(GOOGLE_RECONNECT_ACTION_TEXT);
    expect(html).toContain("Google でつなぎ直す");
  });

  it("says before it is cut off that bookings may now come in over Google's events, and what happens to venues and instructors", () => {
    expect(googleDisconnectEffectText(false)).toBe("予約は消えません。書き込んだ予定は残ります。Google に予定がある時間にも、予約が入るようになります。");
    expect(googleDisconnectEffectText(true)).toContain("会場・講師の Google を使っている体験は、つなぎ直すか「使わない」に変えるまで、新しい予約を止めます");
    expect(googleDisconnectEffectText(true)).toContain("Google に予定がある時間にも予約が入るようになります");
  });
});
