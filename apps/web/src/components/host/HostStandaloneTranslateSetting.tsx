"use client";

import { useState, useTransition } from "react";
import { saveStandaloneTranslationSetting } from "@/host/standalone-translation-actions";

export function HostStandaloneTranslateSetting({ providerId, initialEnabled }: { providerId: string; initialEnabled: boolean }) {
  const [enabled, setEnabled] = useState(initialEnabled);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; message: string } | null>(null);
  const [saving, startSaving] = useTransition();
  const descriptionId = "settings-standalone-translate-description";

  const change = (next: boolean) => {
    if (saving || next === enabled) return;
    setNotice(null);
    startSaving(async () => {
      const result = await saveStandaloneTranslationSetting({ providerId, enabled: next });
      if (!result.ok) {
        setNotice({ tone: "error", message: result.message });
        return;
      }
      setEnabled(result.enabled);
      setNotice({
        tone: "success",
        message: result.enabled
          ? "オンにしました。ホームに「通訳を開く」が出ます。"
          : "オフにしました。ホームの「通訳を開く」は消えます。",
      });
    });
  };

  return (
    <div className="flex min-h-[76px] items-center gap-4 px-2 py-3">
      <div className="min-w-0 flex-1">
        <p className="font-extrabold">予約なしで同時通訳を使う</p>
        <p id={descriptionId} className="text-[0.78125rem] leading-normal text-muted">
          2人のNIHOアプリをつないで、日英の対面通訳を始められます。オンにすると、ホームに「通訳を開く」が出ます。
        </p>
        <p role={notice?.tone === "error" ? "alert" : "status"} className={notice ? `mt-1 text-xs ${notice.tone === "error" ? "text-danger" : "text-ink-soft"}` : "sr-only"}>
          {notice?.message ?? ""}
        </p>
      </div>
      <input
        type="checkbox"
        role="switch"
        aria-label="予約なしで同時通訳を使う"
        aria-describedby={descriptionId}
        checked={enabled}
        disabled={saving}
        onChange={(event) => change(event.currentTarget.checked)}
        className="size-5 shrink-0 accent-moss disabled:opacity-60"
      />
    </div>
  );
}
