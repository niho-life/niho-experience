"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type MutableRefObject, type RefObject } from "react";
import { HOST_DIALOG } from "@/components/host/HostConfirmDialog";
import { HostIcon } from "@/components/host/HostIcon";
import { consoleButtonClass } from "@/components/host/host-ui";
import { createGuideCounterpart } from "@/lib/write/api";
import { runCounterpart, type CounterpartAttempt } from "@/lib/write/counterpart-run";
import {
  counterpartDialogWords, counterpartFailureWords, counterpartProgressWords,
  type CounterpartFailureCode, type CounterpartMode,
} from "@/lib/write/counterpart-words";
import type { WriteLanguage } from "@/lib/write/language";

export type CounterpartStage =
  | { readonly kind: "choose" }
  | { readonly kind: "working"; readonly mode: CounterpartMode }
  | { readonly kind: "opening" }
  | { readonly kind: "failed"; readonly mode: CounterpartMode; readonly code: CounterpartFailureCode };

/** 訳すは数十秒かかる：この時間を過ぎたら、長い記事は1分ほどかかる、と添える。 */
const SLOW_AFTER_MS = 20_000;

/**
 * もう一方の言語の記事を作る小さな画面（#928、モック 7）：「〇〇から下書きを作る」（訳す。英訳が使える設定のときだけ）と「空から書く」。
 * 押すと、作っているあいだは閉じられず（結果が出るまで、数十秒かかる）、進んでいることと待つ理由を言う。作れたら、その記事の書く画面を開く。
 * 失敗は、何が起きたか・何を作ったか・次に何をするか、の言葉で。この記事の入力は何も変えない。
 * `attempt` は、同じ種類の「作る」を、押し直しても同じ ID で送るための入れ物（呼び手が持つ）：結果が分からない失敗のあと、もう一度押しても1本。
 */
export function WriteCounterpartDialog({ language, translationAvailable, sourceId, beforeCreate, attempt, onClose }: {
  readonly language: WriteLanguage;
  readonly translationAvailable: boolean;
  readonly sourceId: string;
  /** 作る前に、この記事の入力を保存する。保存できなければ false（何も作らない）。 */
  readonly beforeCreate: () => Promise<boolean>;
  readonly attempt: MutableRefObject<CounterpartAttempt | null>;
  readonly onClose: () => void;
}) {
  const router = useRouter();
  const baseId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const [stage, setStage] = useState<CounterpartStage>({ kind: "choose" });
  const [slowStage, setSlowStage] = useState<CounterpartStage | null>(null);
  const busy = stage.kind === "working" || stage.kind === "opening";

  useEffect(() => {
    const element = dialog.current;
    let cancelled = false;
    // A queued open avoids the StrictMode mount/unmount pass racing showModal/close (as HostConfirmDialog).
    queueMicrotask(() => {
      if (!cancelled && element?.isConnected && !element.open) { element.showModal(); first.current?.focus(); }
    });
    return () => { cancelled = true; };
  }, []);

  // 時間が過ぎたら「長い記事は1分ほど」と添える：どの段階について言ったかを覚え、段階が変われば、自然に消える。
  useEffect(() => {
    if (stage.kind !== "working" || stage.mode !== "TRANSLATE") return;
    const timer = setTimeout(() => setSlowStage(stage), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, [stage]);
  const slow = slowStage === stage;

  const run = async (mode: CounterpartMode) => {
    setStage({ kind: "working", mode });
    // The same kind of making is sent with the same ID however often it is pressed: a lost answer is then the same article, not two.
    const result = await runCounterpart({ sourceId, mode, beforeCreate, attempt, create: createGuideCounterpart });
    if (result.kind === "failed") { setStage({ kind: "failed", mode, code: result.code }); return; }
    setStage({ kind: "opening" });
    router.push(`/write/${encodeURIComponent(result.articleId)}`);
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${baseId}-title`}
      aria-describedby={`${baseId}-body`}
      aria-busy={busy || undefined}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
      onClose={() => { if (!busy) onClose(); }}
      className={`${HOST_DIALOG} write-counterpart-dialog`}
    >
      <WriteCounterpartBody
        language={language} translationAvailable={translationAvailable} stage={stage} slow={slow} titleId={`${baseId}-title`} bodyId={`${baseId}-body`} firstRef={first}
        onRun={(mode) => void run(mode)} onReload={() => { router.refresh(); onClose(); }}
      />
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-4 py-3 md:px-5">
        <button type="button" disabled={busy} onClick={onClose} className={consoleButtonClass("secondary")}>{stage.kind === "failed" ? "閉じる" : counterpartDialogWords(language).cancel}</button>
      </div>
    </dialog>
  );
}

/** 小さな画面の中身（選ぶ・作っている・失敗）。状態は持たず、渡された段階を描く（呼び手が段階を持つ）。 */
export function WriteCounterpartBody({ language, translationAvailable, stage, slow, titleId, bodyId, firstRef, onRun, onReload }: {
  readonly language: WriteLanguage;
  readonly translationAvailable: boolean;
  readonly stage: CounterpartStage;
  readonly slow: boolean;
  readonly titleId: string;
  readonly bodyId: string;
  readonly firstRef?: RefObject<HTMLButtonElement | null>;
  readonly onRun: (mode: CounterpartMode) => void;
  readonly onReload: () => void;
}) {
  const words = counterpartDialogWords(language);
  const failure = stage.kind === "failed" ? counterpartFailureWords(stage.code) : null;
  return (
    <div className="px-4 pt-4 pb-4 md:px-5 md:pt-5">
      <h2 id={titleId} className="font-sans text-section">{words.title}</h2>
      <p id={bodyId} className="mt-1 text-muted">{words.lead}</p>

      {stage.kind === "choose" || failure ? (
        <div className="write-counterpart-rows">
          {translationAvailable ? (
            <button ref={firstRef} type="button" className="write-counterpart-row" onClick={() => onRun("TRANSLATE")}>
              <HostIcon name="article" outline className="size-6" />
              <span><b>{words.translate.title}</b><small>{words.translate.hint}</small></span>
            </button>
          ) : null}
          <button ref={translationAvailable ? undefined : firstRef} type="button" className="write-counterpart-row" onClick={() => onRun("EMPTY")}>
            <HostIcon name="plus" outline className="size-6" />
            <span><b>{words.empty.title}</b><small>{words.empty.hint}</small></span>
          </button>
        </div>
      ) : null}

      {stage.kind === "working" ? (
        <div className="write-counterpart-progress" role="status" aria-live="polite">
          <div className="write-progress" aria-hidden="true"><span /></div>
          <p><b>{counterpartProgressWords[stage.mode].main}</b></p>
          <p className="text-muted">{counterpartProgressWords[stage.mode].hint}{slow ? ` ${counterpartProgressWords.slow}` : ""}</p>
        </div>
      ) : null}
      {stage.kind === "opening" ? <p className="write-counterpart-progress" role="status"><b>{counterpartProgressWords.opening}</b></p> : null}
      {failure && stage.kind === "failed" ? (
        <div className="write-counterpart-failure" role="alert">
          <p>{failure.message}</p>
          {failure.retry ? <button type="button" className={consoleButtonClass("secondary")} onClick={() => onRun(stage.mode)}>もう一度試す</button> : null}
          {failure.reload ? <button type="button" className={consoleButtonClass("secondary")} onClick={onReload}>画面を開き直す</button> : null}
        </div>
      ) : null}
    </div>
  );
}
