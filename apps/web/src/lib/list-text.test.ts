import { describe, expect, it } from "vitest";
import { listNote } from "./list-text";

describe("一覧の注記（#886）", () => {
  it("税込と日本時間を、日英とも一覧で一度だけ言う", () => {
    expect(listNote("en")).toBe("Prices in yen, tax included · Times in Japan time");
    expect(listNote("ja")).toBe("価格は日本円・税込 · 時刻は日本時間");
  });
});
