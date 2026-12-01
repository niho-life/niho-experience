import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HostEmptyState } from "./HostEmptyState";

describe("HostEmptyState", () => {
  it("is the title, one sentence and one action, in that order, with no frame", () => {
    const html = renderToStaticMarkup(createElement(HostEmptyState, { title: "まだ予約はありません", text: "予約が入るとここに並びます。", action: createElement("a", { href: "/host/calendar" }, "開催日を足す") }));
    expect(html.indexOf("まだ予約はありません")).toBeLessThan(html.indexOf("予約が入ると"));
    expect(html.indexOf("予約が入ると")).toBeLessThan(html.indexOf("開催日を足す"));
    expect(html).toContain("text-title");
    expect(html).not.toContain("border");
    expect(html).not.toContain("<img");
  });
  it("puts the photo first, with its alt", () => {
    const html = renderToStaticMarkup(createElement(HostEmptyState, { title: "T", photo: { src: "/pilot/a.webp", alt: "長いテーブル" } }));
    expect(html.indexOf("<img")).toBeLessThan(html.indexOf("<h2"));
    expect(html).toContain('alt="長いテーブル"');
    expect(html).not.toContain("<p");
  });
});
