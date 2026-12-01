import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { HostRow } from "./HostRow";

vi.mock("next/link", () => ({ default: ({ href, children, className, ...rest }: { href: string; children: unknown; className?: string }) => createElement("a", { href, className, ...rest }, children as string) }));

const render = (props: Partial<Parameters<typeof HostRow>[0]> = {}) => renderToStaticMarkup(createElement(HostRow, { title: "Hannah Kim", ...props }));

describe("HostRow", () => {
  it("is a plain, non-pressable row without href or onClick, and has no chevron", () => {
    const html = render({ meta: "2名", trailing: "確定" });
    expect(html.startsWith("<div")).toBe(true);
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("<svg");
  });
  it("makes the whole row a link (or a button) with a trailing › when pressable", () => {
    const link = render({ href: "/host/bookings?booking=1", current: true });
    expect(link).toContain('<a href="/host/bookings?booking=1"');
    expect(link).toContain('aria-current="page"');
    expect(link).toContain("<svg");
    const button = render({ onClick: () => undefined });
    expect(button).toContain('<button type="button"');
    expect(button).toContain("<svg");
  });
  it("shows the note in the warning color, in full", () => {
    const html = render({ note: "アレルギー：えび（申込時のメモ）" });
    expect(html).toContain("text-warn");
    expect(html).toContain("アレルギー：えび（申込時のメモ）");
    expect(html).not.toContain("truncate");
  });
});
