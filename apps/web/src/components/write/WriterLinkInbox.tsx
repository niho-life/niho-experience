"use client";
import { useCallback, useEffect, useState } from "react";
import { hostActionClass } from "@/components/host/host-ui";
import { HostNotice } from "@/components/host/HostNotice";
import { HostRow } from "@/components/host/HostRow";

type Item = { id: string; state: string; providerName: string; inviterName: string; expiresAt: string };
type InboxResult = { readonly items: Item[]; readonly error: "" | "revoked" | "unavailable" };

async function readInbox(): Promise<InboxResult> {
  try {
    const response = await fetch("/write/api/article-links", { cache: "no-store" });
    if (response.status === 403) return { items: [], error: "revoked" };
    if (!response.ok) throw new Error();
    return { items: ((await response.json()) as { items: Item[] }).items, error: "" };
  } catch { return { items: [], error: "unavailable" }; }
}

/**
 * 記事連携の招待の受信箱（#845）。あるときだけ、一覧の先頭に1行で知らせる。「内容を見る」で誰からの招待かを開き、承諾・辞退する。
 * 取り消し・読み込めないときの文と、承諾・辞退の送信の契約は変えない。
 */
export function WriterLinkInbox() {
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState<"" | "revoked" | "unavailable">("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const load = useCallback(async () => {
    const result = await readInbox();
    setItems(result.items); setError(result.error);
  }, []);
  useEffect(() => {
    let current = true;
    void readInbox().then((result) => { if (current) { setItems(result.items); setError(result.error); } });
    return () => { current = false; };
  }, []);
  const decide = async (id: string, action: "accept" | "decline") => {
    if (busy) return;
    setBusy(true);
    try {
      const response = await fetch(`/write/api/article-links/${encodeURIComponent(id)}/${action}`, { method: "POST" });
      if (response.status === 403) { setError("revoked"); return; }
      if (!response.ok) throw new Error();
      await load();
    } catch { setError("unavailable"); }
    finally { setBusy(false); }
  };
  const pending = items.filter((item) => item.state === "PENDING");
  if (!pending.length && !error) return null;
  return (
    <section aria-label="記事連携の招待" className="mb-8 flex flex-col gap-3">
      {error === "revoked" ? <HostNotice tone="warn">記事ライター権限または招待が取り消されています。入力済みの下書きは残っています。</HostNotice> : null}
      {error === "unavailable" ? <HostNotice tone="warn">招待の状態を確認できません。時間をおいて再読み込みしてください。</HostNotice> : null}
      {pending.length ? (
        <>
          <HostNotice
            tone="warn"
            action={<button type="button" aria-expanded={open} aria-controls="write-inbox-items" onClick={() => setOpen((value) => !value)} className={hostActionClass("link")}>{open ? "閉じる" : "内容を見る"}</button>}
          >
            記事連携の招待が{pending.length}件届いています
          </HostNotice>
          {open ? (
            <ul id="write-inbox-items" className="rounded-2xl border border-line px-5">
              {pending.map((item) => (
                <li key={item.id}>
                  <HostRow
                    title={`${item.providerName} ・ ${item.inviterName}さんからの招待`}
                    trailing={
                      <span className="flex flex-wrap justify-end gap-3">
                        <button type="button" disabled={busy} onClick={() => void decide(item.id, "accept")} className={`${hostActionClass("outline", { small: true })} disabled:opacity-55`}>承諾する</button>
                        <button type="button" disabled={busy} onClick={() => void decide(item.id, "decline")} className={`${hostActionClass("link")} disabled:opacity-55`}>辞退する</button>
                      </span>
                    }
                  />
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
