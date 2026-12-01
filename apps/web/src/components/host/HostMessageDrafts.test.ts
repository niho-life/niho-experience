import { describe, expect, it, vi } from "vitest";
import { createMessageDraftStore, EMPTY_MESSAGE_DRAFT, hasDraftText } from "./HostMessageDrafts";

const draft = (overrides: Partial<typeof EMPTY_MESSAGE_DRAFT> = {}) => ({ ...EMPTY_MESSAGE_DRAFT, ...overrides });

describe("返信の書きかけ（#842）", () => {
  it("会話ごとに書きかけを持ち、移って戻っても読める", () => {
    const store = createMessageDraftStore();
    store.write("th-1", draft({ japanese: "ご質問ありがとうございます。" }));
    store.write("th-2", draft({ japanese: "はい、大丈夫です。", english: "Yes, it is fine.", madeFrom: "はい、大丈夫です。", direct: true }));
    expect(store.read("th-1")?.japanese).toBe("ご質問ありがとうございます。");
    expect(store.read("th-2")).toMatchObject({ english: "Yes, it is fine.", madeFrom: "はい、大丈夫です。", direct: true });
    expect(store.read("th-3")).toBeNull();
    expect(store.has("th-1")).toBe(true);
    expect(store.has("th-3")).toBe(false);
  });

  it("文字が無い（空白だけの）ものは書きかけと数えず、持たない", () => {
    const store = createMessageDraftStore();
    store.write("th-1", draft({ japanese: "  \n " }));
    expect(store.read("th-1")).toBeNull();
    expect(store.hasAny()).toBe(false);
    store.write("th-1", draft({ japanese: "あ" }));
    expect(store.hasAny()).toBe(true);
    store.write("th-1", draft({ japanese: "" }));
    expect(store.read("th-1")).toBeNull();
    expect(store.hasAny()).toBe(false);
    expect(hasDraftText(draft({ english: "Hi" }))).toBe(true);
  });

  it("送れたら消え、ほかの会話の書きかけは残る。再送の印は同じ内容のまま残る", () => {
    const store = createMessageDraftStore();
    const attempt = { payload: "お待ちしています", commandId: "11111111-1111-4111-8111-111111111111" };
    store.write("th-1", draft({ japanese: "お待ちしています", attempt }));
    store.write("th-2", draft({ japanese: "別の会話" }));
    expect(store.read("th-1")?.attempt).toEqual(attempt);
    store.clear("th-1");
    expect(store.read("th-1")).toBeNull();
    expect(store.read("th-2")?.japanese).toBe("別の会話");
    expect(store.hasAny()).toBe(true);
    store.clear("th-2");
    expect(store.hasAny()).toBe(false);
  });

  it("送信中・失敗・完了を会話ごとに共有し、完了した下書きだけを消す", () => {
    const store = createMessageDraftStore();
    const attempt = { payload: "お待ちしています", commandId: "11111111-1111-4111-8111-111111111111" };
    store.write("th-1", draft({ japanese: "お待ちしています", attempt }));
    store.write("th-2", draft({ japanese: "別の会話" }));

    expect(store.beginSend("th-1", attempt)).toBe(true);
    expect(store.sendState("th-1")).toEqual({ status: "sending", attempt });
    expect(store.beginSend("th-1", attempt)).toBe(false);

    store.finishSend("th-1", attempt.commandId, "送信できませんでした");
    expect(store.sendState("th-1")).toEqual({ status: "failed", attempt, problem: "送信できませんでした" });
    expect(store.read("th-1")?.japanese).toBe("お待ちしています");

    expect(store.beginSend("th-1", attempt)).toBe(true);
    store.finishSend("th-1", attempt.commandId, null);
    expect(store.sendState("th-1")).toEqual({ status: "sent", attempt });
    expect(store.read("th-1")).toBeNull();
    expect(store.read("th-2")?.japanese).toBe("別の会話");

    store.write("th-1", draft({ japanese: "新しい返信" }));
    expect(store.sendState("th-1")).toEqual({ status: "idle" });
  });

  it("送れた数は成功のときだけ増え、会話ごとに数える（入力欄を作り直す印）", () => {
    const store = createMessageDraftStore();
    const first = { payload: "一つ目", commandId: "33333333-3333-4333-8333-333333333333" };
    const second = { payload: "二つ目", commandId: "44444444-4444-4444-8444-444444444444" };
    expect(store.sentCount("th-1")).toBe(0);
    store.write("th-1", draft({ japanese: "一つ目", attempt: first }));
    store.beginSend("th-1", first);
    expect(store.sentCount("th-1")).toBe(0);
    store.finishSend("th-1", first.commandId, "送れませんでした");
    expect(store.sentCount("th-1")).toBe(0);
    store.beginSend("th-1", first);
    store.finishSend("th-1", first.commandId, null);
    expect(store.sentCount("th-1")).toBe(1);
    expect(store.sentCount("th-2")).toBe(0);
    // 古い送信の結果は数えない。
    store.finishSend("th-1", first.commandId, null);
    expect(store.sentCount("th-1")).toBe(1);
    store.write("th-1", draft({ japanese: "二つ目", attempt: second }));
    store.beginSend("th-1", second);
    store.finishSend("th-1", second.commandId, null);
    expect(store.sentCount("th-1")).toBe(2);
  });

  it("送信中は再マウントされた入力欄からも下書きを変更・消去できない", () => {
    const store = createMessageDraftStore();
    const attempt = { payload: "送信する文", commandId: "22222222-2222-4222-8222-222222222222" };
    store.write("th-1", draft({ japanese: "送信する文", attempt }));
    store.beginSend("th-1", attempt);

    store.write("th-1", draft({ japanese: "別の文" }));
    store.clear("th-1");

    expect(store.sendState("th-1")).toEqual({ status: "sending", attempt });
    expect(store.read("th-1")?.japanese).toBe("送信する文");
  });

  it("変わったときだけ通知する（打鍵のたびに一覧を描き直さない）", () => {
    const store = createMessageDraftStore();
    const listener = vi.fn();
    const stop = store.subscribe(listener);
    store.write("th-1", draft({ japanese: "あ" }));
    store.write("th-1", draft({ japanese: "あ" }));
    expect(listener).toHaveBeenCalledTimes(1);
    store.write("th-1", draft({ japanese: "あい" }));
    expect(listener).toHaveBeenCalledTimes(2);
    store.clear("th-1");
    store.clear("th-1");
    expect(listener).toHaveBeenCalledTimes(3);
    stop();
    store.write("th-1", draft({ japanese: "う" }));
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it("メモリだけに持つ：localStorage・sessionStorage・URL に書かない", () => {
    const local = { setItem: vi.fn(), getItem: vi.fn(), removeItem: vi.fn() };
    const session = { setItem: vi.fn(), getItem: vi.fn(), removeItem: vi.fn() };
    vi.stubGlobal("localStorage", local);
    vi.stubGlobal("sessionStorage", session);
    vi.stubGlobal("history", { pushState: vi.fn(), replaceState: vi.fn() });
    try {
      const store = createMessageDraftStore();
      store.write("th-1", draft({ japanese: "個人情報を含む返事" }));
      store.clear("th-1");
      for (const storage of [local, session]) expect(storage.setItem).not.toHaveBeenCalled();
      expect((globalThis.history.pushState as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled();
      expect((globalThis.history.replaceState as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
