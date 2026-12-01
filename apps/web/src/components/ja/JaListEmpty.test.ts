import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { JaListEmpty } from "./JaListConsult";

describe("日本語の一覧の0件（相談の窓口が開いているとき、#886）", () => {
  it("条件が効いているときは、条件をはずす道を出し、相談は副にする", () => {
    const html = renderToStaticMarkup(createElement(JaListEmpty, { total: 3, clearHref: "/ja/experiences" }));
    expect(html).toContain("条件に合う体験がまだありません");
    expect(html).toContain('href="/ja/experiences"');
    expect(html).toContain("条件をはずして、すべて見る");
    expect(html).toContain('href="/ja/inquiry"');
  });

  it("条件が無いときは、これまでどおり相談だけ", () => {
    const html = renderToStaticMarkup(createElement(JaListEmpty, { total: 0 }));
    expect(html).toContain("いま案内できる体験がありません");
    expect(html).not.toContain("条件をはずして");
  });
});
