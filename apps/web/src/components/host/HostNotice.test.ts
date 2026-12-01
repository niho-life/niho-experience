/* eslint-disable react/no-children-prop -- createElement(Component, props) is typed with required children */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HostNotice } from "./HostNotice";

const render = (tone: "stop" | "warn" | "quiet", action?: string) => renderToStaticMarkup(createElement(HostNotice, { tone, action: action ? createElement("button", { type: "button" }, action) : undefined, children: "Google との接続が切れています" }));

describe("HostNotice", () => {
  it("shows stop and warn as bands, stop announced at once", () => {
    expect(render("stop")).toContain('role="alert"');
    expect(render("stop")).toContain("bg-danger-pale");
    expect(render("warn")).toContain('role="status"');
    expect(render("warn")).toContain("bg-warn-pale");
  });
  it("shows quiet as one muted line without a band", () => {
    const html = render("quiet");
    expect(html.startsWith("<p")).toBe(true);
    expect(html).toContain("text-muted");
    expect(html).not.toContain("-pale");
  });
  it("can hold one action", () => {
    for (const tone of ["stop", "warn", "quiet"] as const) expect(render(tone, "読み直す")).toContain("読み直す");
  });
});
