"use client";

import type { MouseEventHandler } from "react";
import { useHasMessageDraft, type MessageDraftStore } from "./HostMessageDrafts";
import { MessageAvatar } from "./HostMessageUI";

/** 書きかけがある会話の行に、文字で「下書き」を出す。 */
function DraftMark({ drafts, threadId }: { drafts: MessageDraftStore; threadId: string }) {
  return useHasMessageDraft(drafts, threadId) ? <span className="font-strong text-moss">下書き · </span> : null;
}

export interface HostMessageRowProps {
  id: string;
  href: string;
  threadId: string;
  drafts: MessageDraftStore;
  /** 開いている会話。 */
  chosen: boolean;
  onOpen: MouseEventHandler<HTMLAnchorElement>;
  guest: string;
  /** 最後の発言の時刻。 */
  time: { at: string; label: string } | null;
  /** 最後の1文（1行）。 */
  preview: string;
  /** 種別：予約の体験と日付、予約前の質問の話題、◯◯さんあて。 */
  meta: string;
  /** 返信待ち：点と太字と読み上げ文で示す。 */
  waiting: boolean;
  /** 返信せずに閉じた会話：種別の先頭に「対応済み」と文字で出す。 */
  resolved?: boolean;
}

/**
 * メッセージ一覧の1件（#842）：頭文字 56px・名前・時刻／最後の1文／種別を2行＋補助で。
 * リンクのまま `onOpen` で履歴を足すので、`HostRow` ではなくここで持つ（`HostRow` は Next の遷移か `onClick()` だけ）。
 * `data-messages-move` は、会話の移動で離脱確認を出さないための印（HostMessages）。
 * `truncate!`：日本語の `.text-body` `.text-meta` は `text-wrap: pretty`（折り返す）を持つので、1行に切るには important が要る。
 */
export function HostMessageRow({ id, href, threadId, drafts, chosen, onOpen, guest, time, preview, meta, waiting, resolved = false }: HostMessageRowProps) {
  return (
    <a
      id={id}
      href={href}
      data-messages-move=""
      aria-current={chosen ? "page" : undefined}
      onClick={onOpen}
      className={`flex min-w-0 items-center gap-4 rounded-[20px] px-4 py-4 text-left hover:bg-sand focus-visible:outline-offset-[-3px] ${chosen ? "bg-sand" : ""}`}
    >
      <MessageAvatar name={guest} className="size-14 text-heading" />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-3">
          <span className={`text-label min-w-0 flex-1 truncate ${waiting ? "font-strong" : ""}`}>{guest}</span>
          {time ? <time dateTime={`${time.at}+09:00`} className="text-meta shrink-0 tabular-nums text-muted">{time.label}</time> : null}
        </span>
        <span className={`text-body block truncate! ${waiting ? "font-strong text-ink" : "text-muted"}`}>{preview}</span>
        <span className="text-meta block truncate! text-muted"><DraftMark drafts={drafts} threadId={threadId} />{resolved ? <span className="font-strong text-ink">対応済み · </span> : null}{meta}</span>
      </span>
      {waiting ? <><span aria-hidden="true" className="size-2.5 shrink-0 rounded-full bg-moss" /><span className="sr-only">返信待ち</span></> : null}
    </a>
  );
}
