import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { WriteGuide } from "@/lib/write/client-types";

vi.mock("next/link", () => ({ default: ({ href, children, className, ...rest }: { href: string; children: unknown; className?: string }) => createElement("a", { href, className, ...rest }, children as string) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, refresh: () => undefined }) }));

import { WriteCounterpartBody, WriteCounterpartDialog, type CounterpartStage } from "./WriteCounterpartDialog";
import { WriteLanguageBar } from "./WriteLanguageBar";

/** 言語の切替の周り（#928、モック 7）。合成のデータだけ。 */
const guide = (patch: Partial<WriteGuide> = {}): WriteGuide => ({
  id: "ja-article", slug: "amenohi", subject: { kind: "WRITER" }, title: "雨の日の鎌倉", description: "", content: { markdown: "", language: "ja" }, draftProductLinks: [],
  status: "DRAFT", revision: 3, createdAtUtc: "2026-12-01T00:00:00.000Z", updatedAtUtc: "2026-12-01T00:00:00.000Z", ...patch,
}) as WriteGuide;
const pair = (patch: Partial<NonNullable<WriteGuide["pair"]>> = {}) => ({ otherArticleId: "en-article", otherLanguage: "en" as const, otherStatus: "PUBLISHED" as const, otherTitle: "Rainy Kamakura", translatedFromOther: false, ...patch });
const render = (patch: Partial<Parameters<typeof WriteLanguageBar>[0]> = {}) => renderToStaticMarkup(createElement(WriteLanguageBar, {
  guide: guide(), language: "ja", locked: false, onChange: () => undefined, canCreate: true, translationAvailable: true, beforeCreate: async () => true, onNavigate: () => undefined, ...patch,
}));

describe("対が無いとき：切替の横に、まだ無い言語の「＋」", () => {
  it("下書きは「日本語｜English」と、その横の「English ＋」。英語の記事には「日本語 ＋」", () => {
    const html = render();
    expect(html).toContain('aria-label="記事を書く言語"');
    expect(html).toContain(">English ＋</button>");
    expect(html).toContain('aria-haspopup="dialog"');
    expect(render({ guide: guide({ content: { markdown: "", language: "en" } }), language: "en" })).toContain(">日本語 ＋</button>");
  });

  it("公開したあと（言語を替えられない）も、言語の名前の横に「＋」。保存していない・保存できない記事には出さない", () => {
    const published = render({ guide: guide({ status: "PUBLISHED" }), locked: true });
    expect(published).toContain("記事の言語：");
    expect(published).toContain(">English ＋</button>");
    expect(render({ canCreate: false })).not.toContain("＋");
    expect(render({ disabled: true })).toMatch(/<button[^>]*disabled=""[^>]*>English ＋/);
  });
});

describe("対があるとき：2つの記事を行き来する", () => {
  it("「日本語｜English」の順に、それぞれの書く画面へ。いまの記事は現在地、相手には状態を添える", () => {
    const html = render({ guide: guide({ pair: pair() }) });
    expect(html).toContain('aria-label="記事の言語（日本語と英語の記事を行き来する）"');
    expect(html).not.toContain("＋");
    expect(html).not.toContain("<button");
    expect(html.indexOf("日本語")).toBeLessThan(html.indexOf("English"));
    expect(html).toMatch(/<span[^>]*aria-current="page"[^>]*><span lang="ja">日本語<\/span><small[^>]*>下書き<\/small>/);
    expect(html).toMatch(/<a href="\/write\/en-article"[^>]*hrefLang="en"[^>]*><span lang="en">English<\/span><small[^>]*>公開中<\/small>/);
    // From the English article: the same order, the Japanese one is the link.
    const english = render({ guide: guide({ id: "en-article", content: { markdown: "", language: "en" }, status: "PUBLISHED", pair: pair({ otherArticleId: "ja-article", otherLanguage: "ja", otherStatus: "STOPPED" }) }), language: "en" });
    expect(english.indexOf("日本語")).toBeLessThan(english.indexOf("English"));
    expect(english).toMatch(/<a href="\/write\/ja-article"[^>]*><span lang="ja">日本語<\/span><small[^>]*>停止中<\/small>/);
  });

  it("保存中などは、相手へ行けない（選びは見せたまま）", () => {
    const html = render({ guide: guide({ pair: pair() }), disabled: true });
    expect(html).not.toContain("<a ");
    expect(html).toContain('aria-disabled="true"');
  });

  it("訳した記事で元が直されていれば1行（押すと元の記事を新しいタブで開く）。そうでなければ出さない", () => {
    const translated = guide({ id: "en-article", content: { markdown: "", language: "en" }, pair: pair({ otherArticleId: "ja-article", otherLanguage: "ja", translatedFromOther: true, sourceChangedAtUtc: "2026-12-02T01:00:00.000Z" }) });
    const html = render({ guide: translated, language: "en" });
    expect(html).toContain("日本語が変わりました（12月2日）");
    expect(html).toMatch(/<a class="write-source-changed" href="\/write\/ja-article" target="_blank" rel="noreferrer">/);
    expect(html).toContain("元の記事を新しいタブで開く");
    expect(render({ guide: guide({ pair: pair({ translatedFromOther: true }) }) })).not.toContain("が変わりました");
    expect(render({ guide: guide({ pair: pair() }) })).not.toContain("write-source-changed");
  });
});

