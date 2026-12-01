/* eslint-disable react/no-children-prop -- createElement(Component, props) is typed with required children */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HostSidePanel } from "./HostSidePanel";

// The server and hydration do not know the width yet: a panel that opens on demand waits, a persistent one keeps its column (hidden below lg).
const render = (props: Partial<Parameters<typeof HostSidePanel>[0]> = {}) => renderToStaticMarkup(createElement(HostSidePanel, { title: "12月5日（土）", open: true, onClose: () => undefined, children: createElement("p", null, "中身"), ...props }));

describe("HostSidePanel on the server", () => {
  it("renders nothing until the width is known, so a sheet never flashes on a wide screen", () => {
    expect(render()).toBe("");
    expect(render({ open: false })).toBe("");
  });
  it("keeps a persistent column in place without a close button", () => {
    const html = render({ persistent: true });
    expect(html).toContain("12月5日（土）");
    // The children come with the width: they live in one element that moves between the column and the sheet.
    expect(html).not.toContain("中身");
    expect(html).toContain("data-host-side-panel-slot");
    expect(html).toContain("max-lg:hidden");
    expect(html).not.toContain('aria-label="閉じる"');
  });
  it("says why the selection cannot change while blocked", () => {
    expect(render({ persistent: true, blocked: "保存中です。終わるまで移れません" })).toContain("保存中です。終わるまで移れません");
  });
});
