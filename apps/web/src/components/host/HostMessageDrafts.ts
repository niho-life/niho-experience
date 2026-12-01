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

export type MessageSendState =
  | { status: "sending"; attempt: ReplyAttempt }
  | { status: "failed"; attempt: ReplyAttempt; problem: string }
  | { status: "sent"; attempt: ReplyAttempt };

const IDLE_MESSAGE_SEND_STATE = { status: "idle" } as const;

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
  sendState: (threadId: string) => MessageSendState | typeof IDLE_MESSAGE_SEND_STATE;
  /** その会話で送れた返信の数。増えたら入力欄を作り直す（送った文を持ち越さない）。 */
  sentCount: (threadId: string) => number;
  beginSend: (threadId: string, attempt: ReplyAttempt) => boolean;
  finishSend: (threadId: string, commandId: string, problem: string | null) => void;
  /** 文字が無い下書きは持たない（消す）。内容が同じなら何も通知しない。 */
  write: (threadId: string, draft: MessageDraft) => void;
  clear: (threadId: string) => void;
  has: (threadId: string) => boolean;
  hasAny: () => boolean;
  subscribe: (listener: () => void) => () => void;
}

export function createMessageDraftStore(): MessageDraftStore {
  const drafts = new Map<string, MessageDraft>();
  const sends = new Map<string, MessageSendState>();
  const sentCounts = new Map<string, number>();
  const listeners = new Set<() => void>();
  const notify = () => { for (const listener of [...listeners]) listener(); };
  return {
    read: (threadId) => drafts.get(threadId) ?? null,
    sendState: (threadId) => sends.get(threadId) ?? IDLE_MESSAGE_SEND_STATE,
    sentCount: (threadId) => sentCounts.get(threadId) ?? 0,
    beginSend: (threadId, attempt) => {
      if (sends.get(threadId)?.status === "sending") return false;
      sends.set(threadId, { status: "sending", attempt: { ...attempt } });
      notify();
      return true;
    },
    finishSend: (threadId, commandId, problem) => {
      const sending = sends.get(threadId);
      if (sending?.status !== "sending" || sending.attempt.commandId !== commandId) return;
      if (problem) {
        sends.set(threadId, { status: "failed", attempt: sending.attempt, problem });
      } else {
        if (drafts.get(threadId)?.attempt?.commandId === commandId) drafts.delete(threadId);
        sends.set(threadId, { status: "sent", attempt: sending.attempt });
        sentCounts.set(threadId, (sentCounts.get(threadId) ?? 0) + 1);
      }
      notify();
    },
    write: (threadId, draft) => {
      const current = drafts.get(threadId);
      const send = sends.get(threadId);
      if (!hasDraftText(draft)) {
        if (send?.status === "sending") return;
        if (drafts.delete(threadId)) notify();
        return;
      }
      if (send?.status === "sending" && (!current || !same(current, draft))) return;
      const changed = !current || !same(current, draft);
      const resetSend = changed && send !== undefined && send.status !== "sending";
      if (!changed && !resetSend) return;
      drafts.set(threadId, { ...draft });
      if (resetSend) sends.delete(threadId);
      notify();
    },
    clear: (threadId) => {
      if (sends.get(threadId)?.status === "sending") return;
      const draftChanged = drafts.delete(threadId);
      const sendChanged = sends.delete(threadId);
      const changed = draftChanged || sendChanged;
      if (changed) notify();
    },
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

/**
 * 送信中・失敗・送れた、を会話ごとにストアが持つ。入力欄が作り直されても（会話を移って戻っても）、描画のたびにここから決まる。
 * サーバー描画の値もストアのまま（ストアはこの画面のメモリで、初めは空）。
 */
export function useMessageSendState(store: MessageDraftStore, threadId: string): MessageSendState | typeof IDLE_MESSAGE_SEND_STATE {
  return useSyncExternalStore(store.subscribe, () => store.sendState(threadId), () => store.sendState(threadId));
}

/** 送れた返信の数。入力欄の `key` にして、送れたら入力欄を空から作り直す。 */
export function useMessageSentCount(store: MessageDraftStore, threadId: string): number {
  return useSyncExternalStore(store.subscribe, () => store.sentCount(threadId), () => store.sentCount(threadId));
}

/** 会話の行の「下書き」。その会話の有無が変わったときだけ描き直す。 */
export function useHasMessageDraft(store: MessageDraftStore, threadId: string): boolean {
  return useSyncExternalStore(store.subscribe, () => store.has(threadId), () => false);
}

/** 離れるときの確認を出すか。 */
export function useAnyMessageDraft(store: MessageDraftStore): boolean {
  return useSyncExternalStore(store.subscribe, store.hasAny, () => false);
}
