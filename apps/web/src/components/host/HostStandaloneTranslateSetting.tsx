"use client";

import { useState, useTransition } from "react";
import { saveStandaloneTranslationSetting } from "@/host/standalone-translation-actions";
import { HostSwitch } from "./HostSwitch";

const LABEL = "予約なしで同時通訳を使う";

/** 同時通訳 (設定): one row, the switch on the right. It saves at once; the result is said under the row, and a failure keeps the old position. */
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
    <div className="border-y border-line">
      <div className="flex min-h-[72px] items-center gap-5 py-4">
        <div className="min-w-0 flex-1">
          <p className="text-label">{LABEL}</p>
          <p id={descriptionId} className="text-meta text-muted">
            2人のNIHOアプリをつないで、日英の対面通訳を始められます。オンにすると、予約に「通訳」が出ます。
          </p>
        </div>
        <HostSwitch id="settings-standalone-translate" aria-label={LABEL} aria-describedby={descriptionId} checked={enabled} disabled={saving} onChange={change} />
      </div>
      <p role={notice?.tone === "error" ? "alert" : "status"} className={["text-meta", (notice ? `pb-4 ${notice.tone === "error" ? "text-danger" : "text-muted"}` : "sr-only")].filter(Boolean).join(" ")}>
        {notice?.message ?? ""}
      </p>
    </div>
  );
}
