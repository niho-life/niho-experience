/**
 * 本文の道具が、いまどこに出るか（#925）。道具の帯は常には出さず、選んだ所に合わせて1つだけ出す。
 * - 写真を選んでいる：写真の道具（入れ替える・説明・上へ・下へ・はずす）
 * - 表の中：表の道具だけ（文字の道具は出さない）
 * - 文字（や、文の中の確認の印）を選んでいる：文字の道具（太字・斜体・リンク・見出し…）
 * - 空の行（いちばん外側の段落）：左の「＋」
 * 狭い画面（スマホ）では、「＋」と文字の道具は出さず、下の1行に道具を置く（写真と表の道具は、その場に出る）。
 */
export type WriteToolKind = "plus" | "selection" | "table" | "figure";

export type WriteToolInput = {
  /** 編集できないとき（保存の最中・競合）は、何も出さない。 */
  readonly disabled: boolean;
  readonly narrow: boolean;
  /** 選んでいる物：文字（`text`）、1つの部品（`node`、写真など）、そのほか。 */
  readonly selection: "text" | "node" | "other";
  readonly empty: boolean;
  /** `node` のとき、その部品の名前。 */
  readonly nodeName: string | null;
  /** 選んでいる所の、外側の部品の名前（内側から外側へ）。 */
  readonly ancestors: readonly string[];
  /** 選んでいる所が、いちばん外側の空の段落か。 */
  readonly emptyTopParagraph: boolean;
};

const TABLE_PARTS = new Set(["table", "tableRow", "tableCell", "tableHeader"]);

export function writeToolKind(input: WriteToolInput): WriteToolKind | null {
  if (input.disabled) return null;
  if (input.selection === "node" && input.nodeName === "guideFigure") return "figure";
  // 確認の印は、文の中の1つの部品。押して選ぶと、文字の道具（確認の印）が出て、直す・はずすができる
  if (input.selection === "node" && input.nodeName === "guideConfirm") return input.narrow ? null : "selection";
  if (input.ancestors.some((name) => TABLE_PARTS.has(name)) || (input.selection === "node" && input.nodeName === "table")) return "table";
  if (input.narrow) return null;
  if (input.selection === "text" && !input.empty) return "selection";
  if (input.selection === "text" && input.empty && input.emptyTopParagraph) return "plus";
  return null;
}

/** 道具の中を、左右の矢印で動く（`Home`・`End` で端へ）。押せないボタンは飛ばす。 */
export function nextToolIndex(key: string, current: number, enabled: readonly boolean[]): number | null {
  const count = enabled.length;
  if (!count) return null;
  const step = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0;
  if (key === "Home" || key === "End") {
    const order = key === "Home" ? [...enabled.keys()] : [...enabled.keys()].reverse();
    return order.find((index) => enabled[index]) ?? null;
  }
  if (!step) return null;
  for (let offset = 1; offset <= count; offset++) {
    const index = (current + step * offset + count * offset) % count;
    if (enabled[index]) return index;
  }
  return null;
}

/**
 * 道具の上端（画面の座標）。選んだ所の上に置き、上に収まらなければ下に置き、最後に、見えている範囲（上の行の下〜下の端。スマホは下の1行・
 * キーボードの上）に収める。選んだ所が画面より大きい（縦に長い表・写真）ときも、道具は見えている範囲に残る。
 */
export function fitToolTop({ anchorTop, anchorBottom, toolHeight, visibleTop, visibleBottom, gap = 8 }: {
  readonly anchorTop: number;
  readonly anchorBottom: number;
  readonly toolHeight: number;
  readonly visibleTop: number;
  readonly visibleBottom: number;
  readonly gap?: number;
}): number {
  const above = anchorTop - toolHeight - gap;
  const wanted = above >= visibleTop ? above : anchorBottom + gap;
  return Math.max(visibleTop, Math.min(wanted, visibleBottom - toolHeight));
}