describe("もう一方を作る小さな画面", () => {
  const dialog = (props: Partial<Parameters<typeof WriteCounterpartDialog>[0]> = {}) => renderToStaticMarkup(createElement(WriteCounterpartDialog, {
    language: "ja", translationAvailable: true, sourceId: "ja-article", beforeCreate: async () => true, attempt: { current: null }, onClose: () => undefined, ...props,
  }));

  it("訳せる設定では「〇〇から下書きを作る」と「空から書く」。訳せない設定では「空から書く」だけ", () => {
    const html = dialog();
    expect(html).toContain("英語の記事を作る");
    expect(html).toContain("日本語の記事はそのまま残ります。英語の記事は、別に公開します。");
    expect(html).toContain("日本語から下書きを作る");
    expect(html).toContain("題・本文・写真の説明を訳します。確かめてから公開できます。");
    expect(html).toContain("空から書く");
    expect(html.match(/class="write-counterpart-row"/g)).toHaveLength(2);
    const noTranslation = dialog({ translationAvailable: false });
    expect(noTranslation).not.toContain("から下書きを作る");
    expect(noTranslation).not.toContain("訳します");
    expect(noTranslation.match(/class="write-counterpart-row"/g)).toHaveLength(1);
    expect(dialog({ language: "en" })).toContain("English から下書きを作る");
  });

  it("モーダルの dialog で、名前と説明を持ち、やめるを押せる", () => {
    const html = dialog();
    expect(html).toContain("<dialog");
    expect(html).toMatch(/aria-labelledby="[^"]+-title"/);
    expect(html).toMatch(/aria-describedby="[^"]+-body"/);
    expect(html).toContain(">やめる</button>");
    expect(html).not.toContain("aria-busy");
  });
});

describe("もう一方を作る小さな画面の段階", () => {
  const body = (stage: CounterpartStage, props: { slow?: boolean; translationAvailable?: boolean } = {}) => renderToStaticMarkup(createElement(WriteCounterpartBody, {
    language: "ja", translationAvailable: props.translationAvailable ?? true, stage, slow: props.slow ?? false, titleId: "t", bodyId: "b", onRun: () => undefined, onReload: () => undefined,
  }));

  it("訳しているあいだは、進んでいること・数十秒かかること・元の記事はそのままであることを言い、選びは隠す", () => {
    const html = body({ kind: "working", mode: "TRANSLATE" });
    expect(html).toContain("訳しています…");
    expect(html).toContain("数十秒かかることがあります");
    expect(html).toContain("元の記事はそのまま残ります");
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).not.toContain("write-counterpart-row");
    expect(html).not.toContain("1分ほど");
    expect(body({ kind: "working", mode: "TRANSLATE" }, { slow: true })).toContain("長い記事は、1分ほどかかります。");
    expect(body({ kind: "working", mode: "EMPTY" })).toContain("下書きを作っています…");
    expect(body({ kind: "opening" })).toContain("できました。開いています…");
  });

  it("失敗は、理由の言葉と、押し直せるときだけ「もう一度試す」。訳せないときは「空から書く」も並ぶ", () => {
    const unusable = body({ kind: "failed", mode: "TRANSLATE", code: "translation_unusable" });
    expect(unusable).toContain('role="alert"');
    expect(unusable).toContain("うまく訳せませんでした");
    expect(unusable).toContain("何も作っていません");
    expect(unusable).toContain("もう一度試す");
    expect(unusable).toContain("空から書く");
    const tooLong = body({ kind: "failed", mode: "TRANSLATE", code: "translation_too_long" });
    expect(tooLong).toContain("記事が長くて、一度には訳せません");
    expect(tooLong).not.toContain("もう一度試す");
    expect(tooLong).toContain("空から書く");
    expect(body({ kind: "failed", mode: "EMPTY", code: "already_paired" })).toContain("画面を開き直す");
    // Lost answer: it may have been made; pressing again is the same article.
    const lost = body({ kind: "failed", mode: "TRANSLATE", code: "network" });
    expect(lost).toContain("作られている場合があります");
    expect(lost).toContain("もう一度試す");
  });
});

