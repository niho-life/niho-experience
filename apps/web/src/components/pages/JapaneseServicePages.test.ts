import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  config: { groupInquiryEnabled: true, groupInquiryPreviewEnabled: false, hostPilotContactUrl: "", hostConsoleEnabled: false, hostAccountsEnabled: false } as Record<string, unknown>,
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ get config() { return state.config; } }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); }, redirect: () => { throw new Error("REDIRECT"); }, useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/components/Analytics", () => ({ TrackedLink: ({ href, children }: { href: string; children: unknown }) => createElement("a", { href }, children as never), TrackView: () => null }));
vi.mock("@/lib/host/server", () => ({ isHostMock: () => false, readHostSession: async () => null }));

import { InquiryPage } from "./InquiryPage";
import { HostPageContent } from "./HostPageContent";
import { UsagePage } from "./UsagePage";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/\s+/g, " ");
const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1]!.replaceAll("&amp;", "&"));

beforeEach(() => { state.config = { groupInquiryEnabled: true, groupInquiryPreviewEnabled: false, hostPilotContactUrl: "", hostConsoleEnabled: false, hostAccountsEnabled: false }; });

describe("ご利用の案内", () => {
  it("has a column for guests and one for hosts, with the four points each", () => {
    const words = text(renderToStaticMarkup(createElement(UsagePage)));
    expect(words).toContain("参加する方へ");
    expect(words).toContain("体験を提供する方へ");
    for (const title of ["取消について", "実施できないとき", "天気について", "連絡とお支払い", "申込みは断れます", "手取りは、一緒に決めます"]) expect(words).toContain(title);
    expect(words).toContain("無料で取消できる期限は、体験ごとに違います");
  });
});

describe("体験を載せる (/ja/host)", () => {
  const render = async () => renderToStaticMarkup(await HostPageContent({ searchParams: Promise.resolve({}), locale: "ja" }));

  it("opens the inquiry form as 体験を載せたい from 「まず話してみる」, shows the three plans with their rates and what each side does", async () => {
    const html = await render();
    const words = text(html);
    expect(words).toContain("あなたの体験を、街の外の人へ。");
    expect(hrefs(html)).toContain("/ja/inquiry?type=listing&from=listing");
    for (const plan of ["おまかせ 20%", "サポート 15%", "自分で販売 10%"]) expect(words.replace(/\s+/g, " ")).toContain(plan.replace(" ", " "));
    expect(words).toContain("あなた");
    expect(words).toContain("事務局");
    expect(words).toContain("載せるまで");
    expect(words).toContain("申込みを断ることはできますか");
    expect(words).toContain("入金はいつですか");
  });

  it("shows the host login only when the console has a login to offer, and falls back to the pilot contact link without the inquiry feature", async () => {
    expect(text(await render())).not.toContain("ホスト画面にログイン");
    state.config = { ...state.config, hostConsoleEnabled: true };
    const withLogin = await render();
    expect(hrefs(withLogin)).toContain("/host/auth/login");
    expect(text(withLogin)).toContain("ホスト画面にログイン");
    state.config = { ...state.config, groupInquiryEnabled: false, hostPilotContactUrl: "https://contact.example/host" };
    expect(hrefs(await render())).toContain("https://contact.example/host");
    state.config = { ...state.config, groupInquiryEnabled: false, hostPilotContactUrl: "" };
    expect(text(await render())).not.toContain("まず話してみる");
  });
});

describe("Host an experience (/host)", () => {
  const render = async () => renderToStaticMarkup(await HostPageContent({ searchParams: Promise.resolve({}), locale: "en" }));
  const jaRender = async () => renderToStaticMarkup(await HostPageContent({ searchParams: Promise.resolve({}), locale: "ja" }));

  it("offers Talk with us in the hero and the closing section, linking to the English listing inquiry, while the Japanese page is unchanged (#694)", async () => {
    const html = await render();
    expect(hrefs(html).filter((href) => href === "/inquiry?type=listing&from=listing")).toHaveLength(2);
    expect(text(html).match(/Talk with us/g)).toHaveLength(2);
    const ja = await jaRender();
    expect(hrefs(ja).filter((href) => href === "/ja/inquiry?type=listing&from=listing")).toHaveLength(2);
    expect(hrefs(ja)).not.toContain("/inquiry?type=listing&from=listing");
  });

  it("uses the pilot contact link only while the inquiry form is closed", async () => {
    state.config = { ...state.config, groupInquiryEnabled: false, hostPilotContactUrl: "https://contact.example/host" };
    expect(hrefs(await render())).toContain("https://contact.example/host");
    state.config = { ...state.config, groupInquiryEnabled: false, hostPilotContactUrl: "" };
    expect(text(await render())).not.toContain("Talk with us");
  });
});

