import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { HostPublishProgress, progressProductsFrom } from "./HostPublishProgress";

vi.mock("next/link", async () => {
  const { createElement: h } = await import("react");
  return { default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => h("a", { href, ...rest }, children) };
});

const render = (props: Parameters<typeof HostPublishProgress>[0]) => renderToStaticMarkup(createElement(HostPublishProgress, props));

describe("HostPublishProgress (#706, #891)", () => {
  it("draws the two stages, opens only the one the host is in, and each row links to its screen", () => {
    const html = render({
      hostName: "合成ホスト", linkProviderId: null,
      initialProducts: [{ id: "p1", title: "Walk", status: "DRAFT", publicationBlockers: ["CONNECT_NOT_READY"], pageBlockers: [], bookingBlockers: ["CONNECT_NOT_READY"], bookingOpen: false }],
    });
    expect(html).toContain("公開までの道のり");
    expect(html).toContain("公開まで");
    expect(html).toContain("予約を受けるまで");
    // 今いる段（公開まで）だけが開いている。2段目は見出しと一言だけ。
    expect(html.match(/<details open=""/g)).toHaveLength(1);
    expect(html).toMatch(/<details open="">[\s\S]*?公開まで[\s\S]*?<\/details>/);
    for (const title of ["ホストの情報", "体験のページを作る", "ページを公開する", "売り方を選ぶ", "受取口座", "開催枠"]) expect(html).toContain(title);
    expect(html).not.toContain("連絡用メール");
    expect(html).toContain('href="/host/experiences/p1"');
    expect(html).toContain("残り：");
  });

  it("before the first experience: the first stage is open, and the second is only its heading and 「あとで行うこと」 (nothing is called done)", () => {
    const html = render({ hostName: "合成ホスト", linkProviderId: null, initialProducts: [] });
    expect(html).toContain("予約を受けるまで");
    expect(html).toContain("あとで行うこと");
    expect(html.match(/<details/g)).toHaveLength(1);
    for (const lie of ["同意済み", "準備ができました", "入っています", "選びました"]) expect(html).not.toContain(lie);
    expect(html).not.toContain("つなぐ");
  });

  it("is empty when every experience takes bookings, and nothing is drawn before the list is read", () => {
    expect(render({ hostName: "x", linkProviderId: null, initialProducts: [{ id: "p1", title: "Walk", status: "PUBLISHED", publicationBlockers: [], bookingOpen: true }] })).toBe("");
    expect(render({ hostName: "x", linkProviderId: null })).toBe("");
  });

  it("reads the list API's products and leaves out one that does not look right", () => {
    const products = progressProductsFrom({ products: [
      { id: "a", status: "DRAFT", publicationBlockers: ["PRICE_REQUIRED"], pageBlockers: ["PRICE_REQUIRED"], bookingBlockers: [], bookingOpen: false, draft: { publicTitle: "A" } },
      { id: "b", status: "NOPE", publicationBlockers: [] },
      { id: "c", status: "PUBLISHED", publicationBlockers: "x" },
    ] });
    expect(products).toEqual([{ id: "a", title: "A", status: "DRAFT", publicationBlockers: ["PRICE_REQUIRED"], pageBlockers: ["PRICE_REQUIRED"], bookingBlockers: [], bookingOpen: false }]);
    expect(progressProductsFrom(null)).toEqual([]);
  });

  it("reads the sales plan: none chosen is null, a chosen one keeps its name, and a missing or odd one is left unsaid", () => {
    const base = { id: "a", status: "DRAFT", publicationBlockers: [] as string[] };
    const read = (salesPlan?: unknown) => progressProductsFrom({ products: [salesPlan === undefined ? base : { ...base, salesPlan }] })[0]!;
    expect(read(null).salesPlan).toBeNull();
    expect(read({ current: { plan: "INDEPENDENT_10" }, phase: "ACTIVE" }).salesPlan).toEqual({ plan: "INDEPENDENT_10" });
    expect(read({ phase: "ACTIVE" }).salesPlan).toEqual({});
    expect("salesPlan" in read()).toBe(false);
    expect("salesPlan" in read("odd")).toBe(false);
  });
});
