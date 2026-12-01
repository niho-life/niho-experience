import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { guidePhotoAlt } from "../src/guides.ts";

/** 写真の説明が空のとき、公開で使う文は記事の題（#926）。保存の形は変えない。 */
describe("guidePhotoAlt", () => {
  it("uses the photo's own description when there is one, trimmed", () => {
    assert.equal(guidePhotoAlt("  A rainy gate ", "Title"), "A rainy gate");
  });

  it("uses the article's title when the description is empty or only spaces", () => {
    assert.equal(guidePhotoAlt("", "Morning guide"), "Morning guide");
    assert.equal(guidePhotoAlt(" \n\t ", " Morning guide "), "Morning guide");
  });

  it("is at most 300 characters, the length the publication row accepts", () => {
    assert.equal(guidePhotoAlt("a".repeat(400), "Title").length, 300);
    assert.equal(guidePhotoAlt("", "t".repeat(400)).length, 300);
  });
});
