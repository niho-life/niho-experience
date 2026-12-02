import { describe, expect, it } from "vitest";
import type { WriteGuide } from "./client-types";
import {
  counterpartButtonLabel, counterpartDialogWords, counterpartFailureCode, counterpartFailureWords, counterpartProgressWords,
  otherWriteLanguage, pairMark, pairSwitchItems, sourceChangedLine, type CounterpartFailureCode,
} from "./counterpart-words";

/** 日本語と英語の記事を対にする画面の言葉と項目（#928）。合成のデータだけ。 */
const guide = (patch: Partial<WriteGuide> = {}): WriteGuide => ({
  id: "ja-article", slug: "amenohi", subject: { kind: "WRITER" }, title: "雨の日の鎌倉", description: "", content: { markdown: "", language: "ja" }, draftProductLinks: [],
  status: "DRAFT", revision: 3, createdAtUtc: "2026-12-01T00:00:00.000Z", updatedAtUtc: "2026-12-01T00:00:00.000Z", ...patch,
}) as WriteGuide;
const pair = (patch: Partial<NonNullable<WriteGuide["pair"]>> = {}): NonNullable<WriteGuide["pair"]> => ({
  otherArticleId: "en-article", otherLanguage: "en", otherStatus: "PUBLISHED", otherTitle: "Rainy Kamakura", translatedFromOther: false, ...patch,
});

describe("もう一方を足す言葉", () => {
  it("ボタンは、まだ無い言語に「＋」。小さな画面は、言語ごとの言葉", () => {
    expect(otherWriteLanguage("ja")).toBe("en");
    expect(counterpartButtonLabel("ja")).toBe("English ＋");
    expect(counterpartButtonLabel("en")).toBe("日本語 ＋");
    const fromJapanese = counterpartDialogWords("ja");
    expect(fromJapanese.title).toBe("英語の記事を作る");
    expect(fromJapanese.lead).toBe("日本語の記事はそのまま残ります。英語の記事は、別に公開します。");
    expect(fromJapanese.translate).toEqual({ title: "日本語から下書きを作る", hint: "題・本文・写真の説明を訳します。確かめてから公開できます。" });
    expect(fromJapanese.empty.title).toBe("空から書く");
    const fromEnglish = counterpartDialogWords("en");
    expect(fromEnglish.title).toBe("日本語の記事を作る");
    expect(fromEnglish.lead).toBe("英語の記事はそのまま残ります。日本語の記事は、別に公開します。");
    expect(fromEnglish.translate.title).toBe("English から下書きを作る");
  });

  it("作っているあいだは、何をしているかと、数十秒かかることを言う", () => {
    expect(counterpartProgressWords.TRANSLATE.main).toBe("訳しています…");
    expect(counterpartProgressWords.TRANSLATE.hint).toContain("数十秒");
    expect(counterpartProgressWords.EMPTY.main).toBe("下書きを作っています…");
  });
});

describe("失敗の理由の言葉", () => {
  const codes: CounterpartFailureCode[] = ["translation_unavailable", "translation_unusable", "translation_too_long", "translation_refused", "media_storage_unavailable",
    "already_paired", "language_undeclared", "slug_taken", "conflict", "invalid_input", "unsaved", "network", "forbidden", "unauthenticated", "unknown"];

  it("どれにも言葉があり、何を作ったか（作っていない）を言う。結果が分からない通信の失敗だけは、作られている場合があると言う", () => {
    for (const code of codes) {
      const words = counterpartFailureWords(code);
      expect(words.message.length, code).toBeGreaterThan(10);
      if (code === "network") { expect(words.message).toContain("作られている場合があります"); expect(words.message).toContain("二つになることはありません"); }
      else if (code !== "already_paired") expect(words.message, code).toContain("何も作っていません");
    }
  });

  it("訳せない理由は、空から書く道を示し、押し直せるものと押し直しても同じものを分ける", () => {
    expect(counterpartFailureWords("translation_unusable")).toMatchObject({ retry: true, suggestEmpty: true });
    expect(counterpartFailureWords("translation_unavailable")).toMatchObject({ retry: true, suggestEmpty: true });
    expect(counterpartFailureWords("translation_too_long")).toMatchObject({ retry: false, suggestEmpty: true });
    expect(counterpartFailureWords("translation_refused")).toMatchObject({ retry: false, suggestEmpty: true });
    expect(counterpartFailureWords("media_storage_unavailable")).toMatchObject({ retry: true, suggestEmpty: false });
    expect(counterpartFailureWords("already_paired")).toMatchObject({ reload: true, retry: false });
    expect(counterpartFailureWords("unsaved").message).toContain("入力はこの画面に残っています");
  });

  it("サーバーの答えの語と状態から、失敗の種類を決める", () => {
    expect(counterpartFailureCode(503, "translation_unavailable")).toBe("translation_unavailable");
    expect(counterpartFailureCode(422, "translation_too_long")).toBe("translation_too_long");
    expect(counterpartFailureCode(409, "slug_taken")).toBe("slug_taken");
    expect(counterpartFailureCode(401, undefined)).toBe("unauthenticated");
    expect(counterpartFailureCode(403, "forbidden")).toBe("forbidden");
    expect(counterpartFailureCode(0, undefined)).toBe("network");
    expect(counterpartFailureCode(500, "something_else")).toBe("unknown");
    expect(counterpartFailureCode(503, 42)).toBe("unknown");
  });
});

