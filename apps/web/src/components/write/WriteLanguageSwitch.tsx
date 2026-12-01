"use client";

import { HostSegmented } from "@/components/host/HostSegmented";
import { WRITE_LANGUAGE_NAMES, type WriteLanguage } from "@/lib/write/language";

/**
 * 記事を書く言語の切替（#927、モック 1・12）：「日本語｜English」。最初に公開するまで、いつでも替えられる（題・本文・写真の説明は
 * そのまま。カテゴリーの名・例文・文字の案内がその言語に変わる）。公開したあとは変えられないので、切替は出さず、言語の名前だけを出す。
 * 独立した部品：置き場所（題の上、など）は呼び手が決める。
 */
export function WriteLanguageSwitch({ language, locked, disabled = false, onChange }: {
  readonly language: WriteLanguage;
  /** 一度でも公開した。切替を出さない。 */
  readonly locked: boolean;
  readonly disabled?: boolean;
  readonly onChange: (language: WriteLanguage) => void;
}) {
  if (locked) {
    return <p className="write-language-switch write-language-fixed text-label" lang={language}><span className="sr-only">記事の言語：</span>{WRITE_LANGUAGE_NAMES[language]}</p>;
  }
  return <div className="write-language-switch">
    <HostSegmented
      label="記事を書く言語"
      current={language}
      disabled={disabled}
      items={(["ja", "en"] as const).map((key) => ({ key, label: WRITE_LANGUAGE_NAMES[key] }))}
      onSelect={(key) => { if (key === "ja" || key === "en") onChange(key); }}
    />
  </div>;
}
