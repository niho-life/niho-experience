"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ExperienceProviderMember, ExperienceProviderResolveMemberResponse } from "@niho-experience/api-client/experience-provider-operations";
import type { HostProviderRole } from "@/lib/host/providers";
import { parseTeamInvitationCreated, parseTeamInvitations, parseTeamMutation, parseTeamResolveResult, parseTeamSnapshot, teamMutationMatchesCommand, type TeamInvitationView } from "@/lib/host/team-contract";
import { MessageAvatar } from "./HostMessageUI";
import { HostTeamAddDialog, HostTeamMembers, TeamChangeDialog } from "./HostTeamMembers";
import { consoleButtonClass, hostActionClass } from "./host-ui";
import { HostTeamAsyncGate } from "./host-team-async";
import { HostReloadAction, HOST_RELOAD_SIGNED_OUT_TEXT } from "./HostReload";
import { hostErrorText } from "./host-request-error";

const REQUEST_TIMEOUT_MS = 15_000;

export type HostTeamMode = "native" | "legacy" | "off";

/** The date an invitation runs out, as the host reads it (Japan time). */
const dayJa = (utc: string) => new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", year: "numeric", month: "numeric", day: "numeric" }).format(new Date(utc));
const INVITATION_STATE_LABEL: Record<TeamInvitationView["state"], string> = { QUEUED: "送信待ち", SENT: "送信済み", OPENED: "相手が開きました" };

/**
 * 失敗の文。読み込めなかったとき・権限が切れたときは、文だけで終わらせず、共有の読み直し（HostReloadAction）を添える（#869・#864）。
 * ログインが切れたときは「ログインし直す」。文は alert、押すものは読み上げの外に置く。
 */
export function TeamError({ error, onRetry, retrying = false, signedOut = false }: { error: string; onRetry?: () => void; retrying?: boolean; signedOut?: boolean }) {
  return error ? <div className="rounded-xl bg-danger-pale p-3 text-danger">
    <p role="alert">{error}</p>
    {onRetry || signedOut ? <div className="mt-2"><HostReloadAction onReload={onRetry} busy={retrying} signedOut={signedOut} /></div> : null}
  </div> : null;
}

/** 権限が終わった・ログインが切れたあとの読み直し：このページを開き直すと、ログイン画面か、いまの権限での表示になる。 */
const reloadPage = () => window.location.reload();

function TeamNotice({ notice }: { notice: string }) {
  return notice ? <p role="status" className="rounded-xl bg-sand p-3 text-ink">{notice}</p> : null;
}

/** The mode selects the existing membership endpoint. Only owners receive its roster and controls. */
export function HostOperatingTeamPanel({ providerId, providerName, role, mode, self, singleMember, invitationsEnabled = false }: {
  providerId: string;
  providerName?: string;
  role: HostProviderRole | null;
  mode: HostTeamMode;
  self?: { id: string; label: string };
  singleMember?: boolean;
  invitationsEnabled?: boolean;
}) {
  if (role !== "OWNER") return <HostTeamMembers providerName={providerName}>
    {role === "COHOST" ? <p className="text-body text-muted">スタッフとして、すべての体験の日程・予約の確認・予約者への返信を担当できます。</p> : null}
  </HostTeamMembers>;
  if (mode === "off") return <HostTeamMembers providerName={providerName} members={self && singleMember ? [{ ...self, role }] : []} selfId={self?.id} selfLabel={self?.label}>
    <p className="text-body text-muted">メンバーの管理は現在利用できません。</p>
  </HostTeamMembers>;
  if (mode === "native") return <NativeTeamPanel key={`${providerId}:${invitationsEnabled ? "invite" : "resolve"}`} providerId={providerId} providerName={providerName} invitationsEnabled={invitationsEnabled} selfId={self?.id} selfLabel={self?.label} />;
  return <LegacyTeamPanel providerId={providerId} providerName={providerName} selfId={self?.id} selfLabel={self?.label} />;
}

