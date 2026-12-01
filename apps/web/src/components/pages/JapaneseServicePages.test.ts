import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  config: { groupInquiryEnabled: true, groupInquiryPreviewEnabled: false, hostPilotContactUrl: "", hostConsoleEnabled: false, hostAccountsEnabled: false } as Record<string, unknown>,
  session: null as unknown,
  catalog: [] as unknown[],
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ get config() { return state.config; } }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); }, redirect: () => { throw new Error("REDIRECT"); }, useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/components/Analytics", () => ({ TrackedLink: ({ href, children }: { href: string; children: unknown }) => createElement("a", { href }, children as never), TrackView: () => null }));
vi.mock("@/lib/host/server", () => ({ isHostMock: () => false, readHostSession: async () => state.session }));
vi.mock("@/lib/experience/site-publications", () => ({ listSitePublicExperiences: async () => ({ experiences: state.catalog, claimedSlugs: [] }) }));

import { InquiryPage } from "./InquiryPage";
import { HostPageContent } from "./HostPageContent";
import { UsagePage } from "./UsagePage";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/\s+/g, " ");
const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1]!.replaceAll("&amp;", "&"));

beforeEach(() => { state.config = { groupInquiryEnabled: true, groupInquiryPreviewEnabled: false, hostPilotContactUrl: "", hostConsoleEnabled: false, hostAccountsEnabled: false }; state.session = null; state.catalog = []; });

describe("ご利用の案内", () => {
  it("has a column for guests and one for hosts, with the four points each", () => {
    const words = text(renderToStaticMarkup(createElement(UsagePage)));
    expect(words).toContain("参加する方へ");
    expect(words).toContain("体験を提供する方へ");
    for (const title of ["取消について", "実施できないとき", "天気について", "連絡とお支払い", "売り方は、体験ごとに選べます", "窓口は、売り方で決まります"]) expect(words).toContain(title);
    // 2つの売り方と合わない約束は書かない（#889）
    for (const gone of ["申込みは断れます", "手取りは、一緒に決めます", "細かいやりとりは任せられます", "20%"]) expect(words).not.toContain(gone);
    expect(words).toContain("無料で取消できる期限は、体験ごとに違います");
  });
});

const hostPage = async (locale: "ja" | "en", query: Record<string, string> = {}) => renderToStaticMarkup(await HostPageContent({ searchParams: Promise.resolve(query), locale }));
const published = (slug: string, title: string, photo = true) => ({
  publication: { slug, publicTitle: `${title} (en)`, japanese: { title }, photos: photo ? [{ src: `/p/${slug}.jpg`, alt: `${slug} photo`, altJa: `${slug} の写真`, publicCredit: null }] : [] },
});

