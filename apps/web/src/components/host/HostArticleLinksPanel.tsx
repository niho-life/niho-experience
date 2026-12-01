"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { HOST_LOGIN_PATH, withQuery } from "@/lib/host/routes";
import { FieldRow, INPUT } from "./fields";
import { HostSettingsSection } from "./HostSettingsSection";
import { hostActionClass } from "./host-ui";
import { DANGER_BUTTON } from "./HostBookingDialogs";
import { HostConfirmDialog } from "./HostConfirmDialog";
import { HostContactLink } from "./HostContactLink";
import { HostLoginLink } from "./HostAppWindow";
import { HostNotice } from "./HostNotice";

type Link = { id: string; state: string; providerName: string; writerName: string; writerLabel: string };
const label: Record<string, string> = { PENDING: "返事待ち", ACCEPTED: "承諾済み", DECLINED: "辞退済み", REVOKED: "取消済み", EXPIRED: "期限切れ" };

/**
 * What the failed call told: the host API answers 401 (the sign-in ended), 403 (this sign-in is not the host's OWNER linked to a NIHO
 * account), 404 (no published experience yet, which 記事連携 needs) and 503 (NIHO or the store could not answer). Each has its own next step (#868).
 */
export type ArticleLinkProblem = "signed-out" | "forbidden" | "no-experience" | "unavailable";
export function articleLinkProblem(status: number): ArticleLinkProblem {
  return status === 401 ? "signed-out" : status === 403 ? "forbidden" : status === 404 ? "no-experience" : "unavailable";
}
const PROBLEM_TEXT: Readonly<Record<ArticleLinkProblem, string>> = {
  "signed-out": "ログインの有効期限が切れました。NIHO アカウントでログインし直してください。",
  forbidden: "この操作は、このホストのオーナーの NIHO アカウントでだけできます。いまのアカウントがオーナーのものか、確かめてください。",
  "no-experience": "記事連携は、公開中の体験があるホストで使えます。体験を公開すると、ここで記事ライターを招待できます。",
  unavailable: "記事ライターとのつながりを読み込めませんでした。時間をおいて、もう一度読み込んでください。",
};

/**
 * The way back in that fits the failure (#868). The sign-in page sends a person who is still signed in straight to `/host/home`, so a plain link to it
 * fixes neither: a session that ended or is no longer usable (401) goes to NIHO with `reauth=1`; a sign-in that is not the owner's (403) is fixed by the
 * owner's account, `switch=1` (NIHO's account choice), only where that choice is open. A host that has no NIHO account linked is not helped by signing in
 * again (the link is made by an invitation), so the 403 also says where to ask. No return page is named: the allowed ones are not widened.
 */
export function articleLinkSignIn(problem: ArticleLinkProblem, accountSwitch: boolean): { readonly href: string; readonly label: string } | null {
  if (problem === "signed-out") return { href: withQuery(HOST_LOGIN_PATH, { reauth: "1" }), label: "NIHO アカウントでログインし直す" };
  if (problem === "forbidden" && accountSwitch) return { href: withQuery(HOST_LOGIN_PATH, { switch: "1" }), label: "別の NIHO アカウントでログインする" };
  return null;
}

/** The sentence for an invitation that went out, naming who it went to; a withdrawal's, naming who it was with. */
export const articleInvitedText = (email: string) => `${email} に招待を送りました。承諾されると、ここに「承諾済み」と出ます。`;
export function articleRevokeText(item: Pick<Link, "state" | "writerName">): { title: string; description: string } {
  const pending = item.state === "PENDING";
  return {
    title: pending ? `${item.writerName}さんへの招待を取り消しますか？` : `${item.writerName}さんとのつながりを取り消しますか？`,
    description: pending
      ? "取り消すと、招待は使えなくなります。必要なら、もう一度招待できます。"
      : `取り消すと、${item.writerName}さんは、このホストの体験を記事で紹介できなくなります。必要なら、もう一度招待できます。`,
  };
}