type NativeMember = { readonly hostAccountId: string; readonly role: "OWNER" | "COHOST" | "EDITOR" | "VIEWER"; readonly label: string };
type PendingCommand = { readonly operation: "add" | "remove"; readonly target: string; readonly commandId: string; readonly expectedRevision: number };

function NativeTeamPanel({ providerId, providerName, invitationsEnabled, selfId, selfLabel }: { providerId: string; providerName?: string; invitationsEnabled: boolean; selfId?: string; selfLabel?: string }) {
  const [members, setMembers] = useState<readonly NativeMember[]>([]); const [revision, setRevision] = useState(0);
  const [email, setEmail] = useState(""); const [candidate, setCandidate] = useState<{ hostAccountId: string; label: string } | null>(null);
  const [candidateEmail, setCandidateEmail] = useState(""); const [pending, setPending] = useState<PendingCommand | null>(null);
  const [busy, setBusy] = useState(""); const [error, setError] = useState(""); const [notice, setNotice] = useState(""); const [ended, setEnded] = useState(false);
  const [invitations, setInvitations] = useState<readonly TeamInvitationView[]>([]);
  const [revoking, setRevoking] = useState<TeamInvitationView | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const gate = useRef(new HostTeamAsyncGate());
  const controllers = useRef(new Set<AbortController>()); const root = `/host/api/team/${encodeURIComponent(providerId)}/members`; const invitationsRoot = `/host/api/team/${encodeURIComponent(providerId)}/invitations`; const scopeKey = providerId;

  const clearPrivate = useCallback(() => { setMembers([]); setCandidate(null); setCandidateEmail(""); setEmail(""); setPending(null); setBusy(""); setInvitations([]); setRevoking(null); setAddOpen(false); }, []);
  const endAccess = useCallback((message: string) => {
    gate.current.deactivate();
    for (const controller of controllers.current) controller.abort(); controllers.current.clear();
    clearPrivate(); setNotice(""); setError(message); setEnded(true);
  }, [clearPrivate]);
  const load = useCallback(async (expectedScope = scopeKey) => {
    const token = gate.current.begin("list"); const controller = new AbortController(); controllers.current.add(controller); const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(root, { cache: "no-store", signal: controller.signal });
      if (!gate.current.current(token) || token.scope !== expectedScope) return false;
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) endAccess(response.status === 401 ? "ログインの有効期限が切れました。" : "メンバーを管理する権限が終了しています。");
        throw new Error(response.status === 401 ? "ログインの有効期限が切れました。" : response.status === 403 ? "メンバーを管理する権限が終了しています。" : "メンバーを読み込めませんでした。");
      }
      const value: unknown = await response.json();
      if (!gate.current.current(token) || token.scope !== expectedScope) return false;
      const parsed = parseTeamSnapshot(value);
      if (!parsed) throw new Error("メンバーの応答を確認できませんでした。再読込してください。");
      setMembers(parsed.members); setRevision(parsed.teamRevision); return true;
    } finally { window.clearTimeout(timeout); controllers.current.delete(controller); }
  }, [endAccess, root, scopeKey]);

  const loadInvitations = useCallback(async (expectedScope = scopeKey) => {
    const token = gate.current.begin("invitations"); const controller = new AbortController(); controllers.current.add(controller); const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(invitationsRoot, { cache: "no-store", signal: controller.signal });
      if (!gate.current.current(token) || token.scope !== expectedScope) return false;
      if (!response.ok) {
        if (response.status === 401 || response.status === 403 || response.status === 404) endAccess(response.status === 401 ? "ログインの有効期限が切れました。" : "メンバーを管理する権限が終了しています。");
        throw new Error(response.status === 401 ? "ログインの有効期限が切れました。" : response.status === 403 || response.status === 404 ? "メンバーを管理する権限が終了しています。" : "招待中の一覧を読み込めませんでした。");
      }
      const value: unknown = await response.json();
      if (!gate.current.current(token) || token.scope !== expectedScope) return false;
      const parsed = parseTeamInvitations(value);
      if (!parsed) throw new Error("招待中の一覧の応答を確認できませんでした。再読込してください。");
      setInvitations(parsed.invitations); return true;
    } finally { window.clearTimeout(timeout); controllers.current.delete(controller); }
  }, [endAccess, invitationsRoot, scopeKey]);

  /** メンバーと招待中を読む。失敗は文と「読み直す」で出す（読み込めなかった画面を行き止まりにしない）。 */
  const read = useCallback(() => {
    const requests = gate.current;
    void load(scopeKey).catch((reason) => { if (requests.active(scopeKey)) { setError(hostErrorText(reason, "メンバーを読み込めませんでした。時間をおいて、もう一度お試しください。")); setLoadFailed(true); } })
      .finally(() => { if (requests.active(scopeKey)) setLoading(false); });
    if (invitationsEnabled) void loadInvitations(scopeKey).catch((reason) => { if (requests.active(scopeKey)) { setError(hostErrorText(reason, "招待中の一覧を読み込めませんでした。時間をおいて、もう一度お試しください。")); setLoadFailed(true); } });
  }, [invitationsEnabled, load, loadInvitations, scopeKey]);

  useEffect(() => {
    const requests = gate.current;
    const activeControllers = controllers.current;
    requests.activate(scopeKey);
    read();
    return () => {
      requests.deactivate();
      for (const controller of activeControllers) controller.abort(); activeControllers.clear();
    };
  }, [read, scopeKey]);

  const reload = () => { setError(""); setLoadFailed(false); setLoading(true); read(); };

  async function resolve(event: React.FormEvent) {
    event.preventDefault(); if (pending) return;
    const submitted = email.trim(); const token = gate.current.begin("resolve"); const expectedScope = scopeKey; const controller = new AbortController(); controllers.current.add(controller); const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    setBusy("resolve"); setError(""); setNotice(""); setCandidate(null); setCandidateEmail("");
    try {
      const response = await fetch(`${root}/resolve`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: submitted }), signal: controller.signal });
      if (!gate.current.current(token) || token.scope !== expectedScope) return;
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) endAccess(response.status === 401 ? "ログインの有効期限が切れました。" : "メンバーを管理する権限が終了しています。");
        throw new Error(response.status === 429 ? "確認回数の上限に達しました。しばらく待ってから再試行してください。" : response.status === 401 ? "ログインの有効期限が切れました。" : response.status === 403 ? "メンバーを管理する権限が終了しています。" : "アカウントを確認できませんでした。");
      }
      const value: unknown = await response.json();
      if (!gate.current.current(token) || token.scope !== expectedScope) return;
      const parsed = parseTeamResolveResult(value);
      if (!parsed) throw new Error("確認結果の応答を確認できませんでした。");
      setRevision(parsed.teamRevision); setCandidate(parsed.candidate); setCandidateEmail(submitted);
      if (!parsed.candidate) setError("この宛先の人は、まだ登録されていません。NIHO に登録を依頼してください。");
    } catch (reason) { if (gate.current.current(token)) setError(hostErrorText(reason, "アカウントを確認できませんでした。もう一度お試しください。")); }
    finally { window.clearTimeout(timeout); controllers.current.delete(controller); if (gate.current.current(token)) setBusy((value) => value === "resolve" ? "" : value); }
  }

  async function sendCommand(command: PendingCommand) {
    const token = gate.current.begin("command"); const expectedScope = scopeKey; const controller = new AbortController(); controllers.current.add(controller); const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    setPending(command); setBusy(`${command.operation}:${command.target}`); setError(""); setNotice("");
    try {
      const response = await fetch(`${root}/${encodeURIComponent(command.target)}`, { method: command.operation === "add" ? "PUT" : "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ commandId: command.commandId, expectedRevision: command.expectedRevision }), signal: controller.signal });
      if (!gate.current.current(token) || token.scope !== expectedScope) return;
      if (response.status === 401 || response.status === 403) { endAccess("メンバーを管理する権限が終了しています。"); throw new Error("メンバーを管理する権限が終了しています。"); }
      if (response.status === 409) {
        setPending(null);
        await load(expectedScope);
        if (!gate.current.current(token) || token.scope !== expectedScope) return;
        throw new Error("メンバーが変更されました。再読込した内容を確認してください。");
      }
      if (response.status === 400 || response.status === 404) {
        setPending(null);
        throw new Error(response.status === 404 ? "対象アカウントの状態が変わりました。" : "操作の内容が無効です。画面を再読込してください。");
      }
      if (!response.ok) throw new Error("変更結果を確認できません。同じ操作を再送してください。");
      const value: unknown = await response.json();
      if (!gate.current.current(token) || token.scope !== expectedScope) return;
      const parsed = parseTeamMutation(value);
      if (!parsed || !teamMutationMatchesCommand(parsed, command)) {
        throw new Error("変更結果を確認できません。同じ操作を再送してください。");
      }
      gate.current.invalidate("list"); gate.current.invalidate("resolve");
      setMembers(parsed.members); setRevision(parsed.teamRevision); setPending(null); setCandidate(null); setCandidateEmail(""); setEmail(""); setLoading(false); setAddOpen(false);
      setNotice(command.operation === "add" ? "スタッフを追加しました。" : "スタッフを外しました。");
    } catch (reason) { if (gate.current.current(token)) setError(hostErrorText(reason, "変更結果を確認できません。同じ操作を再送してください。")); }
    finally { window.clearTimeout(timeout); controllers.current.delete(controller); if (gate.current.current(token)) setBusy(""); }
  }

  function add() {
    if (!candidate || candidateEmail !== email.trim() || pending || busy) return;
    void sendCommand({ operation: "add", target: candidate.hostAccountId, commandId: crypto.randomUUID(), expectedRevision: revision });
  }
  function remove(member: NativeMember) {
    if (member.role !== "COHOST" || pending || busy) return;
    void sendCommand({ operation: "remove", target: member.hostAccountId, commandId: crypto.randomUUID(), expectedRevision: revision });
  }

  async function invite() {
    if (busy || pending) return;
    const submitted = email.trim(); if (submitted === "") return;
    const token = gate.current.begin("invitations"); const expectedScope = scopeKey; const controller = new AbortController(); controllers.current.add(controller); const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    setBusy("invite"); setError(""); setNotice("");
    try {
      const response = await fetch(invitationsRoot, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: submitted }), signal: controller.signal });
      if (!gate.current.current(token) || token.scope !== expectedScope) return;
      if (response.status === 401 || response.status === 403 || response.status === 404) { endAccess(response.status === 401 ? "ログインの有効期限が切れました。" : "メンバーを管理する権限が終了しています。"); return; }
      if (response.status === 429) throw new Error("確認回数の上限に達しました。しばらく待ってから再試行してください。");
      if (response.status === 409) {
        const value: unknown = await response.json().catch(() => null);
        if (!gate.current.current(token) || token.scope !== expectedScope) return;
        const reason = typeof value === "object" && value !== null && "error" in value ? (value as { error: unknown }).error : null;
        throw new Error(reason === "already_member" ? "この宛先の人は、すでにメンバーです。" : reason === "too_many_open" ? "招待中が多すぎます。使わない招待を取り消してから、もう一度お試しください。" : "招待を送れませんでした。もう一度お試しください。");
      }
      if (response.status === 400) throw new Error("メールアドレスの形式を確認してください。");
      if (response.status !== 201) throw new Error("招待を送れませんでした。もう一度お試しください。");
      const value: unknown = await response.json();
      if (!gate.current.current(token) || token.scope !== expectedScope) return;
      const created = parseTeamInvitationCreated(value);
      if (!created) throw new Error("招待の結果を確認できませんでした。招待中の一覧を再読込してください。");
      // The same address again replaces the earlier invitation, so the list shows one for it.
      setInvitations((current) => [...current.filter((item) => item.email.toLowerCase() !== created.invitation.email.toLowerCase()), created.invitation]);
      setEmail(""); setAddOpen(false); setNotice("招待を送りました。相手が NIHO アカウントでログインすると参加します。");
    } catch (reason) { if (gate.current.current(token)) setError(hostErrorText(reason, "招待を送れませんでした。もう一度お試しください。")); }
    finally { window.clearTimeout(timeout); controllers.current.delete(controller); if (gate.current.current(token)) setBusy((value) => value === "invite" ? "" : value); }
  }
  async function revokeInvitation(item: TeamInvitationView) {
    if (busy || pending) return;
    const token = gate.current.begin("invitations"); const expectedScope = scopeKey; const controller = new AbortController(); controllers.current.add(controller); const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    setBusy(`revoke:${item.id}`); setError(""); setNotice("");
    try {
      const response = await fetch(`${invitationsRoot}/${encodeURIComponent(item.id)}`, { method: "DELETE", signal: controller.signal });
      if (!gate.current.current(token) || token.scope !== expectedScope) return;
      if (response.status === 401 || response.status === 403) { endAccess(response.status === 401 ? "ログインの有効期限が切れました。" : "メンバーを管理する権限が終了しています。"); return; }
      if (response.status === 404) {
        // Used, taken back or run out meanwhile: show what the team and the list are now.
        setBusy(""); await Promise.all([load(expectedScope), loadInvitations(expectedScope)]);
        throw new Error("この招待は、すでに使われたか、取り消されています。");
      }
      if (response.status !== 204) throw new Error("招待を取り消せませんでした。もう一度お試しください。");
      setInvitations((current) => current.filter((candidate) => candidate.id !== item.id)); setNotice("招待を取り消しました。");
    } catch (reason) { setError(hostErrorText(reason, "招待を取り消せませんでした。もう一度お試しください。")); }
    finally { window.clearTimeout(timeout); controllers.current.delete(controller); setBusy((value) => value === `revoke:${item.id}` ? "" : value); }
  }
  function changeEmail(value: string) {
    gate.current.invalidate("resolve");
    if (busy === "resolve") setBusy("");
    setEmail(value); setCandidate(null); setCandidateEmail(""); setError("");
  }

  if (ended) return <HostTeamMembers providerName={providerName}><TeamError error={error || "メンバーを管理する権限が終了しています。"} onRetry={reloadPage} signedOut={error === HOST_RELOAD_SIGNED_OUT_TEXT} /></HostTeamMembers>;
  const blocked = Boolean(busy) || pending !== null;
  const retry = pending && !busy ? <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-warn-pale p-3 text-body">
    <p>結果が不明です。他の操作は行わず、同じ操作だけを再送してください。</p>
    <button type="button" disabled={Boolean(busy)} onClick={() => void sendCommand(pending)} className={consoleButtonClass("secondary")}>同じ操作を再送</button>
  </div> : null;

  return <HostTeamMembers providerName={providerName} loading={loading} members={members.map(({ hostAccountId, label, role }) => ({ id: hostAccountId, label, role }))}
    selfId={selfId} selfLabel={selfLabel} blocked={blocked} onAdd={() => { setError(""); setNotice(""); setAddOpen(true); }} onRemove={(id) => {
      const member = members.find((item) => item.hostAccountId === id);
      if (member) remove(member);
    }}>
    {addOpen ? <HostTeamAddDialog mode={invitationsEnabled ? "invite" : "native"} email={email} candidate={candidate?.label ?? null}
      busy={busy} blocked={pending !== null} error={error} retry={retry} onEmail={changeEmail} onResolve={resolve}
      onConfirm={invitationsEnabled ? () => void invite() : add} onBack={() => changeEmail(email)}
      onClose={() => { changeEmail(""); setAddOpen(false); }} /> : <><TeamError error={error} onRetry={loadFailed ? reload : undefined} retrying={loading} />{retry}</>}
    <TeamNotice notice={notice} />
    {invitationsEnabled && invitations.length > 0 ? <section aria-label="招待中" className="pt-4">
      <h2 className="text-section">招待中</h2>
      <ul role="list" className="mt-1 divide-y divide-line">
        {invitations.map((item) => <li key={item.id} className="flex min-w-0 items-center gap-4 py-5 sm:gap-5">
          <MessageAvatar name={item.email} className="size-14 text-heading sm:size-16" />
          <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <strong className="block text-label">{item.email}</strong>
            <span className="text-meta text-muted">{INVITATION_STATE_LABEL[item.state]} · {dayJa(item.expiresAt)} まで</span>
          </div>
          <button type="button" disabled={blocked} onClick={() => setRevoking(item)} className={hostActionClass("outline", { small: true })}>取り消す</button>
        </li>)}
      </ul>
    </section> : null}
    {revoking ? <TeamChangeDialog change={{
      title: "この招待を取り消しますか？",
      description: `${revoking.email} に送った招待リンクは使えなくなります。`,
      action: "招待を取り消す",
      confirm: () => void revokeInvitation(revoking),
    }} onClose={() => setRevoking(null)} /> : null}
  </HostTeamMembers>;
}

