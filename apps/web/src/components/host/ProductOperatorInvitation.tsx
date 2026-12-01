"use client";

import { BrandWordmark } from "@niho/experience-presentation/v1";
import { useEffect, useState } from "react";
import { HostLoginLink } from "./HostAppWindow";
import { HostContactLink } from "./HostContactLink";
import type { ProductOperatorInvitationProblem } from "@niho-experience/experience-store";
import { hostButtonClass, HOST_SURFACE } from "./host-ui";

declare global { interface Window { __nihoOperatorInvitationSecret?: string } }

/**
 * 招待が使えないときの文（#890）。「期限切れ」と「別のアカウント」を分ける：古いリンクは招待した人に頼み直し、別のアカウントで参加済みなら、
 * 参加したアカウントでログインし直す。どちらも、問い合わせ先がある。
 */
export const OPERATOR_INVITATION_OLD_TEXT = "この招待リンクは、期限が切れたか、取り消されました。招待した人に、新しいリンクを頼んでください。";
export const OPERATOR_INVITATION_OTHER_ACCOUNT_TEXT = "この招待は、別のアカウントで参加済みです。参加したアカウントで、ログインし直してください。";
export const OPERATOR_INVITATION_USED_TEXT = "この招待は、すでに使われています。参加したアカウントでログインして、カレンダーを開いてください。";
export const OPERATOR_INVITATION_SIGNED_OUT_TEXT = "ログインの有効期限が切れました。もう一度ログインしてから、参加してください。";
export const OPERATOR_INVITATION_UNAVAILABLE_TEXT = "いまは参加できませんでした。時間をおいて、もう一度お試しください。";
/** 招待を確かめられなかった（データベースなどの一時的な失敗）。期限切れと決めつけず、開き直してもらう。 */
export const OPERATOR_INVITATION_CHECK_FAILED_TEXT = "いまは招待を確かめられませんでした。時間をおいて、もう一度開いてください。";

type AcceptProblem = "used" | "old" | "signed-out" | "unavailable";
const ACCEPT_PROBLEM: Record<string, AcceptProblem> = { already_accepted: "used", invalid_invitation: "old", unauthenticated: "signed-out" };

