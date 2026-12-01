import { describe, expect, it } from "vitest";
import { hostExperienceSalesEditPath, hostReturnPathOrNull } from "./routes";

/* 再ログインのあとに戻ってよい所のうち、体験の編集の「販売プラン」(#891)。形を厳しく決め、外へも別の画面へも飛ばされないことを固定する。 */
describe("戻り先：体験の編集の「販売プラン」", () => {
  it("allows exactly /host/experiences/{id}?edit=sales (with an optional providerId), and gives the same address back", () => {
    expect(hostExperienceSalesEditPath(null, "product-1")).toBe("/host/experiences/product-1?edit=sales");
    expect(hostExperienceSalesEditPath("provider-a", "product-1")).toBe("/host/experiences/product-1?providerId=provider-a&edit=sales");
    for (const value of [
      "/host/experiences/product-1?edit=sales",
      "/host/experiences/product-1?providerId=provider-a&edit=sales",
      "/host/experiences/product-1?edit=sales&providerId=provider-a",
    ]) expect(hostReturnPathOrNull(value), value).toBe(hostExperienceSalesEditPath(value.includes("providerId") ? "provider-a" : null, "product-1"));
    expect(hostReturnPathOrNull(hostExperienceSalesEditPath("provider-a", "a.b_c:d@e-1"))).toBe(hostExperienceSalesEditPath("provider-a", "a.b_c:d@e-1"));
  });

  it("refuses everything else: other items, other queries, a hash, other paths, other origins, escapes and doubled keys", () => {
    for (const value of [
      "/host/experiences/product-1",
      "/host/experiences/product-1?edit=price",
      "/host/experiences/product-1?edit=sales&utm=x",
      "/host/experiences/product-1?edit=sales&edit=price",
      "/host/experiences/product-1?edit=sales&providerId=a&providerId=b",
      "/host/experiences/product-1?edit=sales#x",
      "/host/experiences/product-1/embed?edit=sales",
      "/host/experiences/product-1/?edit=sales",
      "/host/experiences/?edit=sales",
      "/host/experiences?edit=sales",
      "/host/experiences/product-1?edit=sales&providerId=",
      "/host/experiences/product-1?edit=sales&providerId=a%2Fb",
      "/host/experiences/pro%2Fduct?edit=sales",
      "/host/experiences/..%2Fsettings?edit=sales",
      "/host/experiences/../settings?edit=sales",
      "/host/experiences/-bad?edit=sales",
      "/host/experiences/product 1?edit=sales",
      "//evil.example/host/experiences/product-1?edit=sales",
      "https://evil.example/host/experiences/product-1?edit=sales",
      "/\\evil.example/host/experiences/product-1?edit=sales",
      "/host/experiences/product-1?edit=sales&next=https://evil.example",
      `/host/experiences/${"a".repeat(257)}?edit=sales`,
    ]) expect(hostReturnPathOrNull(value), value).toBeNull();
  });

  it("keeps what was allowed before: 設定 › 受取口座 and 設定 › ログイン情報", () => {
    expect(hostReturnPathOrNull("/host/settings?providerId=provider-a#settings-payout")).toBe("/host/settings?providerId=provider-a#settings-payout");
    expect(hostReturnPathOrNull("/host/settings?section=account")).toBe("/host/settings?section=account");
    expect(hostReturnPathOrNull("/host/settings")).toBeNull();
  });
});
