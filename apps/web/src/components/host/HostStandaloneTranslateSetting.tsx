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
          ? "オンにしました。予約に「通訳」が出ます。"
          : "オフにしました。予約の「通訳」は消えます。",
      });
    });
  };

  return (
    <div className="flex min-h-[76px] items-center gap-4 px-2 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-body ">予約なしで同時通訳を使う</p>
        <p id={descriptionId} className="text-meta  text-muted">
          2人のNIHOアプリをつないで、日英の対面通訳を始められます。オンにすると、予約に「通訳」が出ます。
        </p>
        <p role={notice?.tone === "error" ? "alert" : "status"} className={["text-meta", (notice ? `mt-1  ${notice.tone === "error" ? "text-danger" : "text-muted"}` : "sr-only")].filter(Boolean).join(" ")}>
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