describe("ホスト募集のページ：疑問に答える順（#889）", () => {
  it.each([
    { locale: "ja", title: "好きなことを、 会いに来る人へ。", sections: ["はじめるまで", "売り方は、体験ごとに選べます", "NIHO が手伝うこと", "よくある質問"], consult: "/ja/inquiry?type=listing&from=listing" },
    { locale: "en", title: "Share what you love with travelers.", sections: ["How to get started", "Choose how to sell, experience by experience", "What NIHO helps with", "Common questions"], consult: "/inquiry?type=listing&from=listing" },
  ] as const)("$locale：写真と見出し → ボタン2つ → 体験 → はじめるまで → 売り方 → 手伝い → 質問 → もう一度ボタン", async ({ locale, title, sections, consult }) => {
    state.config = { ...state.config, hostSelfRegistrationEnabled: true };
    state.catalog = [published("tea", "お茶の時間"), published("walk", "朝の散歩")];
    const html = await hostPage(locale);
    expect(html).toContain("niho-cd-kitchen-together.jpg");
    expect(text(html)).toContain(title);
    // 主ボタンは登録、副ボタンは先に相談する。最後にもう一度（合計2回ずつ）
    expect(hrefs(html).filter((href) => href === "/host/start")).toHaveLength(2);
    expect(hrefs(html).filter((href) => href === consult)).toHaveLength(2);
    const positions = [title, ...(locale === "ja" ? ["こんな体験が載っています"] : ["Experiences on NIHO Travel"]), ...sections, locale === "ja" ? "まずは、話してみませんか" : "Let's talk first"].map((word) => text(html).indexOf(word));
    expect(positions.every((position) => position >= 0), JSON.stringify(positions)).toBe(true);
    expect([...positions]).toEqual([...positions].sort((x, y) => x - y));
  });

  it("手数料を最初に出さない：はじめるまでが、売り方の比較より先", async () => {
    const html = await hostPage("ja");
    expect(html.indexOf("はじめるまで")).toBeLessThan(html.indexOf("売り方は、体験ごとに選べます"));
    expect(html.indexOf("NIHOサポート 15%")).toBeGreaterThan(html.indexOf("はじめるまで"));
  });

  it("売り方の比較は、今の2つだけ（NIHOサポート15%・独立販売10%）。1万円の例は 8,500円・9,000円。旧20%や3つ目の売り方は無い", async () => {
    const ja = text(await hostPage("ja"));
    const en = text(await hostPage("en"));
    for (const words of [ja, en]) { expect(words).not.toMatch(/20%|おまかせ|Full service|Assisted/); expect(words).toMatch(/15%/); expect(words).toMatch(/10%/); }
    expect(ja).toContain("NIHOサポート 15%");
    expect(ja).toContain("独立販売 10%");
    expect(ja).toContain("8,500円を受け取る");
    expect(ja).toContain("9,000円を受け取る");
    expect(ja).toContain("翌月15日");
    expect(en).toContain("NIHO Support 15%");
    expect(en).toContain("Independent 10%");
    expect(en).toContain("You receive ¥8,500");
    expect(en).toContain("The 15th of the month after the experience");
    // 約束しすぎない：返事の時間・収入・何日で公開
    for (const words of [ja, en]) expect(words).not.toMatch(/営業日|[0-9]+日以内|within \d|business day|guarantee|必ず|収入/);
  });

  it("お金の説明：返金・異議申立てのときの負担も、並べて言う（docs/experience-sales-terms.md の範囲だけ）", async () => {
    const ja = text(await hostPage("ja"));
    const en = text(await hostPage("en"));
    expect(ja).toContain("返金・異議申立てのとき");
    expect(ja).toContain("それに伴う損失は、あなたが負担します");
    expect(ja).toContain("売上から引いた額で、報酬を計算します");
    expect(en).toContain("If there is a refund or a dispute");
    expect(en).toContain("Any loss from it is yours");
    expect(en).toContain("It is taken off the sales amount before your earnings are worked out");
  });

  it("独立販売で公開される物は、名前・所在地・電話・メールアドレス（法人は運営責任者名も）。表も質問も英語も同じ", async () => {
    for (const [locale, words] of [["ja", ["名前・所在地・電話・メールアドレスの公開", "名前・所在地・電話番号・メールアドレスが公開されます", "運営責任者"]], ["en", ["name, address, phone and email shown publicly", "name, address, phone number and email address to be shown", "responsible person"]]] as const) {
      const body = text(await hostPage(locale));
      for (const word of words) expect(body, `${locale}: ${word}`).toContain(word);
    }
  });

  it("スタッフの分担は、独立販売の話（NIHOサポートでは事務局が返信する）", async () => {
    expect(text(await hostPage("ja"))).toContain("独立販売では、スタッフを招いて、予約の確認と返信を分担できます");
    expect(text(await hostPage("en"))).toContain("With Independent, you can invite staff to share checking bookings and replying to guests");
  });

  it("手伝うことは、翻訳の下書き・Google カレンダー・スタッフ。『その日に動ける人が担当』は無い", async () => {
    const ja = text(await hostPage("ja"));
    expect(ja).toContain("スタッフを招いて、予約の確認と返信を分担できます");
    expect(ja).toContain("英語に翻訳した下書き");
    expect(ja).toContain("予定のある時間は、自動で受付を止めます");
    expect(ja).not.toContain("その日に動ける人が担当");
    expect(text(await hostPage("en"))).not.toContain("The person who is available can host each booking");
  });

  it("体験のカードは、公開中の体験の写真と題名だけ。無いときは、節ごと出さない（仮の写真を出さない）", async () => {
    state.catalog = [published("tea", "お茶の時間"), published("nophoto", "写真のない体験", false)];
    const html = await hostPage("ja");
    expect(html).toContain('href="/ja/experiences/tea"');
    expect(text(html)).toContain("お茶の時間");
    expect(html).not.toContain("nophoto");
    state.catalog = [];
    expect(text(await hostPage("ja"))).not.toContain("こんな体験が載っています");
  });

  it("相談の行き先：問い合わせが開いていれば /inquiry、閉じていればパイロットの連絡先、無ければ info@niho.life", async () => {
    expect(hrefs(await hostPage("ja"))).toContain("/ja/inquiry?type=listing&from=listing");
    state.config = { ...state.config, groupInquiryEnabled: false, hostPilotContactUrl: "https://contact.example/host" };
    expect(hrefs(await hostPage("ja"))).toContain("https://contact.example/host");
    state.config = { ...state.config, groupInquiryEnabled: false, hostPilotContactUrl: "" };
    expect(hrefs(await hostPage("en")).some((href) => href.startsWith("mailto:info@niho.life"))).toBe(true);
  });

  it("登録が閉じているときは、相談が主ボタンの1つだけ。登録が開いているときは、相談は副ボタン", async () => {
    const closed = await hostPage("ja");
    expect(text(closed)).toContain("体験の掲載を相談する");
    expect(text(closed)).not.toContain("ホスト登録を始める");
    state.config = { ...state.config, hostSelfRegistrationEnabled: true };
    const open = await hostPage("ja");
    expect(text(open)).toContain("ホスト登録を始める");
    expect(text(open)).toContain("先に相談する");
    expect(text(open)).not.toContain("体験の掲載を相談する");
  });

  it("登録済みの方には、ログインを添える。ログイン済みなら、自動で飛ばさず、上に「ホスト画面へ」", async () => {
    expect(text(await hostPage("ja"))).not.toContain("登録済みの方は");
    state.config = { ...state.config, hostConsoleEnabled: true, hostSelfRegistrationEnabled: true };
    const withLogin = await hostPage("ja");
    expect(hrefs(withLogin)).toContain("/host/auth/login");
    expect(text(withLogin)).toContain("登録済みの方は ホスト画面にログイン");
    state.session = { kind: "niho" };
    const signedIn = await hostPage("ja");
    expect(text(signedIn)).toContain("ホスト画面へ");
    expect(hrefs(signedIn)).toContain("/host/home");
    expect(text(signedIn)).toContain("好きなことを、 会いに来る人へ。");
  });

  it("ただし、戻ってきた人（providerId・Stripe からの connect=return|refresh）は、これまでどおり画面へ送る", async () => {
    state.config = { ...state.config, hostConsoleEnabled: true };
    state.session = { kind: "niho" };
    await expect(hostPage("ja", { providerId: "sample-provider-kitchen" })).rejects.toThrow("REDIRECT");
    await expect(hostPage("en", { connect: "return" })).rejects.toThrow("REDIRECT");
    await expect(hostPage("ja", { connect: "refresh", providerId: "sample-provider-kitchen" })).rejects.toThrow("REDIRECT");
    // ログインしていない人は、providerId を引き継いだログインへ
    state.session = null;
    expect(hrefs(await hostPage("ja", { providerId: "sample-provider-kitchen" }))).toContain("/host/auth/login?providerId=sample-provider-kitchen");
  });

  it("NIHO アカウントのログインが開いているときの行き先は、登録は /host/start、ログインは /host/auth/sign-in（日英とも）", async () => {
    state.config = { ...state.config, hostConsoleEnabled: true, hostNihoLoginEnabled: true, hostSelfRegistrationEnabled: true };
    for (const locale of ["ja", "en"] as const) {
      const html = await hostPage(locale);
      expect(hrefs(html).filter((href) => href === "/host/start")).toHaveLength(2);
      expect(hrefs(html)).toContain("/host/auth/sign-in");
      expect(hrefs(html).some((href) => href.includes("inquiry"))).toBe(true);
    }
  });

  it("英訳が使えない設定では、「英語に翻訳できます」と書かない。英語の文は自分で書くか事務局に相談、の範囲（#912）", async () => {
    state.config = { ...state.config, apiMode: "http", translationEnabled: false };
    const ja = text(await hostPage("ja"));
    const en = text(await hostPage("en"));
    expect(ja).not.toMatch(/翻訳|英語の下書き/);
    expect(en).not.toMatch(/translate|translation|English draft/i);
    expect(ja).toContain("英語の文は、ご自身で書くか、事務局に相談できます");
    expect(en).toContain("You can write the English yourself, or ask us for help");
    expect(ja).toContain("英語が話せなくてもできますか");
  });

  it("設定を変えて英訳を使えるようにすれば、今のページと文のまま戻る（#912）", async () => {
    state.config = { ...state.config, apiMode: "http", translationEnabled: true };
    const ja = text(await hostPage("ja"));
    const en = text(await hostPage("en"));
    expect(ja).toContain("日本語で書けば、英語に翻訳できます");
    expect(ja).toContain("英語の下書き");
    expect(en).toContain("Write in Japanese and we can translate it into English");
    expect(en).toContain("An English draft");
    // mock の接続（開発・ブラウザのテスト）も、今のまま
    state.config = { ...state.config, apiMode: "mock", translationEnabled: false };
    expect(text(await hostPage("ja"))).toContain("日本語で書けば、英語に翻訳できます");
  });

  it("英語のページだけ、ホスト画面は日本語であることを1度言う", async () => {
    state.config = { ...state.config, hostSelfRegistrationEnabled: true };
    expect(text(await hostPage("en"))).toContain("The host dashboard is available in Japanese only.");
    expect(text(await hostPage("ja"))).not.toContain("dashboard");
  });

  it("よくある質問は、疑問に答える。確定申告・保険・許可は『個別にご相談ください』だけ", async () => {
    const ja = text(await hostPage("ja"));
    for (const question of ["英語が話せなくてもできますか", "住所や電話番号は公開されますか", "名前や種別はあとで変えられますか", "無料の体験も載せられますか", "やめたくなったら", "確定申告・保険・許可のことは", "困ったときは、誰に聞けますか"]) expect(ja).toContain(question);
    expect(ja).toContain("個別にご相談ください");
    expect(ja).toContain("独立販売のときだけ、販売者として、名前・所在地・電話番号・メールアドレスが公開されます");
  });

  it("規約へのリンク：ホスト規約は、登録が開いているときだけ（閉じていると 404）。販売条件は、売り方が開いているときだけ", async () => {
    expect(hrefs(await hostPage("ja"))).not.toContain("/host/terms");
    state.config = { ...state.config, hostSelfRegistrationEnabled: true };
    expect(hrefs(await hostPage("ja"))).toContain("/host/terms");
    expect(hrefs(await hostPage("ja"))).not.toContain("/host/terms/sales/niho-support");
    state.config = { ...state.config, nihoSupportSalesEnabled: true };
    const links = hrefs(await hostPage("en"));
    expect(links).toContain("/host/terms/sales/niho-support");
    expect(links).toContain("/host/terms/sales/independent");
  });

  it("NIHO アカウントの説明は、確かめた方法（メールアドレス）だけを書く", async () => {
    expect(text(await hostPage("ja"))).toContain("無料のログイン用アカウント");
    expect(text(await hostPage("ja"))).not.toMatch(/LINE|Apple/);
  });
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
