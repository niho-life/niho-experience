import { describe, expect, it } from "vitest";
import { BLOCKER_COPY, createMissingText, createNameLabel } from "./publication-workspace-copy";

describe("体験の作成の欄（#867）", () => {
  it("says which language the name is written in, from the languages chosen", () => {
    expect(createNameLabel({ en: true, ja: false })).toEqual({ label: "体験名（英語）" });
    expect(createNameLabel({ en: false, ja: true })).toEqual({ label: "体験名（日本語）" });
    expect(createNameLabel({ en: true, ja: true })).toEqual({ label: "体験名", hint: "英語と日本語に、同じ名前が入ります。あとで別々に書けます" });
  });

  it("says what is missing when 作成 cannot be pressed, and nothing once it can", () => {
    expect(createMissingText("", "")).toBe("作成するには、体験名と料金が必要です。");
    expect(createMissingText("Tea", "")).toBe("作成するには、料金が必要です。");
    expect(createMissingText("  ", "３５００")).toBe("作成するには、体験名が必要です。");
    expect(createMissingText("Tea", "10")).toBe("作成するには、料金が必要です。");
    expect(createMissingText("Tea", "３５００")).toBeNull();
    expect(createMissingText("Tea", "0")).toBeNull();
  });
});

describe("売り方を選ぶ（#891）", () => {
  it("says to choose how to sell for both reasons, and does not say the payout account is needed", () => {
    for (const code of ["SELLER_REQUIRED", "SALES_PLAN_REQUIRED"]) {
      expect(BLOCKER_COPY[code]).toContain("売り方を選んでください");
      expect(BLOCKER_COPY[code]).toContain("NIHO に任せるか、自分で売るか");
      expect(BLOCKER_COPY[code]).not.toContain("受取口座");
    }
  });
});
