"use client";

import { useState, useSyncExternalStore } from "react";

/*
 * 返信の書きかけ（#842）。会話ごとに、メッセージ画面を開いている間だけメモリに持つ。
 * 旅行者への返事には個人情報が入るので、localStorage・sessionStorage・URL・ログ・計測には出さない。
 * 画面を離れる・読み直す・ホストを切り替えると消える（離れる前は HostLeaveGuard が確かめる）。
 */

/** 結果が分からない送信を、同じ内容のまま再送するための印（同じ内容なら同じ commandId）。 */
export interface ReplyAttempt {
  payload: string;
  commandId: string;
}

export interface MessageDraft {
  /** 日本語の欄（日本語で返す会話では、送る文そのもの）。 */
  japanese: string;
  /** 旅行者に届く英語（日本語で返す会話では使わない）。 */
  english: string;
  /** NIHO が英語を作った日本語。ホストが直したら null。 */
  madeFrom: string | null;
  /** 英語を直接書く欄を開いている。 */
  direct: boolean;
  attempt: ReplyAttempt | null;
}

export const EMPTY_MESSAGE_DRAFT: MessageDraft = { japanese: "", english: "", madeFrom: null, direct: false, attempt: null };

/** 書きかけと数えるのは、日本語か英語に文字があるとき。空白だけは書きかけではない。 */
export function hasDraftText(draft: Pick<MessageDraft, "japanese" | "english"> | null | undefined): boolean {
  return Boolean(draft && (draft.japanese.trim() !== "" || draft.english.trim() !== ""));
}

const same = (a: MessageDraft, b: MessageDraft) =>
  a.japanese === b.japanese && a.english === b.english && a.madeFrom === b.madeFrom && a.direct === b.direct
  && a.attempt?.payload === b.attempt?.payload && a.attempt?.commandId === b.attempt?.commandId;

export interface MessageDraftStore {
  read: (threadId: string) => MessageDraft | null;
  /** 文字が無い下書きは持たない（消す）。内容が同じなら何も通知しない。 */
  write: (threadId: string, draft: MessageDraft) => void;
  clear: (threadId: string) => void;
  has: (threadId: string) => boolean;
  hasAny: () => boolean;
  subscribe: (listener: () => void) => () => void;
}

export function createMessageDraftStore(): MessageDraftStore {
  const drafts = new Map<string, MessageDraft>();
  const listeners = new Set<() => void>();
  const notify = () => { for (const listener of [...listeners]) listener(); };
  return {
    read: (threadId) => drafts.get(threadId) ?? null,
    write: (threadId, draft) => {
      const current = drafts.get(threadId);
      if (!hasDraftText(draft)) {
        if (drafts.delete(threadId)) notify();
        return;
      }
      if (current && same(current, draft)) return;
      drafts.set(threadId, { ...draft });
      notify();
    },
    clear: (threadId) => { if (drafts.delete(threadId)) notify(); },
    has: (threadId) => hasDraftText(drafts.get(threadId)),
    hasAny: () => [...drafts.values()].some(hasDraftText),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

/** メッセージ画面ごとに1つ。画面が消えると下書きも消える。 */
export function useMessageDraftStore(): MessageDraftStore {
  const [store] = useState(createMessageDraftStore);
  return store;
}

/** 会話の行の「下書き」。その会話の有無が変わったときだけ描き直す。 */
export function useHasMessageDraft(store: MessageDraftStore, threadId: string): boolean {
  return useSyncExternalStore(store.subscribe, () => store.has(threadId), () => false);
}

/** 離れるときの確認を出すか。 */
export function useAnyMessageDraft(store: MessageDraftStore): boolean {
  return useSyncExternalStore(store.subscribe, store.hasAny, () => false);
}