export function ProductOperatorInvitation({ invitationId, prepared, loginHref, detail, accountName, emailLogin = false, nihoLogin = false, problem = null, switchHref = null }: {
  /** Which problem the invitation had for this account, when the page could tell (#890). `unavailable`: the page could not check (a failure that is not the invitation\'s: try again). */
  problem?: ProductOperatorInvitationProblem | "unavailable" | null;
  /** 「別のアカウントでログインする」's way (the invitation's sign-in, asking NIHO for its account choice). */
  switchHref?: string | null;
  accountName?: string | null;
  /** Experience host accounts (ADR 0003): the sign-in is by email, not NIHO. */
  emailLogin?: boolean;
  /** The NIHO account login (Epic #591): the host signs in at NIHO; the account is a host account all the same. */
  nihoLogin?: boolean;
  invitationId: string;
  prepared: boolean;
  loginHref: string | null;
  detail: { productTitle: string; sellerDisplayName: string; assignmentLabel: string } | null;
}) {
  const [status, setStatus] = useState(prepared ? (loginHref || detail ? "ready" : "invalid") : "preparing");
  const [saving, setSaving] = useState(false);
  const [acceptProblem, setAcceptProblem] = useState<AcceptProblem>("unavailable");
  useEffect(() => {
    if (prepared) return;
    const secret = window.__nihoOperatorInvitationSecret;
    delete window.__nihoOperatorInvitationSecret;
    if (!secret) { queueMicrotask(() => setStatus("invalid")); return; }
    void fetch(`/host/invitations/${invitationId}/prepare`, {
      method: "POST", credentials: "same-origin", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: secret }),
    }).then((response) => {
      if (!response.ok) throw new Error("invalid");
      location.replace(`/host/invitations/${invitationId}`);
    }).catch(() => setStatus("invalid"));
  }, [invitationId, prepared]);

  const accept = async () => {
    if (saving) return;
    setSaving(true); setStatus("accepting");
    try {
      const response = await fetch(`/host/invitations/${invitationId}/accept`, { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "content-type": "application/json" }, body: "{}" });
      const body = await response.json().catch(() => ({})) as { href?: string; error?: string };
      if (!response.ok || !body.href) {
        setAcceptProblem(ACCEPT_PROBLEM[body.error ?? ""] ?? "unavailable");
        setStatus("accept-error");
        setSaving(false);
        return;
      }
      location.assign(body.href);
    } catch { setAcceptProblem("unavailable"); setStatus("accept-error"); setSaving(false); }
  };

  return <main id="main" className="mx-auto grid min-h-dvh w-full max-w-xl place-items-center px-4 py-10">
    <section className={`${HOST_SURFACE} w-full p-5 sm:p-7`}>
      <p><BrandWordmark size="compact" badge="host" /></p>
      <h1 className="mt-2 font-display text-title ">体験への招待</h1>
      {status === "preparing" ? <p role="status" className="mt-4 text-muted">招待を確認しています…</p> : null}
      {status === "invalid" ? <p role="alert" className="mt-4 rounded-xl bg-warn-pale p-3 text-warn">{problem === "other-account" ? OPERATOR_INVITATION_OTHER_ACCOUNT_TEXT : problem === "unavailable" ? OPERATOR_INVITATION_CHECK_FAILED_TEXT : OPERATOR_INVITATION_OLD_TEXT}</p> : null}
      {status === "invalid" && problem === "unavailable" ? <a href={`/host/invitations/${invitationId}`} className={`${hostButtonClass("primary")} mt-4 w-full justify-center`}>もう一度開く</a> : null}
      {status === "invalid" && problem === "other-account" && switchHref ? <HostLoginLink href={switchHref} className={`${hostButtonClass("primary")} mt-4 w-full justify-center`}>別のアカウントでログインする</HostLoginLink> : null}
      {prepared && loginHref ? <><p className="mt-4 text-muted">{nihoLogin ? "参加する NIHO アカウントでログインしてください。" : emailLogin ? "参加するアカウントのメールアドレスでログインしてください。" : "参加するNIHOアカウントでログインしてください。"}</p><HostLoginLink href={loginHref} className={`${hostButtonClass("primary")} mt-6 w-full justify-center`}>{nihoLogin ? "NIHO アカウントでログイン" : emailLogin ? "メールでログイン" : "NIHOでログイン"}</HostLoginLink></> : null}
      {detail ? <div className="mt-5 space-y-4"><div className="rounded-xl bg-sand p-4"><p className="text-meta  text-muted">担当する体験</p><p className="text-body mt-1 ">{detail.productTitle}</p><p className="text-body text-muted">{detail.sellerDisplayName}</p><p className="mt-2 text-body">担当名: {detail.assignmentLabel}</p></div><p className="text-body text-muted">この体験のカレンダーを管理します。</p>{accountName ? <p className="break-words text-body text-muted">{emailLogin || nihoLogin ? "ログイン中" : "NIHOアカウント"}: <strong>{accountName}</strong></p> : null}<button type="button" disabled={saving} onClick={() => void accept()} className={`${hostButtonClass("primary")} w-full justify-center disabled:opacity-50`}>{saving ? "参加しています…" : "参加する"}</button></div> : null}
      {status === "accept-error" ? <p role="alert" className="mt-4 rounded-xl bg-warn-pale p-3 text-warn">{acceptProblem === "used" ? OPERATOR_INVITATION_USED_TEXT : acceptProblem === "old" ? OPERATOR_INVITATION_OLD_TEXT : acceptProblem === "signed-out" ? OPERATOR_INVITATION_SIGNED_OUT_TEXT : OPERATOR_INVITATION_UNAVAILABLE_TEXT}</p> : null}
      {status === "accept-error" && (acceptProblem === "used" || acceptProblem === "signed-out") && switchHref ? <HostLoginLink href={switchHref} className={`${hostButtonClass("primary")} mt-4 w-full justify-center`}>{acceptProblem === "signed-out" ? "ログインし直す" : "別のアカウントでログインする"}</HostLoginLink> : null}
      {status === "invalid" || status === "accept-error" ? <p className="mt-4 text-center"><HostContactLink /></p> : null}
    </section>
  </main>;
}
