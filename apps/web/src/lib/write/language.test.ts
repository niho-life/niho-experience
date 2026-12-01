import { describe, expect, it } from "vitest";
import { DEFAULT_WRITE_LANGUAGE, guideLanguage, languageMark, lastWrittenLanguage, writeCategoryLabel, writeLanguageLocked } from "./language";

const host = { kind: "PROVIDER", providerId: "provider-a" } as const;
const other = { kind: "PROVIDER", providerId: "provider-b" } as const;
const writer = { kind: "WRITER" } as const;
const article = (subject: typeof host | typeof other | typeof writer, language: "en" | "ja" | undefined, updatedAtUtc: string) => ({
  subject, updatedAtUtc, content: { markdown: "", ...(language === undefined ? {} : { language }) },
});

describe("記事を書く言語（#927）", () => {
  it("書いたことの無い持ち主のはじめの言語は日本語", () => {
    expect(DEFAULT_WRITE_LANGUAGE).toBe("ja");
    expect(lastWrittenLanguage([], host)).toBe("ja");
    expect(lastWrittenLanguage([article(other, "en", "2026-12-01T00:00:00.000Z")], host)).toBe("ja");
  });

  it("この持ち主が直前に書いた記事の言語（最後に更新したもの。一覧の並びには頼らない）", () => {
    const articles = [
      article(host, "ja", "2026-11-01T00:00:00.000Z"),
      article(host, "en", "2026-12-01T00:00:00.000Z"),
      article(other, "ja", "2026-12-02T00:00:00.000Z"),
      article(writer, "ja", "2026-12-02T00:00:00.000Z"),
    ];
    expect(lastWrittenLanguage(articles, host)).toBe("en");
    expect(lastWrittenLanguage([...articles].reverse(), host)).toBe("en");
    expect(lastWrittenLanguage(articles, other)).toBe("ja");
    expect(lastWrittenLanguage([article(writer, "en", "2026-12-01T00:00:00.000Z"), ...articles.slice(0, 1)], writer)).toBe("en");
  });

  it("言語を宣言していない保存済みの記事は英語", () => {
    expect(guideLanguage({ content: { markdown: "" } })).toBe("en");
    expect(lastWrittenLanguage([article(host, undefined, "2026-12-01T00:00:00.000Z")], host)).toBe("en");
  });

  it("一度でも公開した記事は変えられない（下書きのあいだだけ変えられる）", () => {
    expect(writeLanguageLocked({ status: "DRAFT" })).toBe(false);
    for (const status of ["PUBLISHED", "STOPPED", "OPS_STOPPED"] as const) expect(writeLanguageLocked({ status })).toBe(true);
  });

  it("対訳記事になった後は、下書きでも言語を変えられない", () => {
    expect(writeLanguageLocked({ status: "DRAFT", pair: { otherArticleId: "other", otherLanguage: "en", otherStatus: "DRAFT", otherTitle: "Other", translatedFromOther: false } })).toBe(true);
  });

  it("カテゴリーの名は、記事の言語のもの", () => {
    const category = { labelJa: "暮らし", labelEn: "Local life" };
    expect(writeCategoryLabel(category, "ja")).toBe("暮らし");
    expect(writeCategoryLabel(category, "en")).toBe("Local life");
  });

  it("一覧の印は、言語の名前をその言語で", () => {
    expect(languageMark({ content: { markdown: "", language: "ja" } })).toEqual({ language: "ja", name: "日本語" });
    expect(languageMark({ content: { markdown: "", language: "en" } })).toEqual({ language: "en", name: "English" });
    expect(languageMark({ content: { markdown: "" } })).toEqual({ language: "en", name: "English" });
  });
});
