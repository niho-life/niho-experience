import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/host/actions", () => ({ requestNotificationAddress: vi.fn() }));

import { HostRegistrationBar, HostSelfRegistrationForm } from "./HostSelfRegistrationForm";

const render = (props: Partial<Parameters<typeof HostSelfRegistrationForm>[0]> = {}) => renderToStaticMarkup(createElement(HostSelfRegistrationForm, {
  accountName: "森 ゆき", accountNamed: true, nihoDisplayName: "森 ゆき", nihoNotificationEmail: "yuki@example.test", termsVersion: "host-registration-test", mode: "niho", quitHref: "/host", subject: "n.0123456789abcdef0123456789abcdef", ...props,
}));

describe("登録フォーム（#890、基準モック 11）", () => {
  it("どのアカウントか（名前・「変える」）、問い（どんな名前で載せますか）、あとで変えられること、30分で切れること・入力が残ることを先に言う", () => {
    const html = render();
    expect(html).toContain("森 ゆき</b> さんの NIHO アカウント");
    expect(html).toMatch(/<a href="\/host\/auth\/login\?intent=register&amp;switch=1"[^>]*>変える<\/a>/);
    expect(html).toMatch(/<h1[^>]*>どんな名前で載せますか<\/h1>/);
    expect(html).toContain("名前や種別は、あとで変えられます。");
    expect(html).toContain("登録の手続きは 30 分で切れます。書いた内容は、このタブに残ります。");
    // 名前が無いときは「NIHO アカウント」。メールアドレスを、アカウントの名前の代わりに出さない。
    const unnamed = render({ accountName: "NIHO アカウント", accountNamed: false });
    expect(unnamed).toContain("NIHO アカウントでログイン中");
    expect(unnamed).not.toContain("さんの NIHO アカウント");
  });

  it("聞くのは3つ：種別（個人・お店・団体）、載せる名前、連絡用のメール。英語の名前は聞かない", () => {
    const html = render();
    expect(html).toContain("個人");
    expect(html).toContain("お店・団体");
    expect(html).toContain("載せる名前");
    expect(html).toContain("連絡用のメール");
    expect(html).not.toContain("英語の掲載名");
    expect(html).toContain("確認のメールが届きます（24 時間以内に開いてください）。");
  });

  it("ホストを足すときは、どのアカウントに足すかを言い、30分の話はしない。確認済みの宛先は、あれば初期値で、すべてのホストで共通だと言う（#890 8）", () => {
    const html = render({ mode: "account", confirmedEmail: "kept@example.test", nihoNotificationEmail: null });
    expect(html).toContain("森 ゆき</b> さんのアカウントに、ホストをもう 1 つ足します。");
    expect(html).not.toContain("30 分で切れます");
    expect(html).toContain('value="kept@example.test"');
    expect(html).toContain("通知の宛先は、あなたのすべてのホストで共通です。");
    // 確認済みの宛先が無ければ、共通の話はしない。
    const none = render({ mode: "account", confirmedEmail: null, nihoNotificationEmail: null });
    expect(none).not.toContain("すべてのホストで共通");
  });

  it("登録するボタンは押せる（足りないものは、押したときに、欄の下に名指しで言う）。主ボタンは1つで、54px", () => {
    const html = render({ nihoDisplayName: null, nihoNotificationEmail: null, accountName: "NIHO アカウント", accountNamed: false });
    const button = html.match(/<button type="submit"[^>]*>登録する<\/button>/)?.[0] ?? "";
    expect(button).not.toMatch(/\sdisabled(=|\s|>)/);
    expect(button).toContain("min-h-[54px]");
    expect(html.match(/bg-leaf text-ink/g)).toHaveLength(1);
  });

  it("「登録するまで、何も作られません」の隣に「やめる」（行き先つき）、問い合わせを出す", () => {
    const html = render({ quitHref: "/host/home" });
    expect(html).toContain("登録するまで、何も作られません");
    expect(html).toMatch(/<a href="\/host\/home"[^>]*>やめる<\/a>/);
    expect(html).toContain("NIHOに問い合わせ");
    expect(html).toContain('href="mailto:info@niho.life');
  });

  it("規約の同意の文は今のまま、版の文字列は見せない", () => {
    const html = render();
    expect(html).toContain("ホスト規約");
    expect(html).toContain("プライバシーポリシー");
    // The consent text is unchanged; only the link goes to the Japanese notice (#892).
    expect(html).toMatch(/<a href="\/ja\/privacy"[^>]*>プライバシーポリシー<\/a>/);
    expect(html).not.toContain('href="/privacy"');
    expect(html).toContain("に同意します");
    expect(html).not.toContain("host-registration-test");
  });

  it("画面の上の帯は、戻る（やめて戻る）と題だけ", () => {
    const html = renderToStaticMarkup(createElement(HostRegistrationBar, { quitHref: "/host/home" }));
    expect(html).toMatch(/<a href="\/host\/home"[^>]*aria-label="やめて戻る"/);
    expect(html).toContain("ホストとして登録");
  });

  it("画面を開いたときは何も書かない（残してあった入力を、初期値で上書きしない）。書くのは書き換えたときだけで、その持ち主の印はサーバーが渡したもの（#890）", () => {
    // 描き出しの時点で、このタブの保存には触れない（開いた直後の描き直しで、残してあった入力に切り替わる前に、初期値を書かない）。
    const writes: string[] = [];
    vi.stubGlobal("window", { sessionStorage: { getItem: () => null, setItem: (_key: string, value: string) => writes.push(value), removeItem: () => writes.push("removed") } });
    try { render(); } finally { vi.unstubAllGlobals(); }
    expect(writes).toEqual([]);
  });
});
