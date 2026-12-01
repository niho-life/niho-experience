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

/** 次の1ページの結果。`found` はそのページに、探しているもの（返信待ち）があったか。 */
export interface MessagePage {
  next: string | null;
  found: boolean;
}

/**
 * 続きのページを順に読む（#869）。`stopWhenFound` は返信待ちの絞り込み用：見つかるか、続きが終わるか、`pages` ページに
 * なるまで読む（長く待たせている人ほど後ろのページにいるため、1ページで「いません」と言い切らない）。
 * 失敗したら止め（`ok: false`）、そこまで読んだ分は `read` が画面に足している。
 */
export async function readPages({ from, pages, stopWhenFound, read }: {
  from: string;
  pages: number;
  stopWhenFound: boolean;
  read: (cursor: string) => Promise<MessagePage | null>;
}): Promise<{ ok: boolean; next: string | null; pages: number }> {
  let cursor: string | null = from;
  let count = 0;
  while (cursor !== null && count < pages) {
    const page = await read(cursor);
    if (page === null) return { ok: false, next: cursor, pages: count };
    count += 1;
    cursor = page.next;
    if (stopWhenFound && page.found) break;
  }
  return { ok: true, next: cursor, pages: count };
}