it("shows only the two new sales plans in both languages when the stg flag is on", async () => {
  state.config = { ...state.config, nihoSupportSalesEnabled: true };
  const render = async (locale: "ja" | "en") => renderToStaticMarkup(await HostPageContent({ searchParams: Promise.resolve({}), locale }));
  const ja = await render("ja");
  const en = await render("en");
  for (const html of [ja, en]) expect(html.match(/<article/g)).toHaveLength(2);
  expect(text(ja)).toContain("独立販売 10%");
  expect(text(ja)).toContain("NIHOサポート 15%");
  expect(text(ja)).toContain("翌月15日");
  expect(text(en)).toContain("Independent 10%");
  expect(text(en)).toContain("NIHO Support 15%");
  expect(text(en)).toContain("15th of the following month");
});

describe("相談のページ (/ja/inquiry)", () => {
  const page = (search: Record<string, string>, locale: "ja" | "en" = "ja") => renderToStaticMarkup(createElement(InquiryPage, { locale, search }));

  it("explains what can be asked, how it goes and what it costs before the form, when opened without any entry context", () => {
    const words = text(page({}));
    expect(words).toContain("載っていないことも、相談できます。");
    expect(words).toContain("たとえば、こんな相談");
    expect(words).toContain("進め方");
    expect(words).toContain("料金の考え方");
    expect(words).toContain("企画と調整");
    expect(words).toContain("相談を送る");
    expect(page({})).toContain('id="ask"');
  });

  it("goes straight to the form when it was opened from a school, company, person or experience, and in English", () => {
    for (const search of [{ type: "school", from: "school" }, { from: "experience", experience: "synthetic-tea" }] as Record<string, string>[]) {
      expect(text(page(search)), JSON.stringify(search)).not.toContain("たとえば、こんな相談");
    }
    expect(text(page({}, "en"))).not.toContain("たとえば、こんな相談");
  });

  it("opens an old link for a person with no context, and says nothing of a person (#589)", () => {
    for (const search of [{ from: "provider", host: "合成 花子" }, { host: "合成 花子" }] as Record<string, string>[]) {
      const words = text(page(search));
      expect(words, JSON.stringify(search)).toContain("たとえば、こんな相談");
      expect(words, JSON.stringify(search)).not.toContain("合成 花子");
    }
  });
});

describe("self-service host registration (#712)", () => {
  it.each([
    { locale: "ja", button: "NIHOアカウントで始める", hint: "登録と体験ページの公開は無料", independent: "独立販売 10%", support: "NIHOサポート 15%", inquiry: "まず話してみる" },
    { locale: "en", button: "Start with your NIHO account", hint: "The host dashboard is available in Japanese only.", independent: "Independent 10%", support: "NIHO Support 15%", inquiry: "Talk with us" },
  ] as const)("uses the same registration entry and sales plans in $locale", async ({ locale, button, hint, independent, support, inquiry }) => {
    state.config = { ...state.config, hostConsoleEnabled: true, hostNihoLoginEnabled: true, hostSelfRegistrationEnabled: true, nihoSupportSalesEnabled: true };
    const html = renderToStaticMarkup(await HostPageContent({ searchParams: Promise.resolve({}), locale }));
    expect(hrefs(html).filter((href) => href === "/host/start")).toHaveLength(2);
    expect(hrefs(html)).toContain("/host/auth/sign-in");
    for (const word of [button, hint, independent, support]) expect(text(html)).toContain(word);
    expect(text(html)).not.toContain(inquiry);
    expect(hrefs(html).some((href) => href.includes("inquiry"))).toBe(false);
  });
});
