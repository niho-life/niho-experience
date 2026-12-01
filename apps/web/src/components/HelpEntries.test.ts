import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { HelpEntries } from "./HelpEntries";

describe("ヘルプの先頭の3つの入口（#886）", () => {
  it("英語：予約を確認する・メールが届かない・取消・変更。行き先は /bookings", () => {
    const html = renderToStaticMarkup(createElement(HelpEntries, { locale: "en" }));
    for (const title of ["Check my booking", "I didn&#x27;t get the email", "Cancel or change"]) expect(html).toContain(title);
    expect(html.match(/href="\/bookings"/g)).toHaveLength(3);
  });

  it("日本語：同じ3つ。日本語の予約確認ページ（?lang=ja）へ", () => {
    const html = renderToStaticMarkup(createElement(HelpEntries, { locale: "ja" }));
    for (const title of ["予約を確認する", "メールが届かない", "取消・変更"]) expect(html).toContain(title);
    expect(html.match(/href="\/bookings\?lang=ja"/g)).toHaveLength(3);
  });
});
