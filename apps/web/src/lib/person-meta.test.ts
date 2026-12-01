import { describe, expect, it } from "vitest";
import { personDescription, personTitle } from "./person-meta";

describe("街の人 page title and description", () => {
  it("builds the description from the start of the intro, with whitespace folded", () => {
    expect(personDescription({ name: "合成 花", roleJa: "料理家", introJa: "一行目\n\n  二行目" })).toBe("一行目 二行目");
  });

  it("cuts a long intro at 110 characters and marks the cut", () => {
    const description = personDescription({ name: "合成 花", roleJa: "料理家", introJa: "あ".repeat(200) });
    expect([...description]).toHaveLength(111);
    expect(description.endsWith("…")).toBe(true);
  });

  it("keeps an intro of exactly 110 characters whole", () => {
    expect(personDescription({ name: "合成 花", roleJa: "", introJa: "い".repeat(110) })).toBe("い".repeat(110));
  });

  it("falls back to the role and name, then to the name alone", () => {
    expect(personDescription({ name: "合成 花", roleJa: "料理家", introJa: null })).toBe("料理家、合成 花さん。");
    expect(personDescription({ name: "合成 花", roleJa: "", introJa: "  " })).toBe("合成 花さん。");
  });

  it("leaves the brackets out of the title when there is no role", () => {
    expect(personTitle({ name: "合成 花", roleJa: "料理家", introJa: null })).toBe("合成 花（料理家）");
    expect(personTitle({ name: "合成 花", roleJa: "", introJa: null })).toBe("合成 花");
  });
});
