import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HostPublicationActionBand } from "./HostPublicationStages";
import { publicationStages, type StageInput } from "./publication-stages";

const render = (over: Partial<StageInput> = {}, busy = false) => renderToStaticMarkup(createElement(HostPublicationActionBand, {
  stages: publicationStages({ status: "DRAFT", publicationBlockers: [], publicationNeedsUpdate: false, dirty: false, conflict: false, ...over }),
  status: over.status ?? "DRAFT", busy, onRun: () => undefined, onShowBlockers: () => undefined,
}));

describe("the one next-action band (#749)", () => {
  it("shows only page publication first and names its missing conditions", () => {
    const html = render({ pageBlockers: ["PHOTOS_REQUIRED", "PRICE_REQUIRED"], bookingBlockers: ["CONNECT_NOT_READY", "SCHEDULE_REQUIRED"] });
    expect(html).toContain("次はページの公開です。");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>ページを公開する<\/button>/);
    expect(html).toContain("ページの公開には、写真（と写真の説明）・料金が必要です。");
    expect(html).toContain("足りない条件を確認");
    expect(html).not.toContain("予約の受付を始める");
  });

  it("shows booking as the sole next action after the page is public", () => {
    const html = render({ status: "PUBLISHED", pageBlockers: [], bookingBlockers: [], bookingOpen: false });
    expect(html).toContain("ページは公開中です。次は予約の受付です。");
    expect(html).toMatch(/<button(?![^>]*disabled)[^>]*>予約の受付を始める<\/button>/);
    expect(html).not.toContain("ページを公開する");
  });

  it("uses the pending-change action and disappears while bookings are open with no work", () => {
    expect(render({ status: "PUBLISHED", bookingOpen: true, publicationNeedsUpdate: true })).toContain("公開ページに反映");
    expect(render({ status: "PUBLISHED", bookingOpen: true, publicationNeedsUpdate: false })).toBe("");
  });

  it("keeps the stopped two-step order: page first", () => {
    const html = render({ status: "STOPPED", bookingOpen: false });
    expect(html).toContain("公開を再開する");
    expect(html).not.toContain("予約の受付を再開");
  });

  it("shows no next-action band while operations have suspended the product", () => {
    expect(render({ status: "SUSPENDED" })).toBe("");
  });
});
