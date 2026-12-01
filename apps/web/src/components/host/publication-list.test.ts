import { describe, expect, it } from "vitest";
import { adultPriceLabel, listCard, type ListProduct } from "./publication-list";

const product = (over: Partial<ListProduct> = {}): ListProduct => ({ status: "PUBLISHED", bookingOpen: true, publicationNeedsUpdate: false, publicationBlockers: [], unitAmount: 30000, ...over });

describe("体験の一覧のカード", () => {
  it("shows the status in words and the adult price under the name", () => {
    expect(listCard(product())).toEqual({ statusLabel: "公開中・予約受付中", tone: "live", unreflected: false, note: "大人1人 ¥30,000" });
    expect(listCard(product({ bookingOpen: false })).statusLabel).toBe("公開中・予約の受付は準備中");
    expect(listCard(product({ status: "STOPPED", bookingOpen: false }))).toMatchObject({ statusLabel: "停止中", tone: "stop", note: "大人1人 ¥30,000" });
    expect(listCard(product({ status: "RESTART_REQUIRED", bookingOpen: false }))).toMatchObject({ statusLabel: "再公開が必要", tone: "warn" });
    expect(listCard(product({ status: "SUSPENDED", bookingOpen: false }))).toMatchObject({ statusLabel: "運営停止中", tone: "stop" });
  });

  it("says how many items a draft still needs, counting each need once", () => {
    const draft = (over: Partial<ListProduct>) => listCard(product({ status: "DRAFT", bookingOpen: false, ...over }));
    expect(draft({ publicationBlockers: ["PHOTOS_REQUIRED", "PRICE_REQUIRED", "SCHEDULE_REQUIRED"] }).note).toBe("あと2項目で公開できます");
    expect(draft({ publicationBlockers: ["PHOTOS_REQUIRED"], pageBlockers: ["PHOTOS_REQUIRED"], bookingBlockers: ["CONNECT_NOT_READY"] }).note).toBe("あと1項目で公開できます");
    expect(draft({ publicationBlockers: ["READINESS_MISSING", "READINESS_EXPIRED", "PRICE_REQUIRED"], pageBlockers: ["PRICE_REQUIRED", "READINESS_MISSING", "READINESS_EXPIRED"], bookingBlockers: [] }).note).toBe("あと2項目で公開できます");
    expect(draft({ publicationBlockers: ["SCHEDULE_REQUIRED"] })).toMatchObject({ note: "公開できます", statusLabel: "下書き", tone: "draft" });
  });

  it("says 未反映の変更 for a published page whose saved changes are not shown yet", () => {
    expect(listCard(product({ publicationNeedsUpdate: true })).unreflected).toBe(true);
    expect(listCard(product({ publicationBlockers: ["CONSENT_OUTDATED"] })).unreflected).toBe(true);
    expect(listCard(product({ bookingOpen: false, publicationBlockers: ["CONNECT_NOT_READY"] })).unreflected).toBe(false);
    expect(listCard(product({ status: "DRAFT", bookingOpen: false, publicationNeedsUpdate: true })).unreflected).toBe(false);
  });

  it("writes a free experience as 無料, not ¥0", () => {
    expect(adultPriceLabel(0)).toBe("大人1人 無料");
    expect(adultPriceLabel(5000)).toBe("大人1人 ¥5,000");
  });
});
