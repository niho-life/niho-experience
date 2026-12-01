import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { HostSegmented } from "./HostSegmented";

vi.mock("next/link", () => ({ default: ({ href, children, className, ...rest }: { href: string; children: unknown; className?: string }) => createElement("a", { href, className, ...rest }, children as string) }));

const items = [{ key: "a", label: "これから", count: 3 }, { key: "b", label: "過去" }];
const render = (props: Partial<Parameters<typeof HostSegmented>[0]> = {}) => renderToStaticMarkup(createElement(HostSegmented, { label: "予約の絞り込み", current: "a", items, ...props }));

describe("HostSegmented", () => {
  it("is a group of pressed/unpressed buttons without hrefs, with counts only when given", () => {
    const html = render();
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="予約の絞り込み"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain(">3<");
    expect(html).not.toContain("<nav");
    expect(html.match(/tabular-nums/g)).toHaveLength(1);
  });
  it("is a nav of links with aria-current=page when items have hrefs", () => {
    const html = render({ items: [{ key: "a", label: "月", href: "/host/calendar?v=month" }, { key: "b", label: "週", href: "/host/calendar?v=week" }] });
    expect(html).toContain("<nav");
    expect(html).toContain('aria-current="page"');
    expect(html.match(/aria-current/g)).toHaveLength(1);
    expect(html).not.toContain("aria-pressed");
  });
  it("is 44px high, scrolls sideways instead of overflowing the page, and can stretch", () => {
    const html = render();
    expect(html).toContain("h-11");
    expect(html).toContain("overflow-x-auto");
    expect(html).toContain("bg-sand");
    expect(render({ stretch: true })).toContain("flex-1");
  });
  it("renders outside data-host-ui: nothing depends on that scope", () => {
    expect(render()).not.toContain("data-host-ui");
  });
});
