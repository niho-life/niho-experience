"use client";

import type { OfficeThread, OfficeThreadSummary } from "@niho-experience/experience-store";
import { useRef, useState } from "react";
import { HOST_SURFACE, consoleButtonClass } from "@/components/host/host-ui";

const INBOX = "/admin/api/site-bookings/office-messages";
type Reply = { commandId: string; message: string };

export function AdminOfficeMessages({ initial }: { initial: readonly OfficeThreadSummary[] }) {
  const [threads, setThreads] = useState(initial);
  const [thread, setThread] = useState<OfficeThread | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [retry, setRetry] = useState(false);
  const pending = useRef<Reply | null>(null);

  async function refresh() {
    const response = await fetch(INBOX, { cache: "no-store" });
    if (!response.ok) throw new Error("Could not load office inbox");
    setThreads((await response.json() as { threads: OfficeThreadSummary[] }).threads);
  }

  async function openThread(id: string) {
    const response = await fetch(`${INBOX}?threadId=${encodeURIComponent(id)}`, { cache: "no-store" });
    if (!response.ok) throw new Error("Could not load office thread");
    setThread((await response.json() as { thread: OfficeThread }).thread);
  }

  async function run(action: () => Promise<void>, failure: string) {
    setBusy(true);
    setNotice("");
    try { await action(); }
    catch { setNotice(failure); }
    finally { setBusy(false); }
  }

  async function send() {
    if (!thread || !message.trim() || busy) return;
    const reply = pending.current ?? { commandId: crypto.randomUUID(), message: message.trim() };
    pending.current = reply;
    await run(async () => {
      const booking = thread.publicBookingId;
      const response = await fetch(booking ? "/admin/api/site-bookings" : INBOX, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(booking
          ? { ...reply, action: "CONTACT_GUEST", publicBookingId: booking }
          : { ...reply, threadId: thread.threadId }),
      });
      if (!response.ok) {
        if (response.status < 500) pending.current = null;
        throw new Error("Could not send office reply");
      }
      pending.current = null;
      setMessage("");
      await Promise.all([refresh(), openThread(thread.threadId)]).catch(() => undefined);
      setNotice("返信を受け付けました。");
    }, "返信の結果を確認できませんでした。再試行できます。");
    setRetry(pending.current !== null);
  }

  return <section className={`${HOST_SURFACE} grid gap-3 p-4`} aria-labelledby="office-messages-title">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="office-messages-title" className="text-section ">NIHOサポートへの問い合わせ（{threads.length}）</h2>
      <button type="button" className={consoleButtonClass("secondary")} disabled={busy} onClick={() => void run(refresh, "問い合わせ一覧を読み込めませんでした。")}>更新</button>
    </div>
    {threads.length === 0 ? <p className="text-body text-muted">返信が必要な問い合わせはありません。</p> :
      <ul className="divide-y divide-line text-body">{threads.map((item) => <li key={item.threadId} className="py-2">
        <button type="button" className="text-action text-left  underline underline-offset-2" disabled={busy || retry} onClick={() => void run(async () => {
          await openThread(item.threadId);
          setMessage("");
        }, "問い合わせを読み込めませんでした。")}>{item.productTitle ?? "体験"} · {item.guestName || "旅行者"} · {item.kind === "BOOKING" ? "予約後" : "予約前"}</button>
      </li>)}</ul>}
    {thread ? <form className="grid gap-3 border-t border-line pt-3" onSubmit={(event) => { event.preventDefault(); void send(); }}>
      <h3 className="text-heading ">{thread.productTitle ?? "体験"} · {thread.guestName || "旅行者"}</h3>
      {thread.publicBookingId ? <p className="break-all text-meta text-muted">予約番号 {thread.publicBookingId}</p> : null}
      <ol className="grid gap-2 text-body">{thread.messages.map((entry) => <li key={entry.id} className="rounded border border-line p-2">
        <span className="text-label ">{entry.author === "SUPPORT" ? "NIHO事務局" : "旅行者"}</span>
        <p className="whitespace-pre-wrap break-words">{entry.body}</p>
      </li>)}</ol>
      <label className="grid gap-1 text-label ">返信
        <textarea className="text-body rounded border border-line p-2 " rows={3} maxLength={4000} value={message} disabled={busy || retry} onChange={(event) => setMessage(event.currentTarget.value)} />
      </label>
      <button type="submit" className={`${consoleButtonClass("primary")} justify-self-start`} disabled={busy || !message.trim()}>{retry ? "同じ返信を再試行" : "NIHO事務局から返信"}</button>
    </form> : null}
    {notice ? <p role="status" className="text-body">{notice}</p> : null}
  </section>;
}
