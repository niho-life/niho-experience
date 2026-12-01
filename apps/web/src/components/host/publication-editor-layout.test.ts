import { describe, expect, it } from "vitest";
import { EDITOR_ITEMS, editorItems } from "./publication-editor-items";
import { defaultEditorItem, EDITOR_GROUPS, editorItemTab, listedEditorItems, placedEditorItems, TAB_FIRST_ITEM, unplacedEditorItems } from "./publication-editor-layout";

describe("体験の編集の並べ方", () => {
  it("places all 22 items once, and 開催日 as the one extra row", () => {
    expect(editorItems).toHaveLength(22);
    expect([...placedEditorItems()].sort()).toEqual([...editorItems].sort());
    expect(new Set(placedEditorItems()).size).toBe(22);
    expect(unplacedEditorItems()).toEqual([]);
    expect(EDITOR_GROUPS.flatMap((group) => group.entries).filter((entry) => entry === "schedule")).toHaveLength(1);
  });

  it("lists the page tab as 紹介 and 当日, and the booking tab as 料金と予約 and 掲載, in the mock's order", () => {
    expect(EDITOR_GROUPS.map((group) => [group.tab, group.label])).toEqual([["page", "紹介"], ["page", "当日"], ["booking", "料金と予約"], ["booking", "掲載"]]);
    expect(listedEditorItems("page").map((item) => EDITOR_ITEMS[item].label)).toEqual([
      "写真", "体験名", "ひとこと紹介", "詳しい説明", "見どころ", "体験に出すメンバー",
      "当日の流れ", "含まれるもの", "集合場所", "予約後に送る集合案内", "当日の言語", "参加前の注意", "よくある質問",
    ]);
    expect(listedEditorItems("booking").map((item) => EDITOR_ITEMS[item].label)).toEqual([
      "料金", "人数", "取消条件", "申込時の質問", "販売プラン", "掲載する言語", "ページのアドレス", "日本語の一覧での分類", "自分のサイトに貼る",
    ]);
    expect(EDITOR_GROUPS.find((group) => group.id === "reservation")?.entries).toEqual(["price", "party", "schedule", "cancellation", "questions", "sales"]);
  });

  it("agrees with the section each item had before (page items, and the rest on the booking side)", () => {
    for (const item of editorItems) expect(editorItemTab(item), item).toBe(EDITOR_ITEMS[item].section === "page" ? "page" : "booking");
  });
});

describe("何も選んでいないとき開く項目", () => {
  const all = editorItems;
  it("is the first item the page needs and has not got, in the order of the list", () => {
    expect(defaultEditorItem({ requiredEmpty: ["description", "title"], available: all })).toBe("title");
    expect(defaultEditorItem({ requiredEmpty: ["photos", "title"], available: all })).toBe("photos");
    expect(defaultEditorItem({ requiredEmpty: ["address", "lead"], available: all })).toBe("lead");
  });

  it("is 写真 when nothing is missing, and 料金 on the booking tab", () => {
    expect(defaultEditorItem({ requiredEmpty: [], available: all })).toBe("photos");
    expect(TAB_FIRST_ITEM).toEqual({ page: "photos", booking: "price" });
    expect(defaultEditorItem({ requiredEmpty: [], available: all, tab: "booking" })).toBe("price");
  });

  it("stays on its tab and skips items the screen does not show", () => {
    expect(defaultEditorItem({ requiredEmpty: ["title", "price"], available: all, tab: "booking" })).toBe("price");
    expect(defaultEditorItem({ requiredEmpty: ["classification"], available: all.filter((item) => item !== "classification"), tab: "booking" })).toBe("price");
    expect(defaultEditorItem({ requiredEmpty: ["sales"], available: all.filter((item) => item !== "sales"), tab: "booking" })).toBe("price");
    expect(defaultEditorItem({ requiredEmpty: [], available: ["title"], tab: "page" })).toBe("title");
  });
});
