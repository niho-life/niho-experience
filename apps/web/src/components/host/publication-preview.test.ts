import { describe, expect, it, vi } from "vitest";
import { SITE_PUBLICATION_EDIT_TARGETS } from "@/components/pages/SitePublicationView";
import { PREVIEW_TEXT, previewEditTargets, previewSources } from "./publication-preview";
import type { EditorItem } from "./publication-editor-items";

describe("the page beside the editor (#840)", () => {
  it("shows the public page first while there is one, and the saved draft always; each is named in words", () => {
    expect(previewSources(true)).toEqual(["published", "draft"]);
    expect(previewSources(false)).toEqual(["draft"]);
    expect(PREVIEW_TEXT.published).toBe("公開中のページ");
    expect(PREVIEW_TEXT.draft).toBe("下書きの見え方");
    expect(PREVIEW_TEXT.pending).toBe("保存した変更は、まだページに出ていません");
    expect(PREVIEW_TEXT.noLanguage).toBe("この言語のページはまだありません");
    expect(PREVIEW_TEXT.reload).toBe("読み込み直す");
  });

  it("offers 「◯◯を編集」 for every part whose item this experience has, named as the list names it, and opens that item", () => {
    const open = vi.fn();
    const all = new Set(SITE_PUBLICATION_EDIT_TARGETS as readonly string[] as readonly EditorItem[]);
    const targets = previewEditTargets(all, open);
    expect(Object.keys(targets)).toEqual([...SITE_PUBLICATION_EDIT_TARGETS]);
    expect(targets.title?.label).toBe("体験名を編集");
    expect(targets.lead?.label).toBe("ひとこと紹介を編集");
    expect(targets.meeting?.label).toBe("集合場所を編集");
    expect(targets.members?.label).toBe("体験に出すメンバーを編集");
    expect(targets.cancellation?.label).toBe("取消条件を編集");
    targets.faq?.onEdit();
    expect(open).toHaveBeenCalledWith("faq");
    // An item the experience does not have (the Admin's draft has no members, say) is not offered.
    const some = previewEditTargets(new Set<EditorItem>(["title", "photos"]), open);
    expect(Object.keys(some).sort()).toEqual(["photos", "title"]);
  });
});
