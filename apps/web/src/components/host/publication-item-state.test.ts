import { describe, expect, it } from "vitest";
import { ITEM_FLAG_LABEL, itemFlag } from "./publication-item-state";

describe("項目の札", () => {
  it("says 未入力 for a needed item with no value, in words", () => {
    expect(itemFlag({ required: true, empty: true })).toBe("empty");
    expect(ITEM_FLAG_LABEL.empty).toBe("未入力");
  });

  it("says 確認 for a needed item that has a value, and for a language that is behind", () => {
    expect(itemFlag({ required: true, empty: false })).toBe("check");
    expect(itemFlag({ required: false, empty: false, languageBehind: true })).toBe("check");
    expect(itemFlag({ required: false, empty: true, languageBehind: true })).toBe("check");
    expect(ITEM_FLAG_LABEL.check).toBe("確認");
  });

  it("says nothing for an item the page does not need, empty or not", () => {
    expect(itemFlag({ required: false, empty: true })).toBeNull();
    expect(itemFlag({ required: false, empty: false })).toBeNull();
    expect(itemFlag({ required: false, empty: false, languageBehind: false })).toBeNull();
  });
});
