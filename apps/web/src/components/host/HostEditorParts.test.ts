import { describe, expect, it } from "vitest";
import { groupDigits } from "./HostEditorParts";

describe("金額の桁区切り", () => {
  it("groups whole numbers of four digits or more", () => {
    expect(groupDigits("30000")).toBe("30,000");
    expect(groupDigits("1200000")).toBe("1,200,000");
    expect(groupDigits("5000")).toBe("5,000");
  });

  it("leaves what is not a whole number as it was typed (short numbers, empty, free, half-written)", () => {
    for (const value of ["", "0", "50", "999", "12.5", "1,5", "abc", "-3000"]) expect(groupDigits(value)).toBe(value);
  });
});
