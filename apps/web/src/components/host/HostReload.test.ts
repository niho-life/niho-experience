/* eslint-disable react/no-children-prop -- createElement(Component, props) is typed with required children */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HostReload, HostReloadAction, type HostReloadActionProps } from "./HostReload";

const render = (props: HostReloadActionProps & { text?: string; tone?: "stop" | "warn" } = {}) => {
  const { text, ...rest } = props;
  return renderToStaticMarkup(createElement(HostReload, { ...rest, children: text }));
};

describe("HostReload", () => {
  it("href があれば、同じページへの「読み直す」リンクになる", () => {
    const html = render({ text: "売上を読み込めませんでした。", href: "/host/sales?month=2026-10" });
    expect(html).toContain("売上を読み込めませんでした。");
    expect(html).toMatch(/<a [^>]*href="\/host\/sales\?month=2026-10"[^>]*>読み直す<\/a>/);
    expect(html).not.toContain("<button");
  });

  it("onReload があれば、ボタンになる。読み直している間は押せず、文字が変わる", () => {
    const idle = render({ text: "読み込めませんでした。", onReload: () => undefined });
    expect(idle).toMatch(/<button type="button"[^>]*>読み直す<\/button>/);
    expect(idle).not.toContain("disabled");
    const busy = render({ text: "読み込めませんでした。", onReload: () => undefined, busy: true });
    expect(busy).toContain("読み直しています…");
    expect(busy).toMatch(/<button [^>]*disabled=""/);
  });

  it("ログインが切れたときは、読み直しの代わりに「ログインし直す」を出す", () => {
    const html = render({ text: "ログインの有効期限が切れました。", signedOut: true, onReload: () => undefined, href: "/host/sales" });
    expect(html).toMatch(/<a [^>]*href="\/host\/auth\/login"[^>]*>ログインし直す<\/a>/);
    expect(html).not.toContain("読み直す");
    expect(html).not.toContain("<button");
  });

  it("ログインし直す先は変えられる。文を省くと既定の文が出る", () => {
    const html = render({ signedOut: true, loginHref: "/host/auth/login?providerId=hst_1" });
    expect(html).toContain("ログインの有効期限が切れました。");
    expect(html).toContain('href="/host/auth/login?providerId=hst_1"');
  });

  it("ログインし直す先を決めないときは、ログインの入口へ（戻り先はブラウザーで画面を見て付く。HostSignInAgainLink）", () => {
    expect(render({ signedOut: true })).toContain('href="/host/auth/login"');
  });

  it("操作が何も無いときは、文だけを出す", () => {
    const html = render({ text: "この画面は準備中です。" });
    expect(html).toContain("この画面は準備中です。");
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("<button");
  });

  it("既定は stop（すぐ読み上げる）。ほかの部分が使えるときは warn にできる", () => {
    expect(render({ text: "x", href: "/host/sales" })).toContain('role="alert"');
    const warn = render({ text: "x", href: "/host/sales", tone: "warn" });
    expect(warn).toContain('role="status"');
    expect(warn).toContain("bg-warn-pale");
  });
});

describe("HostReloadAction", () => {
  it("空の画面に置く主な操作にできる", () => {
    const html = renderToStaticMarkup(createElement(HostReloadAction, { href: "/host/reviews", primary: true }));
    expect(html).toContain("読み直す");
    expect(html).toContain("bg-leaf");
    expect(html).toContain("h-12");
  });

  it("操作が何も無ければ何も出さない", () => {
    expect(renderToStaticMarkup(createElement(HostReloadAction, {}))).toBe("");
  });
});
