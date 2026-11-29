"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { draftReplyEnglish } from "@/host/actions";
import { MESSAGE_TEXT_LIMIT, replyDraftState } from "@/host/messages";
import type { HostThread } from "@/host/types";
import { HostIcon } from "./HostIcon";
import { useReplyDraft } from "./ReplyDraftFields";
import { honorificName, useAutosizeTextarea } from "./HostMessageUI";

export interface ReplyInput {
  japanese: string;
  english: string;
  /** The same payload reuses this id after a failed request. */
  commandId: string;
}

export type SendReply = (reply: ReplyInput) => Promise<string | null>;

const SEND_BUTTON = "m-[5px] grid size-[37px] shrink-0 place-items-center rounded-full bg-leaf text-ink transition-colors hover:bg-leaf-hover disabled:bg-sand disabled:text-muted";
const TEXT_BUTTON = "inline-flex min-h-7 items-center text-xs font-extrabold text-ink-soft underline decoration-line-strong underline-offset-[3px] hover:decoration-current";
const TRANSLATE_BUTTON = "m-[5px] inline-flex h-[37px] shrink-0 items-center justify-center gap-1.5 rounded-full bg-leaf px-3.5 text-[0.8125rem] font-extrabold text-ink transition-colors hover:bg-leaf-hover disabled:bg-sand disabled:text-muted";

function SendArrow({ disabled, busy }: { disabled: boolean; busy: boolean }) {
  return (
    <button type="submit" aria-label="送る" disabled={disabled || busy} className={SEND_BUTTON}>
      {busy ? <span aria-hidden="true" className="size-3.5 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none" /> : <HostIcon name="chevronUp" className="size-[18px]" />}
    </button>
  );
}

function ComposerStatus({ problem, sent }: { problem: string | null; sent: boolean }) {
  return (
    <>
      {problem ? <p role="alert" className="px-4 pt-1.5 text-[0.78125rem] leading-normal font-extrabold text-danger">{problem}</p> : null}
      <p role="status" className={sent ? "px-4 pt-1 text-[0.78125rem] leading-normal font-extrabold text-moss" : "sr-only"}>{sent ? "送りました" : ""}</p>
    </>
  );
}

export function HostMessageComposer({ thread, providerId, onSend }: { thread: HostThread; providerId: string; onSend: SendReply }) {
  return thread.guestLanguage === "ja" ? <JapaneseComposer thread={thread} onSend={onSend} /> : <EnglishComposer thread={thread} providerId={providerId} onSend={onSend} />;
}

function JapaneseComposer({ thread, onSend }: { thread: HostThread; onSend: SendReply }) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const attempt = useRef<{ payload: string; commandId: string } | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  useAutosizeTextarea(field, text);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const payload = text.trim();
    if (!payload || sending) return;
    if (attempt.current?.payload !== payload) attempt.current = { payload, commandId: crypto.randomUUID() };
    setSending(true);
    setProblem(null);
    const failed = await onSend({ japanese: payload, english: "", commandId: attempt.current.commandId });
    setSending(false);
    if (failed) return setProblem(failed);
    attempt.current = null;
    setText("");
    setSent(true);
    field.current?.focus();
  };

  return (
    <form onSubmit={(event) => void submit(event)} aria-label="返信" aria-busy={sending || undefined} className="shrink-0 bg-canvas px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-6 md:pb-5">
      <div className="flex min-w-0 flex-wrap items-end rounded-[25px] border-[1.5px] border-line-strong bg-canvas focus-within:border-ink">
        <label htmlFor={id} className="sr-only">{honorificName(thread.guest)}へ返信</label>
        <textarea ref={field} id={id} rows={1} maxLength={MESSAGE_TEXT_LIMIT} value={text} readOnly={sending} placeholder={`${honorificName(thread.guest)}へ返信`} onChange={(event) => { setText(event.currentTarget.value); setSent(false); }} className="min-h-[47px] min-w-0 flex-1 resize-none overflow-y-auto bg-transparent py-[11px] pr-1 pl-4 text-base leading-[1.55] outline-none placeholder:text-muted" />
        <SendArrow disabled={!text.trim()} busy={sending} />
        {text.trim() ? <p className="basis-full px-4 pb-2 text-xs text-muted">メールで届きます</p> : null}
      </div>
      <ComposerStatus problem={problem} sent={sent} />
    </form>
  );
}

