import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./HostAppWindow", () => ({
  HostLoginLink: ({ href, children, className }: { href: string; children: unknown; className?: string }) => ({ type: "a", props: { href, children, className }, key: null, $$typeof: Symbol.for("react.transitional.element") }),
  useStandaloneDisplay: () => false,
}));

import { HostLaunchScreen } from "./HostLaunchScreen";

const render = (props: Partial<Parameters<typeof HostLaunchScreen>[0]> = {}) => renderToStaticMarkup(createElement(HostLaunchScreen, { hasSession: false, nihoLogin: true, ...props }));

describe("起動画面の「はじめての方」（#890 7）", () => {
  it("登録を開いているときだけ、ログインの下に「はじめての方」と登録の入口を出す。主ボタンはログインの1つ", () => {
    const html = render({ selfRegistration: true });
    expect(html).toContain("はじめての方");
    expect(html).toMatch(/<a href="\/host\/auth\/login\?intent=register"[^>]*>ホストとして登録する<\/a>/);
    expect(html.indexOf("NIHO アカウントでログイン")).toBeLessThan(html.indexOf("はじめての方"));
    expect(html.match(/bg-leaf text-ink/g)).toHaveLength(1);
    expect(render()).not.toContain("はじめての方");
  });
});
