import { INDEPENDENT_DISCLOSURE_TEXT } from "@/lib/sales-plan-facts";

/*
 * 販売者表示の最初の入力に添える説明（#891 7）。独立販売では、ホストが販売者で、入れた内容がそのまま体験のページに載る。
 * 何が載るかを、入れる前に言う。出どころは docs/provider-seller-disclosure.md。
 */
export const SELLER_FIRST_NOTE = {
  title: "独立販売では、あなたが販売者です",
  lines: [
    `次の情報が、体験のページの「特定商取引法に基づく表記」に載ります：${INDEPENDENT_DISCLOSURE_TEXT}。`,
    "この住所と電話番号は、体験のページに載ります。公開してよいものを入れてください。",
    "販売者名は、独立販売に同意したあと、変えられません（変えるときは NIHO へご連絡ください）。同意の前に、確かめてください。",
  ],
} as const;

/**
 * 最初の入力の販売者名の初期値：販売者としてすでに名前があるときはそれ、なければ登録した掲載名（書き換えられる）。
 * 掲載名は、ホストが登録のときに入れた名前。
 */
export function firstSellerName(input: { readonly registered: string; readonly listingName: string | null | undefined }): string {
  return input.registered !== "" ? input.registered : (input.listingName ?? "").trim();
}