function LegacyTeamPanel({ providerId, providerName, selfId, selfLabel }: { providerId: string; providerName?: string; selfId?: string; selfLabel?: string }) {
  const [members, setMembers] = useState<ExperienceProviderMember[]>([]); const [email, setEmail] = useState("");
  const [candidate, setCandidate] = useState<ExperienceProviderResolveMemberResponse["candidate"] | null>(null);
  const [candidateEmail, setCandidateEmail] = useState(""); const [busy, setBusy] = useState(""); const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const [ended, setEnded] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const lookup = useRef(0); const root = `/host/api/provider-operations/${encodeURIComponent(providerId)}/members`;
  const load = useCallback(async () => {
    const response = await fetch(root, { cache: "no-store" });
    if (!response.ok) {
      if (response.status === 401 || response.status === 403 || response.status === 404) { setMembers([]); setCandidate(null); setEnded(true); }
      throw new Error(response.status === 401 ? "ログインの有効期限が切れました。" : response.status === 404 || response.status === 403 ? "メンバーを管理する権限が終了しています。" : "メンバーを読み込めませんでした。");
    }
    const value = await response.json() as { members: ExperienceProviderMember[] }; setMembers(value.members);
  }, [root]);
  useEffect(() => {
    const version = ++lookup.current;
    let active = true;
    queueMicrotask(() => {
      if (active) void load().catch((reason) => { if (active && version === lookup.current) { setError(reason instanceof Error ? reason.message : "メンバーを読み込めませんでした。"); setLoadFailed(true); } })
        .finally(() => { if (active) setLoading(false); });
    });
    return () => { active = false; lookup.current += 1; };
  }, [load, providerId]);
  const reload = () => {
    const version = ++lookup.current;
    setError(""); setLoadFailed(false); setLoading(true);
    void load().catch((reason) => { if (version === lookup.current) { setError(reason instanceof Error ? reason.message : "メンバーを読み込めませんでした。"); setLoadFailed(true); } })
      .finally(() => { if (version === lookup.current) setLoading(false); });
  };

  async function resolve(event: React.FormEvent) {
    event.preventDefault(); const submitted = email.trim(); const version = ++lookup.current; setBusy("resolve"); setError(""); setNotice(""); setCandidate(null); setCandidateEmail("");
    try { const response = await fetch(`${root}/resolve`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: submitted }) }); if (version !== lookup.current) return; if (!response.ok) { if (response.status === 401 || response.status === 403) setEnded(true); throw new Error(response.status === 404 ? "一致する登録済みNIHOアカウントが見つかりません。" : response.status === 401 ? "ログインの有効期限が切れました。" : response.status === 403 ? "メンバーを管理する権限が終了しています。" : "アカウントを確認できませんでした。"); } const value = await response.json() as ExperienceProviderResolveMemberResponse; if (version !== lookup.current || submitted !== email.trim()) return; setCandidate(value.candidate); setCandidateEmail(submitted); }
    catch (reason) { if (version === lookup.current) setError(reason instanceof Error ? reason.message : "アカウントを確認できませんでした。"); } finally { if (version === lookup.current) setBusy(""); }
  }
  async function add() {
    if (!candidate || candidateEmail !== email.trim() || busy) return; setBusy(`add:${candidate.userId}`); setError(""); setNotice("");
    try { const response = await fetch(`${root}/${encodeURIComponent(candidate.userId)}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ role: "COHOST" }) }); if (!response.ok) { if (response.status === 401 || response.status === 403 || response.status === 404) setEnded(true); throw new Error(response.status === 401 ? "ログインの有効期限が切れました。" : response.status === 404 || response.status === 403 ? "権限または候補の状態が変わりました。現在のメンバーを確認してください。" : "スタッフを追加できませんでした。"); } await load(); setCandidate(null); setCandidateEmail(""); setEmail(""); setAddOpen(false); setNotice("現在のメンバーにスタッフを追加しました。"); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "スタッフを追加できませんでした。"); } finally { setBusy(""); }
  }
  async function remove(member: ExperienceProviderMember) {
    if (member.role !== "COHOST" || busy) return;
    setBusy(`remove:${member.userId}`); setError(""); setNotice("");
    try { const response = await fetch(`${root}/${encodeURIComponent(member.userId)}`, { method: "DELETE" }); if (!response.ok && response.status !== 204) { if (response.status === 401 || response.status === 403 || response.status === 404) setEnded(true); throw new Error(response.status === 401 ? "ログインの有効期限が切れました。" : response.status === 404 || response.status === 403 ? "権限またはメンバーの状態が変わりました。現在のメンバーを確認してください。" : "スタッフを外せませんでした。"); } await load(); setNotice("現在のメンバーからスタッフを外しました。"); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "スタッフを外せませんでした。"); } finally { setBusy(""); }
  }
  function changeEmail(value: string) {
    lookup.current += 1;
    if (busy === "resolve") setBusy("");
    setEmail(value); setCandidate(null); setCandidateEmail(""); setError("");
  }

  if (ended) return <HostTeamMembers providerName={providerName}><TeamError error={error || "メンバーを管理する権限が終了しています。"} onRetry={reloadPage} signedOut={error === HOST_RELOAD_SIGNED_OUT_TEXT} /></HostTeamMembers>;
  return <HostTeamMembers providerName={providerName} loading={loading} members={members.map(({ userId, displayName, role }) => ({ id: userId, label: displayName, role }))}
    selfId={selfId} selfLabel={selfLabel} blocked={Boolean(busy)} onAdd={() => { setError(""); setNotice(""); setAddOpen(true); }} onRemove={(id) => {
      const member = members.find((item) => item.userId === id);
      if (member) void remove(member);
    }}>
    {addOpen ? <HostTeamAddDialog mode="legacy" email={email} candidate={candidate?.displayName ?? null} busy={busy} error={error}
      onEmail={changeEmail} onResolve={resolve} onConfirm={() => void add()} onBack={() => changeEmail(email)}
      onClose={() => { changeEmail(""); setAddOpen(false); }} /> : <TeamError error={error} onRetry={loadFailed ? reload : undefined} retrying={loading} />}
    <TeamNotice notice={notice} />
  </HostTeamMembers>;
}
