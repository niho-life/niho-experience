import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HostHomeTodos } from "./HostHomeTodos";

describe("host home empty actions (#758)", () => {
  it("keeps the empty state to one quiet line and leaves the message link in the heading", () => {
    const html = renderToStaticMarkup(createElement(HostHomeTodos, { todos: [], providerId: "sample-provider" }));
    expect(html).toContain("いま対応が必要なことはありません。");
    expect(html).toContain("メッセージを見る");
    expect(html).toContain("/host/messages?providerId=sample-provider");
    expect(html).toContain("aria-hidden=\"true\" class=\"font-extrabold text-moss\">✓");
  });
});
