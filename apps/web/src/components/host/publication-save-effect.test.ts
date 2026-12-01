import { describe, expect, it } from "vitest";
import { editorItems, type EditorItem } from "./publication-editor-items";
import { guideSaveEffect, guideSavedNotice, saveEffectLine, type SaveEffectInput } from "./publication-save-effect";

const live = (over: Partial<SaveEffectInput> = {}): SaveEffectInput => ({ item: "title", status: "PUBLISHED", bookingOpen: true, blocked: false, saleTermsSaved: true, ...over });
const draft = (over: Partial<SaveEffectInput> = {}): SaveEffectInput => ({ item: "title", status: "DRAFT", bookingOpen: false, blocked: true, saleTermsSaved: true, ...over });

describe("保存すると何が起きるか（1行）", () => {
  it("on a page items that move the page: published and complete means the public page changes at once", () => {
    for (const item of ["title", "lead", "description", "highlights", "timeline", "included", "meeting", "language", "notes", "faq", "listing"] as EditorItem[]) {
      expect(saveEffectLine(live({ item })), item).toBe("保存すると、公開中のページにすぐ反映されます");
    }
    expect(saveEffectLine(live({ item: "address" }))).toBe("保存すると、公開ページのアドレスがすぐ変わります");
  });

  it("keeps a published page as it is while a publication reason is left, and says it stays a draft", () => {
    for (const item of ["title", "address", "listing", "faq"] as EditorItem[]) {
      const line = saveEffectLine(live({ item, blocked: true }));
      expect(line, item).toContain("下書きに残ります");
      expect(line, item).toContain("公開中のページは");
      expect(line, item).not.toContain("すぐ反映");
    }
  });

  it("tells an unpublished page that only the draft changes, and a suspended one that nothing public does", () => {
    expect(saveEffectLine(draft())).toBe("保存すると下書きに保存されます。公開するまで旅行者には見えません");
    expect(saveEffectLine(draft({ status: "STOPPED" }))).toContain("公開し直すまで");
    expect(saveEffectLine(draft({ status: "RESTART_REQUIRED" }))).toContain("公開し直すまで");
    expect(saveEffectLine(draft({ status: "SUSPENDED" }))).toBe("運営停止中です。保存はできますが、公開ページは変わりません");
  });

  it("says a price changes the page now and the next bookings, only while bookings are open", () => {
    expect(saveEffectLine(live({ item: "price" }))).toBe("保存すると、公開ページの料金が変わり、次の予約から新しい料金になります");
    expect(saveEffectLine(live({ item: "price", bookingOpen: false }))).toContain("予約の条件は受付を始めたときから");
    expect(saveEffectLine(live({ item: "price", blocked: true }))).toContain("下書きに残ります");
    expect(saveEffectLine(draft({ item: "price" }))).toContain("下書きに保存されます");
  });

  it("says a party size or a cancellation term is for the next bookings only, and keeps the first entry in the browser", () => {
    for (const item of ["party", "cancellation"] as EditorItem[]) {
      expect(saveEffectLine(live({ item }))).toBe("保存すると、次の予約から新しい条件になります。予約済みの分は変わりません");
      expect(saveEffectLine(live({ item, blocked: true }))).toContain("今のままです");
      expect(saveEffectLine(live({ item, bookingOpen: false }))).toBe("保存すると記録されます。予約の受付を始めたときから使われます");
      expect(saveEffectLine(draft({ item }))).toBe("保存すると記録されます。予約の受付を始めたときから使われます");
      expect(saveEffectLine(live({ item, saleTermsSaved: false }))).toContain("このタブを閉じるまで残ります");
    }
  });

  it("separates photos: an upload is saved at once, the order, the descriptions and removals wait for 保存", () => {
    expect(saveEffectLine(live({ item: "photos" }))).toBe("保存すると、写真の並び・説明・削除が公開中のページに反映されます");
    expect(saveEffectLine(live({ item: "photos", photosAddedUnpublished: true }))).toBe("追加した写真は保存済みです。保存すると、公開中のページに出ます");
    expect(saveEffectLine(live({ item: "photos", blocked: true }))).toContain("下書きに残ります");
    expect(saveEffectLine(draft({ item: "photos" }))).toBe("保存すると、写真の並び・説明・削除が下書きに保存されます");
  });

  it("describes the items saved on their own: a guide never reaches the public page; 分類 and メンバー are read as soon as the page is public", () => {
    expect(saveEffectLine(draft({ item: "guide" }))).toBe(guideSaveEffect(false));
    expect(saveEffectLine(live({ item: "guide" }))).toBe(saveEffectLine(draft({ item: "guide" })));
    expect(saveEffectLine(live({ item: "classification" }))).toContain("すぐ反映");
    expect(saveEffectLine(draft({ item: "classification" }))).toContain("公開すると");
    expect(saveEffectLine(live({ item: "members" }))).toContain("すぐ変わります");
    expect(saveEffectLine(draft({ item: "members" }))).toContain("公開すると");
  });

  it("tells the first save of a guide from the later ones: only a booking with no guide yet gets the new one (#867)", () => {
    const later = saveEffectLine(live({ item: "guide" }));
    expect(later).toContain("すでに案内を受け取る予約には反映されません");
    expect(later).toContain("変更はメッセージで知らせてください");
    expect(later).not.toContain("スナップショット");
    const first = saveEffectLine(live({ item: "guide", guideFirstSave: true }));
    expect(first).toContain("開催前で確定済みの予約");
    expect(first).not.toContain("反映されません");
    expect(first).toBe(guideSaveEffect(true));
    // 保存のあとも同じ区別（確定済みの予約に届くか、届かないか）。
    expect(guideSavedNotice(true)).toContain("確定済みの予約にも");
    expect(guideSavedNotice(false)).toContain("すでに案内を受け取る予約には反映されません");
    expect(guideSavedNotice(false)).toContain("メッセージで知らせてください");
    for (const line of [first, later, guideSavedNotice(true), guideSavedNotice(false)]) expect(line).not.toMatch(/スナップショット/);
  });

  it("has no line for the items that cannot be saved here, and one for every other item in every state", () => {
    for (const item of ["questions", "sales", "embed"] as EditorItem[]) expect(saveEffectLine(live({ item }))).toBe("");
    for (const item of editorItems.filter((entry) => !["questions", "sales", "embed"].includes(entry))) {
      for (const status of ["DRAFT", "PUBLISHED", "STOPPED", "RESTART_REQUIRED", "SUSPENDED"] as const) {
        for (const blocked of [false, true]) {
          const line = saveEffectLine({ item, status, bookingOpen: status === "PUBLISHED", blocked, saleTermsSaved: true });
          expect(line.length, `${item} ${status}`).toBeGreaterThan(10);
          if (status !== "PUBLISHED" && !["guide", "classification", "members", "party", "cancellation"].includes(item)) expect(line, `${item} ${status}`).not.toContain("すぐ");
        }
      }
    }
  });
});
