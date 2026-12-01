import { describe, expect, it } from "vitest";
import { threadToOpen } from "./HostMessageRead";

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
