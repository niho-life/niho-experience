"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { languageButtonTarget } from "@/lib/locale-links";

/**
 * 言語を切り替えるボタン（#562）。日本語のページでは「EN」、英語のページでは「日本語」。同じページの相手の言語へ移り、
 * 相手が無いページではその言語のトップへ移る。日本語だけの体験のページでは出さない。ヘッダーには `pill`、フッターには `text`。
 */
export function LanguageButton({ counterparts, pairs = {}, variant = "pill" }: { counterparts: Readonly<Record<string, string>>; /** Articles with a counterpart (#928): full path to full path, both directions. */ pairs?: Readonly<Record<string, string>>; variant?: "pill" | "text" | "choices" }) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const target = languageButtonTarget(pathname, search, counterparts, pairs);
  if (!target) return null;
  const toEnglish = pathname === "/ja" || pathname.startsWith("/ja/");
  const label = toEnglish ? (variant === "pill" ? "EN" : "English") : "日本語";
  const link = <Link
    href={target}
    hrefLang={toEnglish ? "en" : "ja"}
    lang={toEnglish ? "en" : "ja"}
    aria-label={toEnglish ? "English" : "日本語"}
    className={variant === "pill"
      ? "relative inline-flex min-h-9 shrink-0 items-center rounded-full border border-line-strong px-2.5 py-1 whitespace-nowrap hover:bg-sand text-action-sm "+"after:absolute after:inset-x-0 after:-inset-y-1 after:content-['']"
      : "hover:underline"}
  >{label}</Link>;
  if (variant !== "choices") return link;
  const current = toEnglish ? <span lang="ja" aria-current="true">日本語</span> : <span lang="en" aria-current="true">English</span>;
  return <span className="inline-flex items-center gap-2">
    {toEnglish ? current : link}<span aria-hidden>/</span>{toEnglish ? link : current}
  </span>;
}
