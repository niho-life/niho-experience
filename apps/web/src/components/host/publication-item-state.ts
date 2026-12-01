/*
 * 項目の一覧の小さな札（#841）。公開に必要で、まだ入っていない項目は「未入力」、入っているが確認が要る項目は「確認」と、文字で出す。
 * 色や点だけで伝えない（HCD 決めごと10）。何が必要かはサーバーが返した公開条件で決まり、ここは言葉だけを選ぶ。
 */

export type ItemFlag = "empty" | "check";

export const ITEM_FLAG_LABEL: Readonly<Record<ItemFlag, string>> = { empty: "未入力", check: "確認" };

/**
 * - 公開に必要で、値が無い → 未入力
 * - 公開に必要だが値はある（形式が合わない・同意が古い・アドレスが使われているなど）→ 確認
 * - 値はあるが、もう一方の言語が先に変わった（言語のずれ）→ 確認
 */
export function itemFlag(input: { readonly required: boolean; readonly empty: boolean; readonly languageBehind?: boolean }): ItemFlag | null {
  if (input.required && input.empty) return "empty";
  if (input.required || input.languageBehind === true) return "check";
  return null;
}