describe("対の切替の項目", () => {
  it("対が無ければ無い。あれば、いつも「日本語｜English」の順で、いまの記事には行き先が無く、相手にはその書く画面と状態がある", () => {
    expect(pairSwitchItems(guide())).toBeNull();
    const japanese = pairSwitchItems(guide({ pair: pair(), status: "DRAFT" }))!;
    expect(japanese.map((item) => [item.language, item.name, item.status, item.current, item.href])).toEqual([
      ["ja", "日本語", "下書き", true, undefined], ["en", "English", "公開中", false, "/write/en-article"],
    ]);
    // From the English article the order is the same.
    const english = pairSwitchItems(guide({ id: "en-article", content: { markdown: "", language: "en" }, status: "PUBLISHED", pair: pair({ otherArticleId: "ja-article", otherLanguage: "ja", otherStatus: "STOPPED" }) }))!;
    expect(english.map((item) => [item.language, item.status, item.current, item.href])).toEqual([["ja", "停止中", false, "/write/ja-article"], ["en", "公開中", true, undefined]]);
    expect(pairSwitchItems(guide({ pair: pair({ otherStatus: "OPS_STOPPED" }) }))![1]!.status).toBe("運営により停止");
    expect(pairSwitchItems(guide({ pair: pair({ otherArticleId: "a/b" }) }))![1]!.href).toBe("/write/a%2Fb");
  });
});

describe("元がその後に直された、1行", () => {
  it("訳した記事で、元が直されていれば「日本語が変わりました（○月○日）」と元の記事への道。訳していない・直されていないときは何も出さない", () => {
    const changed = sourceChangedLine(guide({ id: "en-article", content: { markdown: "", language: "en" }, pair: pair({ otherArticleId: "ja-article", otherLanguage: "ja", translatedFromOther: true, sourceChangedAtUtc: "2026-12-02T01:00:00.000Z" }) }));
    expect(changed).toEqual({ text: "日本語が変わりました（12月2日）", href: "/write/ja-article", language: "ja" });
    // The date is in Japan: a change at 23:30 UTC on the 1st is the 2nd there.
    expect(sourceChangedLine(guide({ pair: pair({ otherLanguage: "ja", translatedFromOther: true, sourceChangedAtUtc: "2026-12-01T23:30:00.000Z" }) }))!.text).toBe("日本語が変わりました（12月2日）");
    expect(sourceChangedLine(guide({ pair: pair({ otherLanguage: "en", translatedFromOther: true, sourceChangedAtUtc: "2026-11-27T05:00:00.000Z" }) }))!.text).toBe("英語が変わりました（11月27日）");
    expect(sourceChangedLine(guide({ pair: pair({ translatedFromOther: true }) }))).toBeNull();
    expect(sourceChangedLine(guide({ pair: pair({ translatedFromOther: false, sourceChangedAtUtc: "2026-12-02T01:00:00.000Z" }) }))).toBeNull();
    expect(sourceChangedLine(guide())).toBeNull();
    expect(sourceChangedLine(guide({ pair: pair({ translatedFromOther: true, sourceChangedAtUtc: "not a date" }) }))!.text).toBe("英語が変わりました");
  });

  it("一覧の印は、対の相手の言語。対が無ければ無い", () => {
    expect(pairMark(guide({ pair: pair() }))).toEqual({ language: "en", name: "English" });
    expect(pairMark(guide({ pair: pair({ otherLanguage: "ja" }) }))).toEqual({ language: "ja", name: "日本語" });
    expect(pairMark(guide())).toBeNull();
  });
});
