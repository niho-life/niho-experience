"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { providerRoleLabel, type HostProviderRole } from "@/lib/host/providers";
import { HostConfirmDialog } from "./HostConfirmDialog";
import { HostIcon } from "./HostIcon";
import { MessageAvatar } from "./HostMessageUI";
import { consoleButtonClass } from "./host-ui";
import { PageHead } from "./ui";

export type TeamMemberSummary = { id: string; label: string; role: HostProviderRole };

const ADD_BUTTON = "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-ink px-5 text-sm font-extrabold whitespace-nowrap text-white hover:bg-black disabled:opacity-50";
const ICON_BUTTON = "grid size-11 shrink-0 place-items-center rounded-full bg-sand hover:bg-line";

type ConfirmTeamChange = {
  title: string;
  description: string;
  action: string;
  confirm: () => void;
};

export function TeamChangeDialog({ change, onClose }: { change: ConfirmTeamChange; onClose: () => void }) {
  const cancel = useRef<HTMLButtonElement>(null);
  return <HostConfirmDialog title={change.title} description={change.description} focusRef={cancel} stayRef={cancel} onClose={onClose} onConfirm={change.confirm}
    confirm={<button type="submit" className={`${consoleButtonClass("secondary", "lg")} border-danger/30 text-danger hover:bg-danger-pale`}>{change.action}</button>} />;
}

