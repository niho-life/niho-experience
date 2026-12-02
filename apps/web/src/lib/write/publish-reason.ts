/**
 * 公開できなかった理由（#922）。サーバーだけが見る条件（本文の `[CONFIRM:]`、カテゴリーの停止、使えない写真、関連する体験の失効、
 * 紹介も段落も無い…）は、これまで「公開できませんでした。設定を確認してください。」の1行だけだった。サーバーが理由の語（`reason`）を
 * 公開の応答に足し（API のほかの項目は変えない）、画面はここの言葉で言って、直す欄へ行けるようにする。
 * このファイルは画面とサーバーの両方が読む（`server-only` ではない）。
 */
export type WritePublishReason = "script" | "title" | "heading" | "note" | "confirm" | "lead" | "figures" | "cover" | "photo" | "category" | "links";

/** 直す欄：編集画面の公開前チェックと同じ ID（`fixRequirement`）に、関連する体験を足したもの。 */
export type WritePublishField = "title" | "body" | "cover" | "category" | "description" | "links";

export const WRITE_PUBLISH_REASONS: Readonly<Record<WritePublishReason, { readonly field: WritePublishField; readonly message: (language: "en" | "ja") => string }>> = {
  script: { field: "title", message: (language) => language === "ja" ? "日本語の記事は、題名と本文に日本語が必要です。" : "英語の記事は、題名と本文を英語（ローマ字）で書いてください。" },
  title: { field: "title", message: () => "題名を入れてください（110文字まで）。" },
  heading: { field: "body", message: () => "本文に見出し（##）が1つ以上必要です。" },
  note: { field: "body", message: () => "本文の注記の開きと閉じが合っていません。本文を確かめてください。" },
  confirm: { field: "body", message: () => "題名・短い紹介・本文のどこかに、確認待ちの印 [CONFIRM: …] が残っています。消してから公開してください。" },
  lead: { field: "description", message: () => "短い紹介が空で、本文にも段落が無いため、検索に出る紹介文を作れません。短い紹介を書くか、本文に段落を足してください。" },
  figures: { field: "body", message: () => "本文の写真に、掲載の許諾かクレジットが足りないものがあります。本文の写真を確かめてください。" },
  cover: { field: "cover", message: () => "カバー写真を確かめてください。選び直すと、公開できることがあります。" },
  photo: { field: "cover", message: () => "選んだ写真が、今は使えなくなっています。カバー写真と本文の写真を選び直してください。" },
  category: { field: "category", message: () => "選んだカテゴリが、今は使えません。別のカテゴリを選んでください。" },
  links: { field: "links", message: () => "関連する体験のうち、今は紹介できないものがあります（公開が終わった、または権限が変わりました）。関連する体験を確かめてください。" },
};

export function isWritePublishReason(value: unknown): value is WritePublishReason {
  return typeof value === "string" && Object.hasOwn(WRITE_PUBLISH_REASONS, value);
}
