import { describe, expect, it } from "vitest";
import { fitToolTop, nextToolIndex, writeToolKind, type WriteToolInput } from "./write-tools";

const input = (over: Partial<WriteToolInput> = {}): WriteToolInput => ({
  disabled: false, narrow: false, selection: "text", empty: true, nodeName: null, ancestors: [], emptyTopParagraph: false, ...over,
});

describe("本文の道具が出る所（#925）", () => {
  it("空の行（いちばん外側の段落）は「＋」。文字のある行では出さない", () => {
    expect(writeToolKind(input({ emptyTopParagraph: true }))).toBe("plus");
    expect(writeToolKind(input())).toBeNull();
    // リスト・囲みの中の空の行には、「＋」を出さない（入れられない所）
    expect(writeToolKind(input({ emptyTopParagraph: false, ancestors: ["listItem", "bulletList"] }))).toBeNull();
  });

  it("文字を選んでいるときは、文字の道具。「＋」は出ない", () => {
    expect(writeToolKind(input({ empty: false }))).toBe("selection");
    expect(writeToolKind(input({ empty: false, emptyTopParagraph: true }))).toBe("selection");
  });

  it("写真を選んでいるときは、写真の道具。文の中の確認の印を選んだら、文字の道具（直す・はずす）", () => {
    expect(writeToolKind(input({ selection: "node", empty: false, nodeName: "guideFigure" }))).toBe("figure");
    expect(writeToolKind(input({ selection: "node", empty: false, nodeName: "guideConfirm" }))).toBe("selection");
  });

  it("表の中は、表の道具だけ（文字を選んでいても、文字の道具は出さない）", () => {
    expect(writeToolKind(input({ ancestors: ["tableCell", "tableRow", "table"] }))).toBe("table");
    expect(writeToolKind(input({ empty: false, ancestors: ["tableHeader", "tableRow", "table"] }))).toBe("table");
    expect(writeToolKind(input({ selection: "node", empty: false, nodeName: "table" }))).toBe("table");
  });

  it("狭い画面は、「＋」と文字の道具を出さない（下の1行にある）。写真と表の道具は、その場に出る", () => {
    expect(writeToolKind(input({ narrow: true, emptyTopParagraph: true }))).toBeNull();
    expect(writeToolKind(input({ narrow: true, empty: false }))).toBeNull();
    expect(writeToolKind(input({ narrow: true, selection: "node", empty: false, nodeName: "guideConfirm" }))).toBeNull();
    expect(writeToolKind(input({ narrow: true, selection: "node", empty: false, nodeName: "guideFigure" }))).toBe("figure");
    expect(writeToolKind(input({ narrow: true, ancestors: ["tableCell", "tableRow", "table"] }))).toBe("table");
  });

  it("編集できないとき（保存の最中・競合）は、何も出さない", () => {
    expect(writeToolKind(input({ disabled: true, emptyTopParagraph: true }))).toBeNull();
    expect(writeToolKind(input({ disabled: true, selection: "node", empty: false, nodeName: "guideFigure" }))).toBeNull();
  });
});

describe("道具の中を、矢印で動く", () => {
  const enabled = [true, false, true, true];
  it("左右の矢印で、押せるボタンだけを回る", () => {
    expect(nextToolIndex("ArrowRight", 0, enabled)).toBe(2);
    expect(nextToolIndex("ArrowRight", 3, enabled)).toBe(0);
    expect(nextToolIndex("ArrowLeft", 0, enabled)).toBe(3);
    expect(nextToolIndex("ArrowLeft", 2, enabled)).toBe(0);
  });
  it("Home・End は、端の押せるボタンへ。矢印以外のキーは動かさない", () => {
    expect(nextToolIndex("Home", 3, [false, true, true])).toBe(1);
    expect(nextToolIndex("End", 0, [true, true, false])).toBe(1);
    expect(nextToolIndex("a", 0, enabled)).toBeNull();
    expect(nextToolIndex("ArrowRight", 0, [false, false])).toBeNull();
    expect(nextToolIndex("ArrowRight", 0, [])).toBeNull();
  });
});

describe("道具を、見えている範囲に収める（縦に長い表・写真）", () => {
  const view = { visibleTop: 68, visibleBottom: 640, toolHeight: 52 };
  it("選んだ所の上に収まれば、その上。収まらなければ、その下", () => {
    expect(fitToolTop({ ...view, anchorTop: 300, anchorBottom: 340 })).toBe(240);
    expect(fitToolTop({ ...view, anchorTop: 90, anchorBottom: 130 })).toBe(138);
  });
  it("選んだ所が画面より大きくても、見えている範囲に残る（上が画面の外・下も画面の外）", () => {
    // 表の上が行の下より上、下が画面の下より下：上にも下にも収まらない
    expect(fitToolTop({ ...view, anchorTop: -400, anchorBottom: 1400 })).toBe(588);
    // 下に置くと画面の下を超えるときは、下の端まで戻す
    expect(fitToolTop({ ...view, anchorTop: 80, anchorBottom: 630 })).toBe(588);
    // 上が画面の外で、下が見えているとき
    expect(fitToolTop({ ...view, anchorTop: -200, anchorBottom: 300 })).toBe(308);
  });
  it("見えている範囲が道具より小さいときは、上の端に置く", () => {
    expect(fitToolTop({ visibleTop: 68, visibleBottom: 100, toolHeight: 52, anchorTop: 500, anchorBottom: 600 })).toBe(68);
  });
});
