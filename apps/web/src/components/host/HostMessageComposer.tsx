"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { draftReplyEnglish } from "@/host/actions";
import { MESSAGE_TEXT_LIMIT, replyDraftState } from "@/host/messages";
import type { HostThread } from "@/host/types";
import { HostIcon } from "./HostIcon";
import { useReplyDraft } from "./ReplyDraftFields";
import { EMPTY_MESSAGE_DRAFT, type MessageDraftStore, type ReplyAttempt, useMessageSendState } from "./HostMessageDrafts";
import { honorificName, useAutosizeTextarea } from "./HostMessageUI";

export interface ReplyInput {
  japanese: string;
  english: string;
  /** The same payload reuses this id after a failed request. */
  commandId: string;
}

export type SendReply = (reply: ReplyInput) => Promise<string | null>;

// 入力欄は高さ 56px の丸い欄（決めごとは 56〜64px。低い画面で会話を広く使うため下限）。送る・英語にするは 44px 以上（#842）。葉色の主ボタンはこの欄に1つだけ。
const FIELD_SHELL = "flex min-w-0 flex-wrap items-end rounded-[32px] border border-line-strong bg-canvas focus-within:border-ink";
const FIELD_TEXTAREA = "min-h-14 min-w-0 flex-1 resize-none overflow-y-auto bg-transparent py-4 pr-2 pl-5 text-body outline-none placeholder:text-muted md:pl-7";
const SEND_BUTTON = "m-1.5 grid size-11 shrink-0 place-items-center rounded-full bg-leaf text-ink transition-colors hover:bg-leaf-hover disabled:bg-sand disabled:text-muted";
const TEXT_BUTTON = "inline-flex min-h-11 items-center text-meta text-muted underline decoration-line-strong underline-offset-[3px] hover:decoration-current";
const TRANSLATE_BUTTON = "m-1.5 inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-full bg-leaf px-4 text-action-sm text-ink transition-colors hover:bg-leaf-hover disabled:bg-sand disabled:text-muted";

function SendArrow({ disabled, busy }: { disabled: boolean; busy: boolean }) {
  return (
    <button type="submit" aria-label="送る" disabled={disabled || busy} className={SEND_BUTTON}>
      {busy ? <span aria-hidden="true" className="size-3.5 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none" /> : <HostIcon name="chevronUp" className="size-5" />}
    </button>
  );
}

function ComposerStatus({ problem, sent }: { problem: string | null; sent: boolean }) {
  return (
    <>
      {problem ? <p role="alert" className="px-6 pt-2 text-meta font-strong text-danger">{problem}</p> : null}
      <p role="status" className={sent ? "px-6 pt-2 text-meta font-strong text-moss" : "sr-only"}>{sent ? "送りました" : ""}</p>
    </>
  );
}

/**
 * 書きかけは会話ごとに `drafts`（この画面のメモリ）へ残す。会話を移って戻っても消えず、送れたときだけ消える。
 * 失敗や結果不明のあとの再送が同じ返信になるよう、同じ内容の `commandId` も一緒に残す。
 */
export function HostMessageComposer({ thread, providerId, drafts, onSend }: { thread: HostThread; providerId: string; drafts: MessageDraftStore; onSend: SendReply }) {
  return thread.guestLanguage === "ja" ? <JapaneseComposer thread={thread} drafts={drafts} onSend={onSend} /> : <EnglishComposer thread={thread} providerId={providerId} drafts={drafts} onSend={onSend} />;
}

