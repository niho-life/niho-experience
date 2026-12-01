import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { HostExperienceList } from "./HostExperienceList";

vi.mock("next/link", async () => {
  const { createElement: h } = await import("react");
  return { default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => h("a", { href, ...rest }, children) };
});
vi.mock("next/image", async () => {
  const { createElement: h } = await import("react");
  return { default: (props: { alt: string }) => h("img", { alt: props.alt }) };
});

const render = (over: Partial<Parameters<typeof HostExperienceList>[0]> = {}) => renderToStaticMarkup(createElement(HostExperienceList, {
  products: [], loaded: true, error: "", owner: true, providerId: null, hostName: "合成の台所", hrefFor: (id: string) => `/host/experiences/${id}`, onCreate: () => undefined, onReload: () => undefined, ...over,
}));

describe("体験の一覧：登録の直後 (#891)", () => {
  it("says the host is registered, with its name, and has one primary button: 体験のページを作る", () => {
    const html = render();
    expect(html).toContain("ホストとして登録できました");
    expect(html).toContain("「合成の台所」で登録しました。");
    expect(html).toContain("体験のページを作る");
    // 主ボタンは1つ：見出しの「体験を作成」は、体験が無いうちは出さない。
    expect(html).not.toContain('aria-label="体験を作成"');
    expect(html.match(/bg-leaf /g)?.length ?? 0).toBe(1);
    // その下の道のりは、2段目が見出しだけ。していないことを「済み」と言わない。
    expect(html).toContain("あとで行うこと");
    for (const lie of ["同意済み", "準備ができました", "入っています"]) expect(html).not.toContain(lie);
    expect(html).toContain("合成の台所 として登録しました");
  });

  it("says nothing about being registered while the list is still being read, or when it failed", () => {
    expect(render({ loaded: false })).not.toContain("ホストとして登録できました");
    expect(render({ error: "読み込めませんでした。" })).not.toContain("ホストとして登録できました");
  });

  it("with experiences: the heading button is the one way to make another, and nothing says 登録しました", () => {
    const product = { id: "p1", version: "1", status: "DRAFT", publicationNeedsUpdate: false, publicationBlockers: [], saleTerms: null, offers: [], media: [], draft: { slug: "walk", publicTitle: "Synthetic walk", currency: "JPY", unitAmount: 5000, content: {} } } as never;
    const html = render({ products: [product] });
    expect(html).toContain('aria-label="体験を作成"');
    expect(html).toContain("Synthetic walk");
    expect(html).not.toContain("ホストとして登録できました");
  });
});
