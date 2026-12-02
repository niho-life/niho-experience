"use client";

import { useRouter } from "next/navigation";
import { useId } from "react";

/**
 * 分析タブ（#946）の体験の選択：すべての体験か、1つの体験。選ぶとその表示へ移る（期間はそのまま）。
 * 選択肢ごとの行き先はサーバーが作る（`?experience=`）。
 */
export function HostAnalyticsExperienceSelect({ current, options }: { current: string; options: readonly { key: string; label: string; href: string }[] }) {
  const router = useRouter();
  const id = useId();
  return (
    <span className="flex min-w-0 items-center gap-2 max-md:w-full">
      <label htmlFor={id} className="text-meta shrink-0 text-muted">体験</label>
      <select
        id={id}
        value={current}
        onChange={(event) => {
          const target = options.find((option) => option.key === event.currentTarget.value);
          if (target) router.push(target.href);
        }}
        className="text-body block min-h-11 w-full min-w-0 flex-1 truncate rounded-[10px] border border-line-strong bg-canvas px-3 text-ink md:w-[300px] md:flex-none"
      >
        {options.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
      </select>
    </span>
  );
}