function JapaneseComposer({ thread, drafts, onSend }: { thread: HostThread; drafts: MessageDraftStore; onSend: SendReply }) {
  const [text, setText] = useState(() => drafts.read(thread.id)?.japanese ?? "");
  const [sent, setSent] = useState(false);
  const sendState = useMessageSendState(drafts, thread.id);
  const sending = sendState.status === "sending";
  const problem = sendState.status === "failed" ? sendState.problem : null;
  const attempt = useRef<ReplyAttempt | null>(drafts.read(thread.id)?.attempt ?? null);
  const field = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  useAutosizeTextarea(field, text);
  useEffect(() => { drafts.write(thread.id, { ...EMPTY_MESSAGE_DRAFT, japanese: text, attempt: attempt.current }); }, [drafts, thread.id, text]);
  const handledSend = useRef(sendState.status === "sent" ? sendState.attempt.commandId : null);
  useEffect(() => {
    if (sendState.status !== "sent" || handledSend.current === sendState.attempt.commandId) return;
    handledSend.current = sendState.attempt.commandId;
    if (text.trim() === sendState.attempt.payload) {
      attempt.current = null;
      setText("");
      field.current?.focus();
    }
    setSent(true);
  }, [sendState, text]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const payload = text.trim();
    if (!payload || sending) return;
    const current = attempt.current?.payload === payload ? attempt.current : { payload, commandId: crypto.randomUUID() };
    attempt.current = current;
    drafts.write(thread.id, { ...EMPTY_MESSAGE_DRAFT, japanese: text, attempt: current });
    if (!drafts.beginSend(thread.id, current)) return;
    const failed = await onSend({ japanese: payload, english: "", commandId: current.commandId });
    drafts.finishSend(thread.id, current.commandId, failed);
  };

  return (
    <form onSubmit={(event) => void submit(event)} aria-label="返信" aria-busy={sending || undefined} className="shrink-0 bg-canvas px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] md:px-10 md:pb-6">
      <div className={FIELD_SHELL}>
        <label htmlFor={id} className="sr-only">{honorificName(thread.guest)}へ返信</label>
        <textarea ref={field} id={id} rows={1} maxLength={MESSAGE_TEXT_LIMIT} value={text} readOnly={sending} placeholder="返信を書く" onChange={(event) => { setText(event.currentTarget.value); setSent(false); }} className={FIELD_TEXTAREA} />
        <SendArrow disabled={!text.trim()} busy={sending} />
      </div>
      {text.trim() ? <p className="px-6 pt-2 text-meta text-muted">メールで届きます</p> : null}
      <ComposerStatus problem={problem} sent={sent} />
    </form>
  );
}

