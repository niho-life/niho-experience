import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/host/actions", () => ({ requestNotificationAddress: vi.fn() }));

import { HostSelfRegistrationForm } from "./HostSelfRegistrationForm";

const render = (props: Partial<Parameters<typeof HostSelfRegistrationForm>[0]> = {}) => renderToStaticMarkup(createElement(HostSelfRegistrationForm, {
  accountName: "森 ゆき", nihoDisplayName: "森 ゆき", nihoNotificationEmail: "yuki@example.test", termsVersion: "host-registration-test", mode: "niho", quitHref: "/host", subject: "n.0123456789abcdef0123456789abcdef", ...props,
}));

describe("登録フォーム（#890）", () => {
  it("どのアカウントで入っているかを名前で言い、何も作られないこと・あとで変えられること・30分で切れること・入力が残ることを先に言う", () => {
    const html = render();
    expect(html).toContain("森 ゆき</b> でログインしています");
    expect(html).toContain("登録するまで、何も作られません。名前や種別は、あとで変えられます。");
    expect(html).toContain("登録の手続きは 30 分で切れます。書いた内容は、このタブに残ります。");
    expect(html).toContain("別のアカウントで続ける");
    // 名前が無いときは「NIHO アカウント」。メールアドレスを、アカウントの名前の代わりに出さない。
    expect(render({ accountName: "NIHO アカウント" })).toContain("NIHO アカウント</b> でログインしています");
  });

  it("ホストを足すときは、どのアカウントに足すかを言い、30分の話はしない（セッションで続くため）", () => {
    const html = render({ mode: "account" });
    expect(html).toContain("森 ゆき</b> のアカウントに、ホストをもう 1 つ足します。");
    expect(html).not.toContain("30 分で切れます");
  });

  it("登録するボタンは押せる（足りないものは、押したときに、欄の下に名指しで言う）。主ボタンは1つ", () => {
    const html = render({ nihoDisplayName: null, nihoNotificationEmail: null, accountName: "NIHO アカウント" });
    const button = html.match(/<button type="submit"[^>]*>登録する<\/button>/)?.[0] ?? "";
    expect(button).not.toMatch(/\sdisabled(=|\s|>)/);
    expect(html.match(/bg-leaf text-ink/g)).toHaveLength(1);
    expect(html).not.toContain("掲載名・連絡用メールアドレス・規約への同意が必要です。");
  });

  it("やめて戻る（行き先つき）と問い合わせを出す", () => {
    const html = render({ quitHref: "/host/home" });
    expect(html).toMatch(/<a href="\/host\/home"[^>]*>やめて戻る<\/a>/);
    expect(html).toContain("NIHOに問い合わせ");
    expect(html).toContain('href="mailto:info@niho.life');
  });

  it("版の文字列を見せない", () => {
    expect(render()).not.toContain("host-registration-test");
  });

  it("画面を開いたときは何も書かない（残してあった入力を、初期値で上書きしない）。書くのは書き換えたときだけで、その持ち主の印はサーバーが渡したもの（#890）", () => {
    // 描き出しの時点で、このタブの保存には触れない（開いた直後の描き直しで、残してあった入力に切り替わる前に、初期値を書かない）。
    const writes: string[] = [];
    vi.stubGlobal("window", { sessionStorage: { getItem: () => null, setItem: (_key: string, value: string) => writes.push(value), removeItem: () => writes.push("removed") } });
    try { render(); } finally { vi.unstubAllGlobals(); }
    expect(writes).toEqual([]);
  });
});
