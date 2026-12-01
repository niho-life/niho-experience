/* eslint-disable react/no-children-prop -- createElement(Component, props) is typed with required children */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { consoleButtonClass, hostActionClass } from "./host-ui";
import { HostPrimaryAction } from "./HostPrimaryAction";

vi.mock("next/link", () => ({ default: ({ href, children, className }: { href: string; children: unknown; className?: string }) => createElement("a", { href, className }, children as string) }));

describe("hostActionClass", () => {
  it("sizes: primary 48px leaf, outline 48px (44px small) ink hairline, link 44px underlined, all in the 操作 role", () => {
    expect(hostActionClass("primary")).toMatch(/h-12.*bg-leaf|bg-leaf.*h-12/);
    expect(hostActionClass("outline")).toContain("h-12");
    expect(hostActionClass("outline")).toContain("border-ink");
    expect(hostActionClass("outline", { small: true })).toContain("h-11");
    expect(hostActionClass("link")).toContain("min-h-11");
    expect(hostActionClass("link")).toContain("underline");
    for (const variant of ["primary", "outline", "link"] as const) expect(hostActionClass(variant)).toContain("text-action");
  });
  it("renders a link for href and a button otherwise", () => {
    expect(renderToStaticMarkup(createElement(HostPrimaryAction, { href: "/host/calendar", children: "開催日を足す" }))).toContain('<a href="/host/calendar"');
    const button = renderToStaticMarkup(createElement(HostPrimaryAction, { variant: "outline", disabled: true, children: "保存" }));
    expect(button).toContain('<button type="button"');
    expect(button).toContain("disabled");
  });
});

describe("consoleButtonClass", () => {
  it("has one text role per size (no caption next to meta)", () => {
    for (const size of ["lg", "md", "sm"] as const) {
      const classes = consoleButtonClass("secondary", size);
      expect(classes).toContain("text-meta");
      expect(classes).not.toContain("text-caption");
    }
  });
});
