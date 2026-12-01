import { describe, expect, it } from "vitest";
import { leavesThisTab, type WriteClickLike } from "./write-navigation";

type FakeAnchor = { getAttribute(name: string): string | null; hasAttribute(name: string): boolean; target: string };
const anchor = (href: string, extra: { target?: string; download?: boolean } = {}): FakeAnchor => ({
  getAttribute: (name) => name === "href" ? href : null,
  hasAttribute: (name) => name === "download" && extra.download === true,
  target: extra.target ?? "",
});
/** What `event.target.closest()` finds for a click on the thing: its own link, or its own submit button. */
const clickOn = (found: { anchor?: FakeAnchor; submit?: boolean }, keys: Partial<Pick<WriteClickLike, "metaKey" | "ctrlKey" | "shiftKey" | "altKey">> = {}): WriteClickLike => ({
  target: { closest: (selector: string) => selector === "a[href]" ? (found.anchor ?? null) : selector === "button[type='submit']" && found.submit ? {} : null } as unknown as EventTarget,
  metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...keys,
});

describe("未保存で離れる確認の対象（ヘッダー・ログアウト・‹ 記事、#845）", () => {
  it("同じタブで開く内部リンクと、ログアウトなどの送信ボタンは確認する", () => {
    expect(leavesThisTab(clickOn({ anchor: anchor("/host/home?providerId=hst_1") }))).toBe(true);
    expect(leavesThisTab(clickOn({ anchor: anchor("/write") }))).toBe(true);
    expect(leavesThisTab(clickOn({ anchor: anchor("/write/00000000-0000-4000-8000-000000000480") }))).toBe(true);
    expect(leavesThisTab(clickOn({ submit: true }))).toBe(true);
  });

  it("別タブ・ダウンロード・修飾キー・外部のリンクは、この画面に残るので確認しない", () => {
    expect(leavesThisTab(clickOn({ anchor: anchor("/guides/slow", { target: "_blank" }) }))).toBe(false);
    expect(leavesThisTab(clickOn({ anchor: anchor("/file.csv", { download: true }) }))).toBe(false);
    for (const key of ["metaKey", "ctrlKey", "shiftKey", "altKey"] as const) {
      expect(leavesThisTab(clickOn({ anchor: anchor("/host/home") }, { [key]: true })), key).toBe(false);
    }
    expect(leavesThisTab(clickOn({ anchor: anchor("//example.invalid/x") }))).toBe(false);
    expect(leavesThisTab(clickOn({ anchor: anchor("https://niho.example/app") }))).toBe(false);
    expect(leavesThisTab(clickOn({ anchor: anchor("mailto:info@niho.life") }))).toBe(false);
    expect(leavesThisTab(clickOn({ anchor: anchor("#main") }))).toBe(false);
  });

  it("リンクでも送信ボタンでもない所と、要素でない対象は確認しない", () => {
    expect(leavesThisTab(clickOn({}))).toBe(false);
    expect(leavesThisTab({ target: null, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false })).toBe(false);
  });
});
