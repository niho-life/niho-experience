"use client";

import { useEffect, useState } from "react";
import { EditorSwitch } from "./HostEditorParts";
import { consoleButtonClass } from "./host-ui";

type Setting = { allowed: boolean; pending?: boolean; saved?: boolean; saveFailed?: boolean } | "loading" | "unavailable";

async function readAllowed(response: Response): Promise<boolean> {
  if (!response.ok) throw new Error("Guest change setting unavailable");
  const result = await response.json();
  if (typeof result?.allowed !== "boolean") throw new Error("Invalid guest change setting");
  return result.allowed;
}

export function HostGuestChangeSetting({ endpoint }: { endpoint: string }) {
  const [setting, setSetting] = useState<Setting>("loading");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(endpoint, { signal: controller.signal })
      .then(readAllowed)
      .then((allowed) => { if (!controller.signal.aborted) setSetting({ allowed }); })
      .catch(() => { if (!controller.signal.aborted) setSetting("unavailable"); });
    return () => controller.abort();
  }, [endpoint, retry]);

  async function save(allowed: boolean, previous: boolean) {
    setSetting({ allowed: previous, pending: true });
    try {
      const saved = await readAllowed(await fetch(endpoint, {
        method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ allowed }),
      }));
      setSetting({ allowed: saved, saved: true });
    } catch {
      // A missing response can leave a saved setting. Read the current value before offering another change.
      const current = await fetch(endpoint).then(readAllowed).catch(() => null);
      setSetting(current === null ? "unavailable" : { allowed: current, saveFailed: true });
    }
  }

  return <div className="mt-4 border-t border-line pt-1">
    {typeof setting === "object" ? <>
      <EditorSwitch label="予約者の日時変更を許可" checked={setting.allowed} disabled={setting.pending}
        onChange={(allowed) => void save(allowed, setting.allowed)} />
      <p className="mt-1 text-body text-muted">切り替えると、すぐに保存されます（この項目の「保存」は押さなくて大丈夫です）。対象の予約は、無料取消の期限まで予約者が日時を変更できます。この設定は今後の予約に適用されます。</p>
      {setting.pending ? <p role="status" className="mt-2 text-body text-muted">設定を保存中…</p> : null}
      {setting.saved ? <p role="status" className="mt-2 text-body text-moss">設定を保存しました。</p> : null}
      {setting.saveFailed ? <p role="alert" className="mt-2 text-body text-danger">保存結果を確認できなかったため、現在の設定を読み直しました。</p> : null}
    </> : setting === "loading" ? <p role="status" className="mt-3 text-body text-muted">日時変更の設定を読み込み中…</p> : <>
      <p role="alert" className="my-2 text-body text-danger">日時変更の設定を読み込めませんでした。</p>
      <button type="button" className={consoleButtonClass("secondary", "sm")} onClick={() => { setSetting("loading"); setRetry(retry + 1); }}>再読み込み</button>
    </>}
  </div>;
}