function EnglishComposer({ thread, providerId, drafts, onSend }: { thread: HostThread; providerId: string; drafts: MessageDraftStore; onSend: SendReply }) {
  const [stored] = useState(() => drafts.read(thread.id));
  const [direct, setDirect] = useState(stored?.direct ?? false);
  const [sent, setSent] = useState(false);
  const sendState = useMessageSendState(drafts, thread.id);
  const sending = sendState.status === "sending";
  const problem = sendState.status === "failed" ? sendState.problem : null;
  const attempt = useRef<ReplyAttempt | null>(stored?.attempt ?? null);
  const japaneseField = useRef<HTMLTextAreaElement>(null);
  const englishField = useRef<HTMLTextAreaElement>(null);
  const draft = useReplyDraft((japanese) => draftReplyEnglish({ providerId, threadId: thread.id, japanese }), { initial: stored ? { japanese: stored.japanese, english: stored.english, madeFrom: stored.madeFrom } : undefined, onChange: () => setSent(false), preserveSourceUntilEdited: true });
  const { canSend } = replyDraftState(draft);
  useAutosizeTextarea(japaneseField, draft.japanese);
  useAutosizeTextarea(englishField, draft.english, direct ? 148 : 132);
  useEffect(() => {
    drafts.write(thread.id, { japanese: draft.japanese, english: draft.english, madeFrom: draft.madeFrom, direct, attempt: attempt.current });
  }, [drafts, thread.id, draft.japanese, draft.english, draft.madeFrom, direct]);
  const handledSend = useRef(sendState.status === "sent" ? sendState.attempt.commandId : null);
  useEffect(() => {
    if (sendState.status !== "sent" || handledSend.current === sendState.attempt.commandId) return;
    handledSend.current = sendState.attempt.commandId;
    if (JSON.stringify([draft.japanese.trim(), draft.english.trim()]) === sendState.attempt.payload) {
      attempt.current = null;
      draft.clear();
      setDirect(false);
    }
    setSent(true);
  }, [sendState, draft.japanese, draft.english, draft.clear]);

  const startDirect = () => {
    setDirect(true);
    requestAnimationFrame(() => englishField.current?.focus());
  };
  const backToJapanese = () => {
    setDirect(false);
    requestAnimationFrame(() => japaneseField.current?.focus());
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSend || draft.drafting || sending) return;
    const payload = JSON.stringify([draft.japanese.trim(), draft.english.trim()]);
    const current = attempt.current?.payload === payload ? attempt.current : { payload, commandId: crypto.randomUUID() };
    attempt.current = current;
    drafts.write(thread.id, { japanese: draft.japanese, english: draft.english, madeFrom: draft.madeFrom, direct, attempt: current });
    if (!drafts.beginSend(thread.id, current)) return;
    const failed = await onSend({ japanese: draft.japanese, english: draft.english, commandId: current.commandId });
    drafts.finishSend(thread.id, current.commandId, failed);
  };

  const makeLabel = draft.drafting ? "英語にしています…" : "英語にする";
  return (
    <form onSubmit={(event) => void submit(event)} aria-label="返信" aria-busy={draft.drafting || sending || undefined} className="shrink-0 bg-canvas px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] md:px-10 md:pb-6">
      {draft.error ? <p role="alert" className="px-6 pb-2 text-meta font-strong text-danger">{draft.error}</p> : null}
      <div className={FIELD_SHELL}>
        {direct ? (
          <>
            <label htmlFor={draft.ids.english} className="sr-only">{honorificName(thread.guest)}に届く英語</label>
            <textarea ref={englishField} id={draft.ids.english} lang="en" rows={1} maxLength={MESSAGE_TEXT_LIMIT} value={draft.english} readOnly={sending || draft.drafting} placeholder="英語で書く" onChange={(event) => draft.setEnglish(event.currentTarget.value)} className={FIELD_TEXTAREA} />
            <SendArrow disabled={!canSend} busy={sending} />
          </>
        ) : (
          <>
            <label htmlFor={draft.ids.japanese} className="sr-only">日本語で書く</label>
            <textarea ref={japaneseField} id={draft.ids.japanese} lang="ja" rows={1} maxLength={MESSAGE_TEXT_LIMIT} value={draft.japanese} readOnly={sending} placeholder="日本語で書く" onChange={(event) => draft.setJapanese(event.currentTarget.value)} className={FIELD_TEXTAREA} />
            {draft.hasEnglish && !draft.stale ? <SendArrow disabled={!canSend || draft.drafting} busy={sending} /> : <button type="button" disabled={!draft.japanese.trim() || draft.drafting || sending} onClick={() => void draft.makeEnglish()} className={TRANSLATE_BUTTON}>{draft.drafting ? <span aria-hidden="true" className="size-3.5 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none" /> : null}{makeLabel}</button>}
            {draft.hasEnglish ? (
              <div className="mx-3 mb-2 basis-full rounded-[22px] bg-sand px-4 py-3">
                <p className={`text-meta font-strong ${draft.stale ? "text-warn" : "text-moss"}`}>{`${honorificName(thread.guest)}に届く英語`}</p>
                {draft.editing ? <textarea ref={englishField} id={draft.ids.english} aria-label={`${honorificName(thread.guest)}に届く英語`} lang="en" rows={1} maxLength={MESSAGE_TEXT_LIMIT} value={draft.english} readOnly={sending || draft.drafting} onChange={(event) => draft.setEnglish(event.currentTarget.value)} className="mt-1 max-h-[132px] min-h-12 w-full resize-none overflow-y-auto bg-transparent text-body outline-none" /> : <p lang="en" className="mt-1 max-h-[132px] overflow-y-auto whitespace-pre-wrap text-body [overflow-wrap:anywhere]">{draft.english}</p>}
                <div className="mt-1 flex gap-4">{draft.editing ? null : <button type="button" onClick={draft.writeEnglish} disabled={draft.drafting || sending} className={TEXT_BUTTON}>直す</button>}{!draft.stale ? <button type="button" disabled={!draft.japanese.trim() || draft.drafting || sending} onClick={() => void draft.makeEnglish()} className={TEXT_BUTTON}>作り直す</button> : null}</div>
              </div>
            ) : null}
          </>
        )}
      </div>
      {draft.stale ? <p role="status" className="px-6 pt-2 text-meta font-strong text-warn">日本語が変わりました</p> : null}
      <div className="flex flex-wrap items-center justify-between gap-x-4 px-6 pt-1">
        <p className="text-meta text-muted">{honorificName(thread.guest)}にはメールで届きます</p>
        {direct
          ? <button type="button" onClick={backToJapanese} disabled={sending} className={TEXT_BUTTON}>日本語で書く</button>
          : <button type="button" onClick={startDirect} disabled={draft.drafting || sending} className={TEXT_BUTTON}>英語で書く</button>}
      </div>
      <ComposerStatus problem={problem} sent={sent} />
    </form>
  );
}