function EnglishComposer({ thread, providerId, onSend }: { thread: HostThread; providerId: string; onSend: SendReply }) {
  const [direct, setDirect] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const attempt = useRef<{ payload: string; commandId: string } | null>(null);
  const japaneseField = useRef<HTMLTextAreaElement>(null);
  const englishField = useRef<HTMLTextAreaElement>(null);
  const draft = useReplyDraft((japanese) => draftReplyEnglish({ providerId, threadId: thread.id, japanese }), { onChange: () => setSent(false), preserveSourceUntilEdited: true });
  const { canSend } = replyDraftState(draft);
  useAutosizeTextarea(japaneseField, draft.japanese);
  useAutosizeTextarea(englishField, draft.english, direct ? 148 : 132);

  const startDirect = () => {
    setDirect(true);
    draft.writeEnglish();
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
    if (attempt.current?.payload !== payload) attempt.current = { payload, commandId: crypto.randomUUID() };
    setSending(true);
    setProblem(null);
    const failed = await onSend({ japanese: draft.japanese, english: draft.english, commandId: attempt.current.commandId });
    setSending(false);
    if (failed) return setProblem(failed);
    attempt.current = null;
    draft.clear();
    setDirect(false);
    setSent(true);
    requestAnimationFrame(() => japaneseField.current?.focus());
  };

  const makeLabel = draft.drafting ? "英語にしています…" : "英語にする";
  return (
    <form onSubmit={(event) => void submit(event)} aria-label="返信" aria-busy={draft.drafting || sending || undefined} className="shrink-0 bg-canvas px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-6 md:pb-5">
      {draft.error ? <p role="alert" className="px-4 pb-1.5 text-[0.78125rem] leading-normal font-extrabold text-danger">{draft.error}</p> : null}
      <div className="flex min-w-0 flex-wrap items-end rounded-[25px] border-[1.5px] border-line-strong bg-canvas focus-within:border-ink">
        {direct ? (
          <>
            <label htmlFor={draft.ids.english} className="sr-only">{honorificName(thread.guest)}に届く英語</label>
            <textarea ref={englishField} id={draft.ids.english} lang="en" rows={1} maxLength={MESSAGE_TEXT_LIMIT} value={draft.english} readOnly={sending || draft.drafting} placeholder={`${thread.guest}へ英語で返信`} onChange={(event) => draft.setEnglish(event.currentTarget.value)} className="min-h-[47px] min-w-0 flex-1 resize-none overflow-y-auto bg-transparent py-[11px] pr-1 pl-4 text-base leading-[1.55] outline-none placeholder:text-muted" />
            <SendArrow disabled={!canSend} busy={sending} />
            <div className="basis-full px-4 pb-2"><button type="button" onClick={backToJapanese} disabled={sending} className={TEXT_BUTTON}>日本語で書く</button></div>
          </>
        ) : (
          <>
            <label htmlFor={draft.ids.japanese} className="sr-only">日本語で書く</label>
            <textarea ref={japaneseField} id={draft.ids.japanese} lang="ja" rows={1} maxLength={MESSAGE_TEXT_LIMIT} value={draft.japanese} readOnly={sending} placeholder={`${honorificName(thread.guest)}へ返信`} onChange={(event) => draft.setJapanese(event.currentTarget.value)} className="min-h-[47px] min-w-0 flex-1 resize-none overflow-y-auto bg-transparent py-[11px] pr-1 pl-4 text-base leading-[1.55] outline-none placeholder:text-muted" />
            {draft.hasEnglish && !draft.stale ? <SendArrow disabled={!canSend || draft.drafting} busy={sending} /> : <button type="button" disabled={!draft.japanese.trim() || draft.drafting || sending} onClick={() => void draft.makeEnglish()} className={TRANSLATE_BUTTON}>{draft.drafting ? <span aria-hidden="true" className="size-3.5 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none" /> : null}{makeLabel}</button>}
            {draft.hasEnglish ? (
              <div className={`mx-2 mb-1 basis-full rounded-[17px] px-3 py-2 ${draft.stale ? "bg-sand" : "bg-leaf-pale"}`}>
                <p className={`text-xs font-extrabold ${draft.stale ? "text-warn" : "text-moss"}`}>{`${honorificName(thread.guest)}に届く英語`}</p>
                {draft.editing ? <textarea ref={englishField} id={draft.ids.english} aria-label={`${honorificName(thread.guest)}に届く英語`} lang="en" rows={1} maxLength={MESSAGE_TEXT_LIMIT} value={draft.english} readOnly={sending || draft.drafting} onChange={(event) => draft.setEnglish(event.currentTarget.value)} className="mt-0.5 max-h-[132px] min-h-[47px] w-full resize-none overflow-y-auto bg-transparent text-base leading-[1.55] outline-none" /> : <p lang="en" className="mt-0.5 max-h-[132px] overflow-y-auto whitespace-pre-wrap text-[0.90625rem] leading-[1.55] [overflow-wrap:anywhere]">{draft.english}</p>}
                <div className="mt-1 flex gap-3">{draft.editing ? null : <button type="button" onClick={draft.writeEnglish} disabled={draft.drafting || sending} className={TEXT_BUTTON}>直す</button>}{!draft.stale ? <button type="button" disabled={!draft.japanese.trim() || draft.drafting || sending} onClick={() => void draft.makeEnglish()} className={TEXT_BUTTON}>作り直す</button> : null}</div>
              </div>
            ) : null}
            <div className="flex basis-full items-center px-4 pb-2 text-xs text-muted"><button type="button" onClick={startDirect} disabled={draft.drafting || sending} className={TEXT_BUTTON}>英語で書く</button></div>
          </>
        )}
      </div>
      {draft.stale ? <p role="status" className="px-4 pt-1.5 text-[0.78125rem] leading-normal font-extrabold text-warn">日本語が変わりました</p> : null}
      <p className="px-4 pt-1 text-xs text-muted">{honorificName(thread.guest)}にはメールで届きます</p>
      <ComposerStatus problem={problem} sent={sent} />
    </form>
  );
}
