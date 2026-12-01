import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import HostError from "./error";

describe("ホスト画面のエラー（#890）", () => {
  it("次の一手は「もう一度試す」の1つ。それで直らないときの問い合わせ先がある", () => {
    const html = renderToStaticMarkup(createElement(HostError, { error: new Error("synthetic"), reset: () => undefined }));
    expect(html).toContain("もう一度試す");
    expect(html).toContain("NIHOに問い合わせ");
    expect(html.match(/bg-leaf text-ink/g)).toHaveLength(1);
    // 例外の文は見せない。
    expect(html).not.toContain("synthetic");
  });
});
