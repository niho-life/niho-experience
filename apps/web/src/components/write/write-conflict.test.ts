import { describe, expect, it } from "vitest";
import type { WriteDraft } from "@/lib/write/client-types";
import { draftOnLatest } from "./write-conflict";

const draft: WriteDraft = {
  slug: "my-local-slug", title: "My input", description: "Mine", categorySlug: "local-life",
  content: { markdown: "## Mine\n\nBody", language: "en" }, cover: null, draftProductLinks: [],
};

describe("自分の入力を残すとき、最新に合わせる項目（#870）", () => {
  it("別のタブが URL を変えて初回公開したあとは、記事のURLだけ最新（公開済み）にし、ほかはこのタブの入力のまま", () => {
    for (const status of ["PUBLISHED", "STOPPED", "OPS_STOPPED"] as const) {
      const result = draftOnLatest(draft, { slug: "renamed-by-other-tab", status });
      expect(result.draft).toEqual({ ...draft, slug: "renamed-by-other-tab" });
      expect(result.adopted).toEqual(["記事のURL"]);
    }
  });

  it("まだ下書きなら、URLを含めてこのタブの入力のまま（URLは公開まで変えられる）", () => {
    const result = draftOnLatest(draft, { slug: "renamed-by-other-tab", status: "DRAFT" });
    expect(result.draft).toBe(draft);
    expect(result.adopted).toEqual([]);
  });

  it("公開済みでも URL が同じなら、何も合わせない", () => {
    const result = draftOnLatest(draft, { slug: "my-local-slug", status: "PUBLISHED" });
    expect(result.draft).toBe(draft);
    expect(result.adopted).toEqual([]);
  });
});
