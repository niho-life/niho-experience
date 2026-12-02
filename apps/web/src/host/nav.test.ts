import { describe, expect, it } from "vitest";
import { HOST_NAV, withProvider, withQuery } from "@/lib/host/routes";
import { hostBackLink, hostTopHeadingTitle, isHostNavActive, providerSwitchPath } from "./nav";
import { hostDailyNavForChoice, hostHeaderMenuForChoice, hostHeaderNavForChoice, hostNavForChoice, hostNavForRole } from "@/components/host/HostNav";

const selected = (location: string) => HOST_NAV.filter((item) => isHostNavActive(location, item.href)).map((item) => item.label);

describe("host navigation", () => {
  it("puts 分析 (#946) under メニュー on phones: ‹ メニュー back, メニュー stays selected", () => {
    expect(hostBackLink("/host/analytics?period=7")).toEqual({ href: "/host/menu", label: "メニュー" });
    expect(isHostNavActive("/host/analytics", "/host/menu")).toBe(true);
    expect(isHostNavActive("/host/analytics?experience=a", "/host/analytics")).toBe(true);
    expect(hostTopHeadingTitle("/host/analytics")).toBeNull();
  });
  it("keeps seller, host bio and support under settings", () => {
    for (const path of ["/host/profile", "/host/seller", "/host/support?hostKind=EXPERIENCE_PROVIDER&hostId=synthetic-provider"]) {
      expect(selected(path)).toEqual(["設定"]);
      expect(hostBackLink(path)).toEqual({ href: "/host/settings", label: "設定" });
    }
  });
  it("keeps permissioned desktop sections and the five owner phone tabs", () => {
    expect(HOST_NAV.map((item) => item.label)).toEqual(["予約", "カレンダー", "体験", "メッセージ", "分析", "売上", "レビュー", "設定"]);
    expect(hostDailyNavForChoice({ kind: "MEMBER", id: "provider-a", displayName: "Synthetic seller", memberRole: "OWNER" }).map((item) => item.label)).toEqual(["予約", "カレンダー", "体験", "メッセージ", "メニュー"]);
  });

  it("shows the desktop sidebar by role, with messages only for OWNER and COHOST", () => {
    const hrefs = (role: "OWNER" | "EDITOR" | "COHOST" | "VIEWER" | null) => hostNavForRole(role).map((item) => item.href);
    expect(hrefs("OWNER")).toEqual(["/host/bookings", "/host/calendar", "/host/experiences", "/host/messages", "/host/analytics", "/host/sales", "/host/reviews", "/host/settings"]);
    expect(hrefs("EDITOR")).toEqual(["/host/calendar", "/host/experiences", "/host/analytics", "/host/settings"]);
    expect(hrefs("COHOST")).toEqual(["/host/bookings", "/host/calendar", "/host/experiences", "/host/messages", "/host/analytics", "/host/settings"]);
    expect(hrefs("VIEWER")).toEqual(["/host/bookings", "/host/calendar", "/host/experiences", "/host/analytics", "/host/settings"]);
    expect(hrefs(null)).toEqual(hrefs("VIEWER"));
    const member = (memberRole: "OWNER" | "EDITOR" | "COHOST") => ({ kind: "MEMBER", id: "provider-a", displayName: "Synthetic seller", memberRole }) as const;
    expect(hostNavForChoice(member("OWNER")).map((item) => item.label)).not.toContain("ホーム");
    expect(hostNavForChoice(member("OWNER")).map((item) => item.label)).not.toContain("メンバー");
    expect(hostNavForChoice(member("EDITOR")).map((item) => item.label)).not.toContain("メンバー");
    expect(hostDailyNavForChoice(member("OWNER")).map((item) => item.label)).toEqual(["予約", "カレンダー", "体験", "メッセージ", "メニュー"]);
    expect(hostDailyNavForChoice(member("COHOST")).map((item) => item.label)).toEqual(["予約", "カレンダー", "体験", "メッセージ", "メニュー"]);
    expect(hostDailyNavForChoice(member("EDITOR")).map((item) => item.label)).toEqual(["カレンダー", "体験", "メニュー"]);
    expect(hostDailyNavForChoice({ kind: "MEMBER", id: "provider-a", displayName: "Synthetic seller", memberRole: "VIEWER" }).map((item) => item.href)).toEqual(["/host/bookings", "/host/calendar", "/host/experiences", "/host/menu"]);
  });

  it("never gives an operator メンバー or レビュー, even when the server lists them", () => {
    const operator = { kind: "OPERATOR", id: "provider-a", displayName: "Synthetic seller", memberRole: null, screens: ["/host/calendar", "/host/members", "/host/messages", "/host/reviews", "/host/settings"] } as const;
    expect(hostNavForChoice(operator).map((item) => item.href)).toEqual(["/host/calendar", "/host/settings"]);
    expect(hostDailyNavForChoice(operator).map((item) => item.href)).toEqual(["/host/calendar", "/host/menu"]);
  });

  it("hides sales from COHOST and EDITOR while keeping OWNER sales", () => {
    expect(hostNavForRole("OWNER").map((item) => item.href)).toContain("/host/sales");
    expect(hostNavForRole("COHOST").map((item) => item.href)).not.toContain("/host/sales");
    expect(hostNavForRole("EDITOR").map((item) => item.href)).not.toContain("/host/sales");
    expect(hostNavForRole("EDITOR").map((item) => item.href)).not.toContain("/host/bookings");
    expect(hostNavForRole("COHOST").map((item) => item.href)).toContain("/host/bookings");
  });

  it("keeps an operator in the calendar-only frontend context", () => {
    expect(hostNavForChoice({ kind: "OPERATOR", id: "provider-a", displayName: "Synthetic seller", memberRole: null }).map((item) => item.href)).toEqual(["/host/calendar"]);
    expect(hostDailyNavForChoice({ kind: "OPERATOR", id: "provider-a", displayName: "Synthetic seller", memberRole: null }).map((item) => item.href)).toEqual(["/host/calendar", "/host/menu"]);
  });

  it("gives an operator 設定 for their own email address only where the server says so (#194)", () => {
    const operator = { kind: "OPERATOR", id: "provider-a", displayName: "Synthetic seller", memberRole: null } as const;
    expect(hostNavForChoice({ ...operator, screens: ["/host/calendar", "/host/settings"] }).map((item) => item.href)).toEqual(["/host/calendar", "/host/settings"]);
    // 予約 for the OTA bookings of their products (#194 PR B), in the menu's order.
    expect(hostNavForChoice({ ...operator, screens: ["/host/calendar", "/host/bookings", "/host/settings"] }).map((item) => item.href)).toEqual(["/host/bookings", "/host/calendar", "/host/settings"]);
    // Never a provider screen it was not given, and カレンダー always.
    expect(hostNavForChoice({ ...operator, screens: ["/host/settings"] }).map((item) => item.href)).toEqual(["/host/calendar", "/host/settings"]);
    expect(hostDailyNavForChoice({ ...operator, screens: ["/host/calendar", "/host/bookings", "/host/settings"] }).map((item) => item.href)).toEqual(["/host/bookings", "/host/calendar", "/host/menu"]);
  });

  it("selects exactly one item on each top page", () => {
    expect(selected("/host/home")).toEqual([]); // The brand uses the compatibility redirect.
    expect(selected("/host/home/")).toEqual([]);
    expect(selected("/host/experiences")).toEqual(["体験"]);
    expect(selected("/host/bookings")).toEqual(["予約"]);
    expect(selected("/host/sales")).toEqual(["売上"]);
    expect(selected("/host/settings/")).toEqual(["設定"]);
    expect(selected("/host/members?providerId=sample-provider-kitchen")).toEqual(["設定"]);
    // あなたのアカウント belongs to the person, not to a menu item.
    expect(selected("/host/account?providerId=sample-provider-kitchen#account-device")).toEqual([]);
    expect(selected("/host/membership")).toEqual([]);
  });

  it("ignores ?providerId= and other queries on either side", () => {
    expect(selected("/host/bookings?providerId=sample-provider-studio")).toEqual(["予約"]);
    expect(selected("/host/home?providerId=sample-provider-kitchen#todo")).toEqual([]);
    expect(selected("/host/experiences/coffee?providerId=sample-provider-kitchen")).toEqual(["体験"]);
    expect(isHostNavActive("/host/settings", "/host/settings?providerId=sample-provider-studio")).toBe(true);
  });

  it("keeps the parent selected on sub pages and never matches by bare prefix", () => {
    expect(selected("/host/experiences/community-dinner")).toEqual(["体験"]);
    // この回 (#107) is a screen under 予約.
    expect(selected("/host/bookings/session?providerId=sample-provider-kitchen&date=2026-10-22&start=18%3A00")).toEqual(["予約"]);
    expect(selected("/host/messages")).toEqual(["メッセージ"]);
    expect(selected("/host/messages/?providerId=sample-provider-kitchen&thread=th-3012")).toEqual(["メッセージ"]);
    // Reviews have a desktop item and belong to メニュー on phones.
    expect(selected("/host/reviews?providerId=sample-provider-kitchen&experience=community-dinner#review-rv-5020")).toEqual(["レビュー"]);
    expect(isHostNavActive("/host/reviews?providerId=sample-provider-kitchen", "/host/menu")).toBe(true);
    expect(isHostNavActive("/host/menu?providerId=sample-provider-kitchen", "/host/menu")).toBe(true);
    expect(selected("/host/translate?providerId=sample-provider-kitchen")).toEqual([]);
    expect(selected("/host/messages-archive")).toEqual([]);
    expect(selected("/host/reviewsx")).toEqual([]);
    expect(selected("/host/experiences-archive")).toEqual([]);
    expect(selected("/host/homework")).toEqual([]);
    expect(selected("/host/register")).toEqual([]);
    expect(selected("/host")).toEqual([]);
    expect(selected("/experiences")).toEqual([]);
  });

  it("owns the two-row heading only on booking, experience and message lists", () => {
    expect(hostTopHeadingTitle("/host/bookings?filter=pending&providerId=x")).toBe("予約");
    expect(hostTopHeadingTitle("/host/experiences?providerId=x")).toBe("体験");
    expect(hostTopHeadingTitle("/host/messages?providerId=x")).toBe("メッセージ");
    for (const location of [
      "/host/bookings?ota=example", "/host/bookings?booking=example", "/host/experiences/example",
      "/host/messages?thread=example", "/host/calendar", "/host/menu", "/host/home", "/host/settings",
    ]) expect(hostTopHeadingTitle(location), location).toBeNull();
    expect(hostDailyNavForChoice(null)).toEqual([]);
  });

  it("gives sub pages a back link and top pages none", () => {
    expect(hostBackLink("/host/experiences/community-dinner")).toEqual({ href: "/host/experiences", label: "体験" });
    expect(hostBackLink("/host/experiences/community-dinner/?providerId=sample-provider-kitchen")).toEqual({ href: "/host/experiences", label: "体験" });
    expect(hostBackLink("/host/bookings/session", "date=2026-10-22&start=18%3A00&experience=community-dinner&offer=offer-dinner")).toEqual({ href: "/host/bookings", label: "予約" });
    expect(hostBackLink("/host/translate?providerId=sample-provider-kitchen")).toEqual({ href: "/host/bookings", label: "予約" });
    for (const path of ["/host", "/host/home", "/host/experiences", "/host/experiences?providerId=x", "/host/register", "/host/messages", "/host/menu"]) expect(hostBackLink(path), path).toBeNull();
    for (const path of ["/host/settings", "/host/account", "/host/account?providerId=x", "/host/sales"]) expect(hostBackLink(path), path).toEqual({ href: "/host/menu", label: "メニュー" });
    expect(hostBackLink("/host/members?providerId=sample-provider-kitchen")).toEqual({ href: "/host/settings", label: "設定" });
  });

  it("gives one booking (?booking=) the way back to 予約, from the location or from the page's query", () => {
    const bookings = { href: "/host/bookings", label: "予約" };
    expect(hostBackLink("/host/bookings?booking=bk-2041")).toEqual(bookings);
    expect(hostBackLink("/host/bookings", "providerId=sample-provider-kitchen&filter=pending&booking=bk-2041")).toEqual(bookings);
    expect(hostBackLink("/host/bookings/", new URLSearchParams({ booking: "bk-2041" }))).toEqual(bookings);
    // The query given wins over the one written in the location.
    expect(hostBackLink("/host/bookings?booking=bk-2041", "")).toBeNull();
    for (const [path, search] of [["/host/bookings", ""], ["/host/bookings", "filter=pending"], ["/host/bookings", "booking="], ["/host/home", "booking=bk-2041"]] as const) {
      expect(hostBackLink(path, search), `${path}?${search}`).toBeNull();
    }
  });

  it("keeps the message list at top level and one thread (?thread= or a booking's ?booking=) back to メッセージ", () => {
    const messages = { href: "/host/messages", label: "メッセージ" };
    expect(hostBackLink("/host/messages")).toBeNull();
    expect(hostBackLink("/host/messages", "providerId=sample-provider-kitchen")).toBeNull();
    expect(hostBackLink("/host/messages?thread=th-3012")).toEqual(messages);
    expect(hostBackLink("/host/messages", "booking=bk-2044")).toEqual(messages);
    expect(hostBackLink("/host/messages", "thread=")).toBeNull();
  });

  it("leads レビュー back to メニュー, whatever experience or review it shows", () => {
    const home = { href: "/host/menu", label: "メニュー" };
    expect(hostBackLink("/host/reviews")).toEqual(home);
    expect(hostBackLink("/host/reviews", "providerId=sample-provider-kitchen&experience=community-dinner")).toEqual(home);
    expect(hostBackLink("/host/reviews#review-rv-5020")).toEqual(home);
    expect(providerSwitchPath("/host/reviews")).toBe("/host/reviews");
  });

  it("switches the provider on the same page, or on the section of a page under it", () => {
    expect(providerSwitchPath("/host/messages")).toBe("/host/messages");
    expect(providerSwitchPath("/host/bookings/")).toBe("/host/bookings");
    expect(providerSwitchPath("/host/experiences/community-dinner")).toBe("/host/experiences");
    // Another provider may have no such session: its list.
    expect(providerSwitchPath("/host/bookings/session")).toBe("/host/bookings");
    expect(providerSwitchPath("/host/home")).toBe("/host/home");
    expect(providerSwitchPath("/host/members")).toBe("/host/members");
    expect(providerSwitchPath("/host/account/")).toBe("/host/account");
  });

  it("adds a page's own query and the provider to a link", () => {
    expect(withProvider("/host/home", "sample-provider-studio")).toBe("/host/home?providerId=sample-provider-studio");
    expect(withProvider("/host/home", null)).toBe("/host/home");
    expect(withProvider("/host/bookings?filter=pending", "sample-provider-studio")).toBe("/host/bookings?filter=pending&providerId=sample-provider-studio");
    expect(withQuery("/host/bookings", { filter: null, booking: "bk 1&2" })).toBe("/host/bookings?booking=bk+1%262");
    expect(withQuery("/host/bookings?booking=a", { booking: "b" })).toBe("/host/bookings?booking=b");
    // A hash (one review, #108) stays at the end.
    expect(withProvider("/host/reviews#review-rv-5020", "sample-provider-kitchen")).toBe("/host/reviews?providerId=sample-provider-kitchen#review-rv-5020");
    expect(withQuery("/host/reviews?experience=a#review-x", { providerId: "p" })).toBe("/host/reviews?experience=a&providerId=p#review-x");
    expect(withProvider("/host/reviews#review-x", null)).toBe("/host/reviews#review-x");
  });

  describe("the PC header (#837)", () => {
    const member = (memberRole: "OWNER" | "EDITOR" | "COHOST" | "VIEWER") => ({ kind: "MEMBER", id: "provider-a", displayName: "Synthetic seller", memberRole }) as const;
    const nav = (choice: Parameters<typeof hostHeaderNavForChoice>[0]) => hostHeaderNavForChoice(choice).map((item) => item.label);
    const menu = (choice: Parameters<typeof hostHeaderMenuForChoice>[0], options = {}) => {
      const items = hostHeaderMenuForChoice(choice, { writePath: "/write", ...options });
      return [items.sales && "売上", items.reviews && "レビュー", items.writer && "記事", items.settings && "設定"].filter(Boolean);
    };

    it("lists the daily screens a role may open, in the dock's order, then 分析 for members (#946): OWNER 5, COHOST 5, VIEWER 4, EDITOR 3, operator 1, no host 0", () => {
      expect(nav(member("OWNER"))).toEqual(["予約", "カレンダー", "体験", "メッセージ", "分析"]);
      expect(nav(member("COHOST"))).toEqual(["予約", "カレンダー", "体験", "メッセージ", "分析"]);
      expect(nav(member("VIEWER"))).toEqual(["予約", "カレンダー", "体験", "分析"]);
      expect(nav(member("EDITOR"))).toEqual(["カレンダー", "体験", "分析"]);
      expect(nav({ kind: "OPERATOR", id: "provider-a", displayName: "Synthetic seller", memberRole: null })).toEqual(["カレンダー"]);
      expect(nav({ kind: "OPERATOR", id: "provider-a", displayName: "Synthetic seller", memberRole: null, screens: ["/host/calendar", "/host/bookings", "/host/settings"] })).toEqual(["予約", "カレンダー"]);
      expect(nav(undefined)).toEqual([]);
    });

    it("keeps every role's menu entries as the sidebar had them: 売上・レビュー for OWNER, 記事 only for OWNER, 設定 for all", () => {
      expect(menu(member("OWNER"))).toEqual(["売上", "レビュー", "記事", "設定"]);
      for (const role of ["EDITOR", "COHOST", "VIEWER"] as const) expect(menu(member(role))).toEqual(["設定"]);
      expect(menu(member("OWNER"), { writePath: undefined })).toEqual(["売上", "レビュー", "設定"]);
      expect(menu({ kind: "OPERATOR", id: "provider-a", displayName: "Synthetic seller", memberRole: null })).toEqual([]);
      expect(menu({ kind: "OPERATOR", id: "provider-a", displayName: "Synthetic seller", memberRole: null, screens: ["/host/settings"] })).toEqual(["設定"]);
    });

    it("leaves レビュー out only while it is 準備中", () => {
      expect(menu(member("OWNER"), { reviewsUnavailable: true })).toEqual(["売上", "記事", "設定"]);
      expect(menu(member("OWNER"), { reviewsUnavailable: false })).toContain("レビュー");
    });

    it("reaches the writer entry without a host only for the article-only case", () => {
      expect(hostHeaderMenuForChoice(undefined, { writePath: "/write" }).writer).toBe(false);
      expect(hostHeaderMenuForChoice(undefined, { writePath: "/write", articleOnly: true }).writer).toBe(true);
    });
  });
});
