import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { HostProfileTextDialog, type TextSpec } from "./HostProfileForms";

const spec = (over: Partial<TextSpec> = {}): TextSpec => ({
  title: "紹介文", help: "どんな場所で、何を大切にしているか。", jaLabel: "日本語", multiline: true, jaMax: 200, enMax: 400, english: "auto",
  initialJa: "鎌倉の台所です", initialEn: "", save: () => ({ kind: "saved" }), ...over,
});
const render = (over: Partial<TextSpec> = {}) => renderToStaticMarkup(createElement(HostProfileTextDialog, { spec: spec(over), onClose: () => {} }));
const translate = vi.fn(async () => ({ kind: "ok", text: "A kitchen in Kamakura" }) as const);

describe("英訳が使えない設定では、プロフィールの英語を自動で作ると言わない（#912）", () => {
  it("使えるとき（translate がある）は、今のまま「空なら、保存するときに自動で作ります」", () => {
    const html = render({ translate });
    expect(html).toContain("空なら、保存するときに自動で作ります");
    expect(html).not.toContain("英語ページに出す文です");
  });

  it("使えないとき（translate が無い）は、自動で作るとは言わず、英語は自分で書く案内にする。英語の欄は残る", () => {
    const html = render();
    expect(html).not.toContain("自動で作ります");
    expect(html).not.toContain("英語を作り直す");
    expect(html).toContain("英語ページに出す文です。英語で書くときは、ここに入れます");
    expect(html).toContain('lang="en"');
  });

  it("英語を持たない項目（名前）は、どちらでも英語の欄を出さない", () => {
    for (const over of [{ translate }, {}]) {
      expect(render({ ...over, english: "none", initialEn: "" })).not.toContain('lang="en"');
    }
  });
});
