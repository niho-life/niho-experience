import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ articles: true, translate: true, team: "native" as "native" | "off", sales: null as null | { plans: { independent: boolean; nihoSupport: boolean; agent: boolean }; legacySupportContract: boolean } }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(), usePathname: () => "/host/seller", useRouter: () => ({ replace: () => {} }) }));
vi.mock("@/lib/config", () => ({ config: { get hostArticleLinksEnabled() { return state.articles; }, nihoWriterEnabled: false } }));
vi.mock("@/lib/host/translate-rooms-server", () => ({ translateRoomsEnabled: () => state.translate }));
vi.mock("@/lib/host/server", () => ({ readHostSession: async () => ({ kind: "experience" }) }));
vi.mock("@/lib/host/team-mode-server", () => ({ hostTeamMode: () => state.team }));
vi.mock("@/host/sales-context-server", () => ({ loadHostSalesContext: async () => state.sales }));

import { HostSettingsFrame } from "./HostSettingsFrame";

async function frame(props: Partial<Parameters<typeof HostSettingsFrame>[0]> = {}) {
  return renderToStaticMarkup(await HostSettingsFrame({
    providerId: "provider-one", providerName: "合成の台所", role: "OWNER", current: "seller", children: createElement("p", null, "右の中身"), ...props,
  }));
}

beforeEach(() => { state.articles = true; state.translate = true; state.team = "native"; state.sales = null; });

describe("設定 in two panes (#844)", () => {
  it("lists the groups for the role on the left and marks only the screen it is", async () => {
    const html = await frame();
    expect(html).toContain("旅行者に見せる");
    expect(html).toContain("お金");
    expect(html).toContain("運営");
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-current="page"[^>]*>(?:<svg.*?<\/svg>)?<span[^>]*>販売者表示/);
    expect(html).toContain("合成の台所 のメンバー全員に共通");
    expect(html).toContain("右の中身");
  });

  it("does not list メンバー where this environment cannot manage members (#868)", async () => {
    expect(await frame()).toContain("メンバー");
    state.team = "off";
    const html = await frame();
    expect(html).not.toContain("メンバー</span>");
    expect(html).toContain("通知設定");
  });

  it("marks nothing on the overview and names 設定 as the page's only h1 there", async () => {
    const overview = await frame({ current: null, heading: "h1", back: false });
    expect(overview).not.toContain("aria-current");
    expect(overview).toContain('<h1 class="text-title">設定</h1>');
    const other = await frame();
    expect(other).not.toContain("<h1");
    expect(other).toContain('<p class="text-title">設定</p>');
  });

  it("shows a role only what its overview shows: no payout or seller entry to an editor, no 記事連携 or 同時通訳 when off", async () => {
    const editor = await frame({ role: "EDITOR", current: "profile" });
    expect(editor).toContain("プロフィール");
    for (const hidden of ["/host/seller", "section=payout", "/host/members", "section=articles", "section=translation"]) expect(editor).not.toContain(hidden);
    state.articles = false;
    state.translate = false;
    const owner = await frame({ role: "OWNER" });
    expect(owner).toContain("section=payout");
    expect(owner).not.toContain("section=articles");
    expect(owner).not.toContain("section=translation");
  });

  it("keeps the account as the one way to the person's own settings, with the provider", async () => {
    expect(await frame()).toContain('href="/host/account?providerId=provider-one"');
  });

  it("leads out below lg by one way back: the header on phones plus the link on tablets, the link alone, or none", async () => {
    const header = await frame({ back: "header" });
    expect(header).toContain('aria-label="設定へ戻る"');
    expect(header).toContain("設定へ戻る");
    const link = await frame({ back: "link" });
    expect(link).not.toContain('aria-label="設定へ戻る"');
    expect(link).toContain("設定へ戻る");
    expect(await frame({ back: false })).not.toContain("設定へ戻る");
  });

  it("draws the left list only from lg and gives each pane its own scroll", async () => {
    const html = await frame();
    expect(html).toMatch(/data-host-settings-list="true" class="hidden[^"]*overflow-y-auto[^"]*lg:block"/);
    expect(html).toMatch(/data-host-settings-pane="true" class="[^"]*lg:overflow-y-auto/);
  });
});

describe("NIHOサポート is listed for the earlier contract only (#891 10)", () => {
  const plans = { independent: false, nihoSupport: false, agent: false };

  it("is not listed for a host on the two current plans, whatever it has chosen", async () => {
    state.sales = { plans: { ...plans, independent: true }, legacySupportContract: false };
    expect(await frame()).not.toContain("NIHOサポート</span>");
    state.sales = { plans: { ...plans, nihoSupport: true }, legacySupportContract: false };
    expect(await frame()).not.toContain("NIHOサポート</span>");
    state.sales = { plans, legacySupportContract: false };
    const html = await frame();
    expect(html).not.toContain("NIHOサポート</span>");
    // The rest of 設定 is as it was.
    expect(html).toContain("受取口座");
    expect(html).toContain("販売者表示");
  });

  it("stays listed for a host on the earlier contract, so it can still agree and withdraw", async () => {
    state.sales = { plans, legacySupportContract: true };
    expect(await frame()).toContain("NIHOサポート</span>");
    state.sales = { plans: { ...plans, independent: true }, legacySupportContract: true };
    expect(await frame()).toContain("NIHOサポート</span>");
  });

  it("stays listed when the facts cannot be read: a host that may still need the agreement is never shut out", async () => {
    state.sales = null;
    expect(await frame()).toContain("NIHOサポート</span>");
  });

  it("is never read for a role without the entry", async () => {
    state.sales = { plans, legacySupportContract: false };
    expect(await frame({ role: "EDITOR" })).not.toContain("NIHOサポート</span>");
  });
});