/** `accountSwitch`: NIHO's account choice is open here (the same condition as アカウントの「別のアカウント」), so a 403 can lead to the owner's account. */
/** `standalone`: the screen is 記事連携 alone (its page has the title): no card, no second title (#868). */
export function HostArticleLinksPanel({ providerId, accountSwitch = false, standalone = false }: { providerId: string; accountSwitch?: boolean; standalone?: boolean }) {
  const [items, setItems] = useState<Link[]>([]);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState<ArticleLinkProblem | null>(null);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ArticleLinkProblem | "invite" | "revoke" | null>(null);
  const [done, setDone] = useState("");
  const [confirming, setConfirming] = useState<Link | null>(null);
  const busyRef = useRef(false);
  const stay = useRef<HTMLButtonElement>(null);
  const path = `/host/api/guide-link-invitations/providers/${encodeURIComponent(providerId)}`;
  /** One read of the list: its items, or what went wrong. */
  const read = useCallback(async (signal?: AbortSignal): Promise<{ items: Link[] } | { problem: ArticleLinkProblem }> => {
    let status = 0;
    try {
      const response = await fetch(path, { cache: "no-store", signal });
      status = response.status;
      if (!response.ok) throw new Error();
      return { items: ((await response.json()) as { items: Link[] }).items };
    } catch {
      return { problem: articleLinkProblem(status) };
    }
  }, [path]);
  const show = useCallback((result: { items: Link[] } | { problem: ArticleLinkProblem }) => {
    if ("items" in result) { setItems(result.items); setProblem(null); } else setProblem(result.problem);
    setLoading(false);
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    void read(abort.signal).then((result) => { if (!abort.signal.aborted) show(result); });
    return () => abort.abort();
  }, [read, show]);
  /** Read it again: `quiet` keeps what is on screen while it is read after a change; otherwise 「読み込んでいます」 shows meanwhile. */
  const reload = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    show(await read());
  }, [read, show]);
  async function invite() {
    const address = email.trim();
    if (busyRef.current || !address) return;
    busyRef.current = true;
    setBusy(true);
    setDone("");
    setError(null);
    let status = 0;
    try {
      const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: address }) });
      status = response.status;
      if (!response.ok) throw new Error();
      setEmail("");
      setDone(articleInvitedText(address));
      await reload(true);
    } catch {
      setError(status === 401 || status === 403 ? articleLinkProblem(status) : "invite");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function revoke(item: Link) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setDone("");
    setError(null);
    let status = 0;
    try {
      const response = await fetch(`${path}/${item.id}/revoke`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      status = response.status;
      if (!response.ok) throw new Error();
      setDone(`${item.writerName}さんとのつながりを取り消しました。`);
      await reload(true);
    } catch {
      setError(status === 401 || status === 403 ? articleLinkProblem(status) : "revoke");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  const shown = problem ?? (error === "invite" || error === "revoke" ? null : error);
  const signIn = shown ? articleLinkSignIn(shown, accountSwitch) : null;
  const failure = shown
    ? <div className="my-3"><HostNotice tone={shown === "no-experience" ? "warn" : "stop"}>
      {PROBLEM_TEXT[shown]}
      {signIn ? <HostLoginLink href={signIn.href} className={`${hostActionClass("link")} ml-2`}>{signIn.label}</HostLoginLink> : null}
      {shown === "forbidden" ? <HostContactLink className={`${hostActionClass("link")} ml-2`}>直らないときは問い合わせる</HostContactLink> : null}
      {shown === "unavailable" ? <button type="button" onClick={() => void reload()} className={`${hostActionClass("link")} ml-2`}>もう一度読み込む</button> : null}
    </HostNotice></div>
    : null;
  const usable = problem === null || problem === "unavailable";
  return (
    <HostSettingsSection id="settings-article-links" title="記事ライター" standalone={standalone}>
      {usable ? <FieldRow label="招待" labelId="settings-article-invite">
        <div className="flex w-full flex-wrap gap-2">
          <input aria-labelledby="settings-article-invite" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.currentTarget.value)} className={`${INPUT} min-w-0 flex-1`} placeholder="writer@example.com" />
          <button type="button" disabled={busy || !email.trim()} onClick={() => void invite()} className={hostActionClass("outline", { small: true })}>招待する</button>
        </div>
      </FieldRow> : null}
      {failure}
      {error === "invite" ? <div className="my-3"><HostNotice tone="stop">招待を送れませんでした。宛先を確かめて、もう一度お試しください。</HostNotice></div> : null}
      {error === "revoke" ? <div className="my-3"><HostNotice tone="stop">取り消せませんでした。最新の状態を読み込み直して、もう一度お試しください。</HostNotice></div> : null}
      {done ? <p role="status" className="my-3 text-moss">{done}</p> : null}
      {loading ? <p role="status" className="border-t border-line py-4 text-muted">記事ライターとのつながりを読み込んでいます…</p> : null}
      {!loading && problem === null && items.length === 0 ? <p className="border-t border-line py-4 text-muted">まだ、記事ライターとのつながりはありません。メールアドレスで招待すると、このホストの体験を記事で紹介してもらえます。</p> : null}
      <ul>
        {items.map((item) => (
          <li key={item.id} className="flex min-h-[72px] flex-wrap items-center justify-between gap-x-5 gap-y-1 border-t border-line py-4">
            <span><b>{item.writerName}</b> · {item.writerLabel} · {label[item.state] ?? "状態を確認中"}</span>
            {item.state === "PENDING" || item.state === "ACCEPTED" ? <button type="button" disabled={busy} onClick={() => setConfirming(item)} className={hostActionClass("link", { small: true })}>取り消す</button> : null}
          </li>
        ))}
      </ul>
      {confirming ? (() => {
        const text = articleRevokeText(confirming);
        return <HostConfirmDialog focusRef={stay} stayRef={stay} title={text.title} description={text.description} confirm={<button type="submit" disabled={busy} className={DANGER_BUTTON}>取り消す</button>} onConfirm={() => void revoke(confirming)} onClose={() => setConfirming(null)} />;
      })() : null}
    </HostSettingsSection>
  );
}
