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
      const result = draftOnLatest(draft, { slug: "renamed-by-other-tab", status, content: draft.content });
      expect(result.draft).toEqual({ ...draft, slug: "renamed-by-other-tab" });
      expect(result.adopted).toEqual(["記事のURL"]);
    }
  });

  it("まだ下書きなら、URLを含めてこのタブの入力のまま（URLは公開まで変えられる）", () => {
    const result = draftOnLatest(draft, { slug: "renamed-by-other-tab", status: "DRAFT", content: { ...draft.content, language: "ja" } });
    expect(result.draft).toBe(draft);
    expect(result.adopted).toEqual([]);
  });

  it("公開済みでも URL が同じなら、何も合わせない", () => {
    const result = draftOnLatest(draft, { slug: "my-local-slug", status: "PUBLISHED", content: draft.content });
    expect(result.draft).toBe(draft);
    expect(result.adopted).toEqual([]);
  });

  it("別のタブが言語を替えて初回公開したあとは、言語だけ最新（公開済み）にし、題・本文はこのタブの入力のまま（#927）", () => {
    for (const status of ["PUBLISHED", "STOPPED", "OPS_STOPPED"] as const) {
      const result = draftOnLatest(draft, { slug: "my-local-slug", status, content: { markdown: "## 本文", language: "ja" } });
      expect(result.draft).toEqual({ ...draft, content: { ...draft.content, language: "ja" } });
      expect(result.draft.title).toBe("My input");
      expect(result.draft.content.markdown).toBe("## Mine\n\nBody");
      expect(result.adopted).toEqual(["記事の言語"]);
    }
  });

  it("URL も言語も公開後に替わっていれば、2つとも言う。言語が同じなら言わない。下書きの言語は、このタブのまま", () => {
    const both = draftOnLatest(draft, { slug: "other", status: "PUBLISHED", content: { markdown: "x", language: "ja" } });
    expect(both.adopted).toEqual(["記事のURL", "記事の言語"]);
    expect(draftOnLatest(draft, { slug: "my-local-slug", status: "PUBLISHED", content: { markdown: "x", language: "en" } }).adopted).toEqual([]);
    // 言語を宣言していない保存済みの記事は英語
    expect(draftOnLatest(draft, { slug: "my-local-slug", status: "PUBLISHED", content: { markdown: "x" } }).adopted).toEqual([]);
  });
});
