import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WriteLanguageSwitch } from "./WriteLanguageSwitch";

const render = (props: Partial<Parameters<typeof WriteLanguageSwitch>[0]> = {}) =>
  renderToStaticMarkup(createElement(WriteLanguageSwitch, { language: "ja", locked: false, onChange: () => {}, ...props }));

describe("言語の切替（#927）", () => {
  it("公開前は「日本語｜English」。選んでいる言語が分かる（色だけに頼らない）", () => {
    const html = render();
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="記事を書く言語"');
    expect(html.match(/<button/g)).toHaveLength(2);
    expect(html.indexOf("日本語")).toBeLessThan(html.indexOf("English"));
    expect(html).toMatch(/aria-pressed="true"[^>]*>日本語/);
    expect(html).toMatch(/aria-pressed="false"[^>]*>English/);
    expect(render({ language: "en" })).toMatch(/aria-pressed="true"[^>]*>English/);
  });

  it("公開後は切替を出さず、言語の名前だけ", () => {
    const html = render({ locked: true, language: "en" });
    expect(html).not.toContain("<button");
    expect(html).not.toContain("aria-pressed");
    expect(html).toContain("English");
    expect(html).not.toContain("日本語");
    expect(html).toContain("記事の言語：");
    expect(render({ locked: true })).toContain("日本語");
  });

  it("保存中などは、選びを見せたまま押せない", () => {
    expect(render({ disabled: true })).toMatch(/<button[^>]*disabled/);
  });
});
