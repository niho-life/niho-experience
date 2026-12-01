import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { HostCalendarData } from "@/experience/calendar-contract";
import { googleState } from "./google-state";
import { HostCalendarHeader } from "./HostCalendarHeader";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(), usePathname: () => "/host/calendar", useRouter: () => ({ push: () => undefined, replace: () => undefined }) }));
vi.mock("next/link", () => ({ default: ({ href, children, className }: { href: string; children: unknown; className?: string }) => createElement("a", { href, className }, children as string) }));

const google: HostCalendarData["google"] = { connected: true, canManage: true, blockingEnabled: true, syncStatus: "FRESH" };
const googleView = googleState(google, { today: "2026-12-01" });
const data: HostCalendarData = {
  scope: "MEMBER", preview: false, canEdit: true, experiences: [{ id: "a", title: "合成の料理体験" }, { id: "b", title: "合成の茶会体験" }], rules: [], occurrences: [], busyIntervals: [], google,
};
const head = (over: Partial<Parameters<typeof HostCalendarHeader>[0]> = {}) => renderToStaticMarkup(createElement(HostCalendarHeader, {
  airy: true, title: "カレンダー", apiPath: "/host/calendar/data", providerId: "provider", data, view: "month", days: ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"],
  day: "2026-12-02", today: "2026-12-01", selectedProducts: null, google: googleView, canAdd: true, navLocked: false, onFilter: () => undefined, onView: () => undefined, onMove: () => undefined,
  onDate: () => undefined, onGoogle: () => undefined, onAdd: () => undefined, ...over,
}));
/** The opening tag of the button that has this word in its markup. */
const tagOf = (html: string, word: string) => html.split("<button").find((part) => part.includes(word))?.split(">")[0] ?? "";

describe("HostCalendarHeader (#839)", () => {
  it("lets every entrance work while nothing is being saved", () => {
    const html = head();
    for (const word of ['aria-label="Google カレンダー、接続中"', 'aria-label="絞り込み"', 'aria-label="前の月"', 'aria-label="次の月"', "開催日を追加"]) expect(tagOf(html, word), word).not.toContain('disabled=""');
    expect(html).not.toContain("inert");
  });

  it("stops every entrance while a save runs or its result is unknown: the date, the filter, the view, Google and 開催日を追加", () => {
    const html = head({ navLocked: true, day: "2026-12-12", today: "2026-12-01", view: "week" });
    for (const word of ['aria-label="Google カレンダー、接続中"', 'aria-label="絞り込み"', 'aria-label="前の週"', 'aria-label="次の週"', "aria-haspopup=\"dialog\" aria-expanded=\"false\" disabled=\"\" class=\"text-title"]) expect(tagOf(html, word), word).toContain('disabled=""');
    expect(html).toContain("inert");
    expect(html.match(/>今日</g)).toHaveLength(2);
    expect(html.match(/<button[^>]*disabled=""[^>]*>今日/g)).toHaveLength(2);
    // The add entrance follows canAdd, which the workspace turns off for the same reason.
    expect(tagOf(head({ canAdd: false }), "開催日を追加")).toContain('disabled=""');
  });
});
