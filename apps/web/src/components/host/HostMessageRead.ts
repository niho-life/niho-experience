/**
 * 会話を開くと、サーバーはそれを既読にする（`openGuestQuestionThread`）。
 * だから「開く」のは、ホストが選んだ会話（URL の `?thread=` `?booking=`、または一覧の行の選択）だけ。
 * 何も選んでいない一覧を描いたときや、PC で右側が空のときに、先頭の会話を開いてはいけない（#842）。
 */
export function threadToOpen({ live, chosenId, loaded, requested }: {
  /** 実データ（DB）の会話か。見本の会話にはサーバーへ送るものが無い。 */
  live: boolean;
  /** ホストが選んだ会話の ID。選んでいなければ null。 */
  chosenId: string | null;
  loaded: ReadonlySet<string>;
  requested: ReadonlySet<string>;
}): string | null {
  if (!live || chosenId === null || loaded.has(chosenId) || requested.has(chosenId)) return null;
  return chosenId;
}
