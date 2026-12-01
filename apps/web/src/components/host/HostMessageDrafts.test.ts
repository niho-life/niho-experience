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
