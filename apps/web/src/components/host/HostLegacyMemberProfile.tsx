"use client";

import { useEffect, useState } from "react";
import type { MemberProfileState } from "@niho-experience/experience-store";
import { consoleButtonClass } from "./host-ui";

class ProfileRequestError extends Error {
  constructor(readonly status: number) { super(String(status)); }
}

function messageFor(status: number | undefined): string {
  if (status === 401 || status === 403) return "現在の権限では操作できません。ログイン状態と編集の許可を確認してください。";
  if (status === 409) return "他の画面で内容が変わりました。「再読み込み」で現在の内容を確認してください。";
  return "操作結果を確認できませんでした。再読み込みして現在の状態を確認してください。";
}

/**
 * For a host that became personal after a member profile was published: the profile cannot be edited here any more, but it
 * can still be withdrawn and a proxy permission can still be ended (#835 keeps these two actions).
 */
export function HostLegacyMemberProfile({ api }: { api: string }) {
  const [state, setState] = useState<MemberProfileState | null>(null);
  const [busy, setBusy] = useState(true);
  const [reload, setReload] = useState(0);
  const [requiresReload, setRequiresReload] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const publication = state?.publication;
  const permission = state?.proxyPermission;

  useEffect(() => {
    const controller = new AbortController();
    void fetch(api, { cache: "no-store", signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new ProfileRequestError(response.status);
      const next = await response.json() as MemberProfileState;
      if (!controller.signal.aborted) { setState(next); setFeedback(null); setRequiresReload(false); }
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) {
        const status = reason instanceof ProfileRequestError ? reason.status : undefined;
        if (status === 401 || status === 403) setState(null);
        setFeedback({ text: messageFor(status), error: true });
      }
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [api, reload]);

  async function update(body: object, done: string) {
    if (busy || requiresReload) return;
    setBusy(true);
    setFeedback(null);
    try {
      const response = await fetch(api, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
      if (!response.ok) throw new ProfileRequestError(response.status);
      setState(await response.json() as MemberProfileState);
      setFeedback({ text: done, error: false });
    } catch (reason) {
      const status = reason instanceof ProfileRequestError ? reason.status : undefined;
      if (status === 401 || status === 403) setState(null);
      if (status === 409 || status === undefined || status >= 500) setRequiresReload(true);
      setFeedback({ text: messageFor(status), error: true });
    } finally { setBusy(false); }
  }
  const withdraw = (revokePhoto: boolean) => {
    if (!publication || !window.confirm("公開中のプロフィールを体験ページと街の人から外しますか？")) return;
    void update({ action: "withdraw", publicationId: publication.id, revokePhoto }, revokePhoto ? "写真の掲載同意を取り下げました。" : "公開を取り下げました。");
  };
  const again = <button type="button" className={consoleButtonClass("secondary", "sm")} onClick={() => { setBusy(true); setReload((count) => count + 1); }}>再読み込み</button>;

  if (busy && !state) return null;
  if (!state || (!publication && !permission)) return feedback ? <div className="mt-8 space-y-2">
    <p role={feedback.error ? "alert" : "status"} className={`text-body ${feedback.error ? "text-danger" : "text-muted"}`}>{feedback.text}</p>
    {!busy && !state ? again : null}
  </div> : null;
  return <details className="mt-8 border-t border-line pt-3">
    <summary className="cursor-pointer text-action-sm">以前のメンバープロフィール</summary>
    <div className="space-y-3 py-3">
      {publication ? <>
        <p className="text-body text-muted">{publication.visible ? "以前のメンバープロフィールを公開中です。" : "以前のメンバープロフィールは現在表示されていません。"}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={consoleButtonClass("secondary", "sm")} disabled={busy || requiresReload} onClick={() => withdraw(false)}>公開を取り下げる</button>
          <button type="button" className={consoleButtonClass("secondary", "sm")} disabled={busy || requiresReload} onClick={() => withdraw(true)}>写真の掲載同意を取り下げる</button>
        </div>
      </> : null}
      {permission ? <div>
        <p className="text-body text-muted">事務局による代理入力を許可しています。</p>
        <button type="button" className={consoleButtonClass("secondary", "sm")} disabled={busy || requiresReload} onClick={() => void update({ action: "proxyPermission", granted: false }, "代理入力の許可を取り下げました。")}>代理入力の許可を取り下げる</button>
      </div> : null}
      {feedback ? <p role={feedback.error ? "alert" : "status"} className={`text-body ${feedback.error ? "text-danger" : "text-moss"}`}>{feedback.text}</p> : null}
      {!busy && (requiresReload || !state) ? again : null}
    </div>
  </details>;
}
