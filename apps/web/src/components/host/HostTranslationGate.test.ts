import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HostTranslationProvider } from "./HostTranslationContext";
import { ReplyDraftFields, type ReplyDraftControl } from "./ReplyDraftFields";

const draft = (over: Partial<ReplyDraftControl> = {}): ReplyDraftControl => ({
  japanese: "ありがとうございます", english: "", madeFrom: null, ids: { japanese: "ja", english: "en" }, editing: false, drafting: false, error: "", stale: false, hasEnglish: false,
  setJapanese: () => {}, setEnglish: () => {}, makeEnglish: async () => {}, writeEnglish: () => {}, clear: () => {}, ...over,
} as ReplyDraftControl);
const props = { maxLength: 500, englishLabel: "届く英語", submitLabel: "送る", canSubmit: false };
const render = (available: boolean | null, over: Partial<ReplyDraftControl> = {}) => {
  const fields = createElement(ReplyDraftFields, { ...props, draft: draft(over) });
  return renderToStaticMarkup(available === null ? fields : createElement(HostTranslationProvider, { available, children: fields } as Parameters<typeof HostTranslationProvider>[0]));
};

describe("英訳が使えない設定では、英訳の操作を出さない（#912）", () => {
  it("使えるとき（と、コンソールの外）は、今のまま「英語にする」が出る", () => {
    for (const html of [render(true), render(null)]) {
      expect(html).toContain("英語にする");
      expect(html).toContain("英語を直接書く");
    }
    expect(render(true, { hasEnglish: true, english: "Thank you" })).toContain("英語を作り直す");
    expect(render(true, { stale: true, hasEnglish: true, english: "Thank you" })).toContain("日本語を変えました。英語を作り直してください");
  });

  it("使えないときは、「英語にする」「英語を作り直す」を出さず、英語は自分で書く道だけ残す", () => {
    const html = render(false);
    expect(html).not.toContain("英語にする");
    expect(html).not.toContain("英語を作り直す");
    expect(html).toContain("英語を直接書く");
    expect(render(false, { hasEnglish: true, english: "Thank you" })).not.toContain("英語を作り直す");
    expect(render(false, { hasEnglish: true, english: "Thank you" })).toContain("英語を直す");
  });

  it("使えないときの『日本語を変えました』は、作り直しではなく英語も直してもらう", () => {
    const html = render(false, { stale: true, hasEnglish: true, english: "Thank you" });
    expect(html).toContain("日本語を変えました。英語も直してください");
    expect(html).not.toContain("英語を作り直してください");
  });
});