function MemberActions({ label, blocked, onRemove }: { label: string; blocked?: boolean; onRemove: () => void }) {
  const details = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);
  const close = () => {
    if (details.current) details.current.open = false;
    trigger.current?.focus();
  };
  return <details ref={details} className="relative shrink-0 self-start sm:absolute sm:top-4 sm:right-4"
    onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}
    onKeyDown={(event) => {
      if (event.key === "Escape" && details.current?.open) { event.preventDefault(); close(); }
    }}>
    <summary ref={trigger} aria-label={`${label}の操作`} className={`${ICON_BUTTON} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}><span aria-hidden="true" className="text-xl leading-none">…</span></summary>
    <div className="absolute top-full right-0 z-10 mt-1 w-max rounded-xl bg-canvas p-1.5 shadow-card">
      <button type="button" disabled={blocked} aria-haspopup="dialog" onClick={() => { close(); onRemove(); }} className="min-h-11 rounded-lg px-3 text-left text-sm font-bold text-danger hover:bg-danger-pale disabled:opacity-50">スタッフから外す</button>
    </div>
  </details>;
}

export function HostTeamMembers({ providerName, members = [], selfId, loading, blocked, onAdd, onRemove, children }: {
  providerName?: string;
  members?: readonly TeamMemberSummary[];
  selfId?: string;
  loading?: boolean;
  blocked?: boolean;
  onAdd?: () => void;
  onRemove?: (id: string) => void;
  children?: ReactNode;
}) {
  const [removingId, setRemovingId] = useState<string | null>(null);
  const removedFrom = useRef<string | null>(null);
  const add = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const id = removedFrom.current;
    if (id && !members.some((member) => member.id === id)) {
      removedFrom.current = null;
      if (document.activeElement === document.body) add.current?.focus();
    }
  }, [members]);
  const removing = members.find((member) => member.id === removingId && member.role === "COHOST");
  return <div data-host-members className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-y-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-x-6 sm:gap-y-7">
    <div className="min-w-0">
      <PageHead title="メンバー" />
      {providerName ? <p className="-mt-2 text-ink-soft [overflow-wrap:anywhere]">{providerName} を一緒に運営する人です。</p> : null}
    </div>
    {onAdd ? <button ref={add} data-team-add-trigger type="button" onClick={onAdd} disabled={blocked} aria-haspopup="dialog" className={`${ADD_BUTTON} row-start-3 w-full sm:col-start-2 sm:row-start-1 sm:w-auto sm:self-end`}><HostIcon name="plus" className="size-4" />メンバーを追加</button> : null}
    <div className="row-start-2 min-w-0 space-y-4 sm:col-span-2">
      {loading ? <p role="status" className="text-sm text-muted">メンバーを読み込んでいます…</p> : null}
      {members.length > 0 ? <ul role="list" aria-label="メンバー" className="grid grid-cols-[minmax(0,1fr)] gap-3.5 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3">
        {members.map((member) => <li key={member.id} className="relative flex min-w-0 items-center gap-3.5 rounded-[22px] bg-canvas p-3.5 shadow-card sm:min-h-[210px] sm:flex-col sm:items-start sm:gap-3 sm:p-5">
          <MessageAvatar name={member.label} className="size-12 text-lg sm:size-[76px] sm:text-3xl" />
          <div className="min-w-0 flex-1 sm:flex-none">
            <strong className="block leading-snug [overflow-wrap:anywhere] sm:text-lg">{member.label}{member.id === selfId ? <span className="ml-2 inline-block rounded-full bg-sand px-2 py-0.5 align-middle text-xs font-bold text-ink-soft">あなた</span> : null}</strong>
            {members.length > 1 ? <p className="mt-1 text-sm text-muted sm:mt-4"><b className="text-ink">{providerRoleLabel(member.role)}</b> · <span className="sr-only">担当：</span>すべての体験</p> : null}
          </div>
          {onRemove && member.role === "COHOST" ? <MemberActions label={member.label} blocked={blocked} onRemove={() => setRemovingId(member.id)} /> : null}
        </li>)}
        {onAdd && !blocked && members.length === 1 ? <li className="hidden sm:block">
          <button type="button" onClick={onAdd} aria-haspopup="dialog" className="flex size-full min-h-[210px] flex-col items-start justify-center gap-2 rounded-[22px] bg-sand p-5 text-left hover:bg-line">
            <span className="mb-2 grid size-12 place-items-center rounded-full bg-canvas shadow-card"><HostIcon name="plus" className="size-5" /></span>
            <strong>一緒に運営する人を追加</strong>
          </button>
        </li> : null}
      </ul> : null}
    </div>
    {children ? <div className="min-w-0 space-y-4 sm:col-span-2">{children}</div> : null}
    {removing && onRemove ? <TeamChangeDialog change={{
      title: `${removing.label}さんをスタッフから外しますか？`,
      description: "このホストの体験・予約・予約者情報を見られなくなります。あとでまた追加できます。",
      action: "外す",
      confirm: () => { removedFrom.current = removing.id; onRemove(removing.id); },
    }} onClose={() => setRemovingId(null)} /> : null}
  </div>;
}

const ROLE_ACCESS = [
  { title: "スタッフができること", items: ["開催枠の編集", "予約の確認", "予約者への返信"] },
  { title: "オーナーだけができること", items: ["原稿・料金・公開", "売上・受取口座", "取消・返金・設定"] },
] as const;

export function HostTeamAddDialog({ mode, email, candidate, busy, blocked, error, retry, onEmail, onResolve, onConfirm, onBack, onClose }: {
  mode: "native" | "legacy" | "invite";
  email: string;
  candidate: string | null;
  busy: string;
  blocked?: boolean;
  error: string;
  retry?: ReactNode;
  onEmail: (value: string) => void;
  onResolve?: (event: FormEvent<HTMLFormElement>) => void;
  onConfirm: () => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const confirmation = useRef<HTMLHeadingElement>(null);
  const [invitationStep, setInvitationStep] = useState(false);
  const inviting = mode === "invite";
  const confirmed = invitationStep || candidate !== null;
  // Looking up a recipient can be cancelled. Leave the result of a submitted change visible until it settles.
  const saving = Boolean(busy && busy !== "resolve");
  useEffect(() => {
    const element = dialog.current;
    const origin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const addTrigger = element?.closest("[data-host-members]")?.querySelector<HTMLButtonElement>("[data-team-add-trigger]");
    if (element && !element.open) element.showModal();
    return () => {
      if (element?.open) element.close();
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body) return;
        (origin?.isConnected && origin !== document.body ? origin : addTrigger)?.focus({ preventScroll: true });
      });
    };
  }, []);
  useEffect(() => {
    if (confirmed) confirmation.current?.focus();
    else field.current?.focus();
  }, [confirmed]);

  return <dialog ref={dialog} aria-labelledby={`${id}-title`} onCancel={(event) => { event.preventDefault(); if (!saving) onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}
    className="m-auto max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-[560px] overflow-hidden rounded-[24px] bg-canvas p-0 text-ink shadow-card backdrop:bg-ink/40">
    <div className="flex max-h-[inherit] flex-col">
      <div className="grid grid-cols-[44px_minmax(0,1fr)_44px] items-center px-3 pt-3 sm:px-5">
        <button type="button" onClick={onClose} disabled={saving} aria-label="閉じる" className={ICON_BUTTON}><HostIcon name="close" /></button>
        <h2 id={`${id}-title`} className="text-center text-base font-bold">メンバーを追加</h2>
      </div>
      <form onSubmit={(event) => {
        event.preventDefault();
        if (busy || blocked || !email.trim()) return;
        if (confirmed) onConfirm();
        else if (inviting) setInvitationStep(true);
        else onResolve?.(event);
      }} className="flex min-h-0 flex-col">
        <div className="min-h-0 overflow-y-auto overscroll-contain px-4 py-4 sm:px-8">
          {confirmed ? <>
            <h3 ref={confirmation} tabIndex={-1} className="text-lg font-extrabold [overflow-wrap:anywhere] focus:outline-none sm:text-xl">{inviting ? "このメールアドレスに招待を送りますか？" : "この人をスタッフに追加しますか？"}</h3>
            <div className="my-4 flex min-w-0 items-center gap-3 rounded-2xl bg-sand p-3">
              {candidate ? <MessageAvatar name={candidate} className="size-11 text-base" /> : null}
              <div className="min-w-0 [overflow-wrap:anywhere]">
                {candidate ? <strong className="block">{candidate}</strong> : null}
                <span className="text-sm text-muted">{email.trim()}</span>
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 sm:gap-3">
              {ROLE_ACCESS.map(({ title, items }, index) => <div key={title} className="rounded-xl bg-sand px-3 py-2.5 text-sm">
                <p className="mb-1 font-extrabold">{title}</p>
                <ul className="space-y-0.5">
                  {items.map((item) => <li key={item} className="flex items-center gap-2 text-ink-soft">
                    {index === 0 ? <HostIcon name="check" className="size-4 shrink-0 text-moss" /> : <span aria-hidden="true" className="w-4 shrink-0 text-center">−</span>}{item}
                  </li>)}
                </ul>
              </div>)}
            </div>
            <p className="mt-3 text-sm text-muted">担当は「すべての体験」になります。</p>
          </> : <>
            <h3 className="text-lg font-extrabold sm:text-xl">{inviting ? "招待する人のメールアドレスは？" : "追加する人の NIHO アカウントは？"}</h3>
            <p className="mt-1 text-sm text-ink-soft">{inviting ? "相手は招待メールのリンクから NIHO アカウントでログインすると参加できます。" : "NIHO アカウントに登録しているメールアドレスを入れてください。"}</p>
            <label className="mt-4 block text-sm font-bold">メールアドレス<input ref={field} type="email" required maxLength={mode === "legacy" ? 320 : 254} autoComplete="off" value={email} disabled={blocked || saving}
              onChange={(event) => onEmail(event.target.value)} className="mt-1 min-h-12 w-full min-w-0 rounded-xl border border-line-strong px-3 text-base" /></label>
            <p className="mt-2 text-xs text-muted">{inviting ? "招待リンクは7日間、1回だけ使えます。" : <>追加できるのは NIHO に登録済みの人だけです。この画面から相手にメールは届きません。{mode === "native" ? "確認は1時間に12回までです。" : null}</>}</p>
          </>}
          {busy ? <p role="status" className="sr-only">{busy === "resolve" ? "アカウントを確認しています…" : inviting ? "招待を送っています…" : "スタッフを追加しています…"}</p> : null}
          {error ? <p role="alert" className="mt-3 rounded-xl bg-danger-pale p-3 text-sm text-danger">{error}</p> : null}
          {retry}
        </div>
        <div className={`flex shrink-0 flex-wrap items-center gap-2 px-4 pt-1 pb-4 sm:px-8 sm:pb-6 ${confirmed ? "justify-between" : "justify-end"}`}>
          {confirmed ? <button type="button" disabled={saving || blocked} onClick={() => { setInvitationStep(false); onBack(); }} className={consoleButtonClass("ghost", "lg")}>戻る</button> : null}
          <button type="submit" disabled={!email.trim() || Boolean(busy) || blocked} className={ADD_BUTTON}>
            {confirmed ? inviting ? (saving ? "送信中…" : "招待を送る") : (saving ? "追加中…" : "スタッフに追加") : busy === "resolve" ? "確認中…" : "次へ"}
          </button>
        </div>
      </form>
    </div>
  </dialog>;
}
