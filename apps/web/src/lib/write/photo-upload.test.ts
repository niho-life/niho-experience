import { describe, expect, it } from "vitest";
import { guidePhotoSrc, photoFileProblem, PHOTO_MAX_BYTES } from "./photo-upload";

describe("入れられる写真（#925）", () => {
  it("JPEG と PNG の 10MB まで。それ以外は、理由を言う", () => {
    expect(photoFileProblem({ name: "a.jpg", type: "image/jpeg", size: 1000 })).toBeNull();
    expect(photoFileProblem({ name: "a.png", type: "image/png", size: PHOTO_MAX_BYTES })).toBeNull();
    expect(photoFileProblem({ name: "a.png", type: "image/png", size: PHOTO_MAX_BYTES + 1 })).toContain("10MB以下");
    expect(photoFileProblem({ name: "a.gif", type: "image/gif", size: 10 })).toContain("JPEG か PNG");
    expect(photoFileProblem({ name: "a.pdf", type: "application/pdf", size: 10 })).toContain("写真ではありません");
    expect(photoFileProblem({ name: "", type: "image/webp", size: 10 })).toContain("「写真」");
  });

  it("画像の場所は、記事の写真の道だけ", () => {
    expect(guidePhotoSrc("art 1", "ast/2")).toBe("/write/api/guides/art%201/media/ast%2F2");
  });
});
