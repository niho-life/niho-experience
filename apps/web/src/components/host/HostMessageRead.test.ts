import { describe, expect, it } from "vitest";
import { readPages, threadToOpen, type MessagePage } from "./HostMessageRead";

const none = new Set<string>();

describe("開いた会話だけを既読にする（#842）", () => {
  it("何も選んでいないときは、どの会話も開かない（既読のAPIを呼ばない）", () => {
    expect(threadToOpen({ live: true, chosenId: null, loaded: none, requested: none })).toBeNull();
  });

  it("選んだ会話だけを、まだ読んでいなければ開く", () => {
    expect(threadToOpen({ live: true, chosenId: "th-3012", loaded: none, requested: none })).toBe("th-3012");
  });

  it("読み込み済み・要求済みの会話は、もう一度開かない", () => {
    expect(threadToOpen({ live: true, chosenId: "th-3012", loaded: new Set(["th-3012"]), requested: none })).toBeNull();
    expect(threadToOpen({ live: true, chosenId: "th-3012", loaded: none, requested: new Set(["th-3012"]) })).toBeNull();
  });

  it("見本の会話（実データではない）はサーバーへ送らない", () => {
    expect(threadToOpen({ live: false, chosenId: "th-3012", loaded: none, requested: none })).toBeNull();
  });
});

describe("返信待ちを探して続きを読む（#869）", () => {
  /** 1ページ目から順に返す読み手。`found` の印は、その番号のページ（0 始まり）にだけ付く。 */
  function reader(options: { total: number; foundAt?: number; failAt?: number }) {
    const calls: string[] = [];
    const read = async (cursor: string): Promise<MessagePage | null> => {
      calls.push(cursor);
      const index = Number(cursor);
      if (index === options.failAt) return null;
      return { next: index + 1 < options.total ? String(index + 1) : null, found: index === options.foundAt };
    };
    return { calls, read };
  }

  it("返信待ちが見つかったページで止める（その先は「続きを見る」に残す）", async () => {
    const { calls, read } = reader({ total: 10, foundAt: 2 });
    const result = await readPages({ from: "0", pages: 5, stopWhenFound: true, read });
    expect(calls).toEqual(["0", "1", "2"]);
    expect(result).toEqual({ ok: true, next: "3", pages: 3 });
  });

  it("見つからなくても、上限のページで止める（続きがあるまま。「いません」と言い切らない）", async () => {
    const { calls, read } = reader({ total: 20 });
    const result = await readPages({ from: "0", pages: 5, stopWhenFound: true, read });
    expect(calls).toHaveLength(5);
    expect(result).toEqual({ ok: true, next: "5", pages: 5 });
  });

  it("続きが終わったら、そこで止める（このときだけ「返信待ちはありません」と言える）", async () => {
    const { calls, read } = reader({ total: 2 });
    const result = await readPages({ from: "0", pages: 5, stopWhenFound: true, read });
    expect(calls).toEqual(["0", "1"]);
    expect(result).toEqual({ ok: true, next: null, pages: 2 });
  });

  it("「続きを見る」（探さない）は1ページだけ読む。見つかっても読む数は変わらない", async () => {
    const { calls, read } = reader({ total: 10, foundAt: 0 });
    expect(await readPages({ from: "0", pages: 1, stopWhenFound: false, read })).toEqual({ ok: true, next: "1", pages: 1 });
    expect(calls).toEqual(["0"]);
  });

  it("途中で読めなかったら止めて、失敗を返す（それまでに読んだページは残る）", async () => {
    const { calls, read } = reader({ total: 10, failAt: 2 });
    const result = await readPages({ from: "0", pages: 5, stopWhenFound: true, read });
    expect(calls).toEqual(["0", "1", "2"]);
    expect(result).toEqual({ ok: false, next: "2", pages: 2 });
  });
});
