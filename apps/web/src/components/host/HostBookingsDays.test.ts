import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { bookingDays, bookingGroups } from "@/host/bookings";
import { MOCK_KITCHEN_BOOKINGS, MOCK_TODAY } from "@/host/mock/bookings";
import { MOCK_KITCHEN_EXPERIENCES } from "@/host/mock/experiences";
import type { HostBooking } from "@/host/types";
import { HostBookingsDays } from "./HostBookingsDays";

vi.mock("next/link", () => ({ default: ({ href, children, className, ...rest }: { href: string; children: unknown; className?: string }) => createElement("a", { href, className, ...rest }, children as string) }));

const base = MOCK_KITCHEN_BOOKINGS.find((booking) => booking.id === "bk-2038")!;
const render = (bookings: readonly HostBooking[], props: { filter?: "upcoming" | "past"; selectedId?: string | null } = {}) => {
  const filter = props.filter ?? "upcoming";
  const days = bookingDays(bookingGroups(bookings, MOCK_KITCHEN_EXPERIENCES, { filter, experienceId: null }, MOCK_TODAY));
  return renderToStaticMarkup(createElement(HostBookingsDays, { days, filter, today: MOCK_TODAY, experiences: MOCK_KITCHEN_EXPERIENCES, providerId: "sample-provider", selectedId: props.selectedId ?? null, bookingHref: (id) => `/host/bookings?booking=${id}` })).replace(/<!-- -->/g, "");
};

describe("これから by day (#838)", () => {
  it("puts each day under its own heading, its sessions as cards that open この回, and each guest as a row that opens the booking", () => {
    const html = render(MOCK_KITCHEN_BOOKINGS.filter((booking) => booking.id === "bk-2038"));
    expect(html).toContain("10月22日（木）");
    expect(html).toContain("18:00 – 20:00");
    expect(html).toContain("Kamakura Community Dinner with Locals");
    expect(html).toContain("この回を見る");
    expect(html).toContain("/host/bookings/session?providerId=sample-provider&amp;date=2026-10-22");
    expect(html).toContain('href="/host/bookings?booking=bk-2038"');
    expect(html).toContain("大人2人 ・ 英語");
    expect(html.indexOf("Emma Larsson")).toBeGreaterThan(html.indexOf("10月22日（木）"));
  });

  it("marks today and tomorrow beside the day", () => {
    const today = { ...base, id: "t", date: MOCK_TODAY };
    expect(render([today])).toContain("今日");
    expect(render([{ ...today, date: "2026-10-22" }])).toContain("明日");
  });

  it("shows the memo and every answer whole, in the warning color and never folded", () => {
    const long = "ナッツのアレルギーがあります。".repeat(40);
    const html = render([{ ...base, note: `${long}\nベジタリアンです`, answers: [{ question: "食べものの希望", answer: "えびとかに" }, { question: "到着駅", answer: "鎌倉" }] }]);
    expect(html).toContain(`メモ：<span lang="en">${long} / ベジタリアンです</span>`);
    expect(html).toContain("食べものの希望：");
    expect(html).toContain("えびとかに");
    expect(html).toContain("到着駅：");
    expect(html).toContain("text-warn");
    for (const folded of ["line-clamp", "truncate", "text-ellipsis"]) expect(html).not.toContain(folded);
  });

  it("leaves a row without a memo plain, and says no state for an upcoming 確定 but does for the others", () => {
    const html = render([base, { ...base, id: "p", guest: "Review Guest", status: "payment_review" }]);
    expect(html).not.toContain("メモ：");
    expect(html).not.toContain(">確定<");
    expect(html).toContain("確認待ち");
    // In 過去 the state is said for every row.
    expect(render([{ ...base, date: "2026-10-10" }], { filter: "past" })).toContain("確定");
  });

  it("marks the chosen row and names a reservation site's booking by its badge", () => {
    const html = render([{ ...base, ota: { siteLabel: "GetYourGuide" } as HostBooking["ota"], offerId: "" }, { ...base, id: "other", guest: "Other Guest" }], { selectedId: "bk-2038" });
    expect(html).toContain('aria-current="page"');
    expect(html).toContain("GetYourGuide");
    expect(html).toContain("bg-sand");
  });
});
