import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const search = vi.hoisted(() => ({ value: "" }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(search.value), usePathname: () => "/host/calendar", useRouter: () => ({ push: () => undefined, replace: () => undefined }) }));
vi.mock("next/link", () => ({ default: ({ href, children, className }: { href: string; children: unknown; className?: string }) => createElement("a", { href, className }, children as string) }));
vi.mock("next/image", () => ({ default: ({ src, alt, className }: { src: string; alt: string; className?: string }) => createElement("img", { src, alt, className }) }));

import { HostCalendarWorkspace } from "./HostCalendarWorkspace";

const host = () => renderToStaticMarkup(createElement(HostCalendarWorkspace, { providerId: "provider", initialExperienceId: null }));
const admin = () => renderToStaticMarkup(createElement(HostCalendarWorkspace, { providerId: "provider", initialExperienceId: "tea", draftPreparation: true, apiPath: "/admin/api/product-workspaces/provider/products/tea/calendar", productEditBase: "/admin/products/provider" }));

beforeEach(() => { search.value = ""; });

describe("HostCalendarWorkspace first render (#839)", () => {
  it("keeps the host's month view in front of the first read: the shared switch, the month grid and the column of the day", () => {
    search.value = "view=month";
    const html = host();
    expect(html).toContain("data-host-segmented");
    expect(html).toContain('aria-label="カレンダーの表示"');
    expect(html).toContain('aria-label="12月のカレンダー"'.replace("12", String(Number(new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo", month: "2-digit" }).format(new Date())))));
    expect(html).toContain("data-host-side-panel");
    expect(html).toContain("読み込んでいます");
    expect(html).not.toContain("開催はありません");
  });

  it("waits for the last used view when the address names none (no flash of the wrong view)", () => {
    const html = host();
    expect(html).toContain("読み込んでいます");
    expect(html).not.toContain("data-host-segmented");
    expect(html).not.toContain("data-month-day");
    search.value = "view=year";
    expect(host()).not.toContain("data-host-segmented");
  });

  it("takes the week and the day from the address too", () => {
    search.value = "view=week";
    expect(host()).toContain("週カレンダー");
    search.value = "view=day";
    expect(host()).toContain("日カレンダー");
  });

  it("keeps the admin's 開催枠の準備 on the week, with its own two-way toggle, whatever the address says, and without the host's column", () => {
    for (const query of ["", "view=month", "view=day"]) {
      search.value = query;
      const html = admin();
      expect(html).toContain("代理登録の開催枠");
      expect(html).toContain("週カレンダー");
      expect(html).not.toContain("data-host-segmented");
      expect(html).not.toContain("data-host-side-panel");
      expect(html).not.toContain("data-month-day");
      expect(html).toContain("非公開下書きの開催枠と定員を準備します");
      expect(html).toContain("/admin/products/provider/tea");
      expect(html).toContain("rounded-full bg-sand p-0.5");
    }
  });
});
