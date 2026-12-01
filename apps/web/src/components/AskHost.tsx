"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { BOOKING_FIELD_INPUT_CLASS_V1, BOOKING_FIELD_LABEL_CLASS_V1 } from "@niho/experience-presentation/v1";
import { ASK_HOST_INPUT_LIMITS, ASK_HOST_TOPICS, askHostInputProblem, createClientRequestKey, type AskHostRequest, type AskHostResult, type AskHostTopic, type ExperienceApiClient } from "@niho-experience/api-client";
import { getBrowserApi, getSiteQuestionsApi } from "@/lib/browser-api";
import type { Face } from "@/lib/card-model";
import { ASK_HOST_TOPIC_LABELS } from "@/lib/journey-ui";
import { FaceBadge } from "./Face";
import { HandIcon } from "./HandIcon";
import { TranslationNotice } from "./TranslationNotice";
import { Notice, buttonClass } from "./ui";

type Field = "topic" | "message" | "guestName" | "guestEmail";
type Problem = { tone: "danger" | "warn"; title: string; body?: string; field?: Field };

const FIELD_PROBLEMS: Record<Field, string> = {
  topic: "Choose what your question is about.",
  message: `Write your question in at least ${ASK_HOST_INPUT_LIMITS.messageMinLength} characters.`,
  guestName: "Please enter your name.",
  guestEmail: "Please check your email address.",
};
const FIELD_PROBLEMS_JA: Record<Field, string> = {
  topic: "ご相談の種類を選んでください。",
  message: `ご相談の内容を${ASK_HOST_INPUT_LIMITS.messageMinLength}文字以上で書いてください。`,
  guestName: "お名前を入力してください。",
  guestEmail: "メールアドレスを確認してください。",
};
const TOPIC_LABELS_JA: Record<AskHostTopic, string> = {
  CHILDREN: "お子さまの参加", FOOD: "食事・アレルギー", ACCESS: "行き方・会場", LANGUAGE: "対応言語", OTHER: "その他",
};
const FIELD_IDS: Record<Field, string> = { topic: "ask-topic", message: "ask-message", guestName: "ask-name", guestEmail: "ask-email" };
/** 誤りは、その欄の下に出し、欄から `aria-describedby` で結ぶ（#886）。 */
const ERROR_IDS: Record<Field, string> = { topic: "ask-topic-error", message: "ask-message-error", guestName: "ask-name-error", guestEmail: "ask-email-error" };

function isField(value: string | null): value is Field {
  return value === "topic" || value === "message" || value === "guestName" || value === "guestEmail";
}

/** The reason a question could not be sent, in words a traveler can act on. Never an error code. */
function problemFor(result: Exclude<AskHostResult, { ok: true }>, target: string, ja: boolean): Problem {
  const fields = ja ? FIELD_PROBLEMS_JA : FIELD_PROBLEMS;
  if (result.kind === "rejected") {
    const { code, field } = result.error;
    if (code === "INPUT_INVALID" && isField(field)) return { tone: "danger", title: fields[field], field };
    if (code === "RATE_LIMITED") {
      const seconds = result.retryAfterSeconds;
      if (ja) return { tone: "warn", title: "続けて送信できる件数を超えました", body: seconds ? `${seconds}秒後にもう一度お試しください。` : "少し時間をおいて、もう一度お試しください。" };
      return { tone: "warn", title: "You've sent a few questions already", body: seconds ? `Please wait ${seconds} ${seconds === 1 ? "second" : "seconds"} before sending another.` : "Please wait a little before sending another." };
    }
    if (code === "UNAVAILABLE") return ja
      ? { tone: "warn", title: `${target}へのご相談は現在受け付けていません`, body: "時間をおいてもう一度お試しいただくか、予約のヘルプをご覧ください。" }
      : { tone: "warn", title: `${target === "the host" ? "The host" : target} isn't taking questions about this experience right now`, body: "Please try again later, or see Booking help." };
  }
  if (result.kind === "not_found") return ja
    ? { tone: "warn", title: "体験の掲載が終了しました", body: "ご相談は送信されていません。" }
    : { tone: "warn", title: "This experience is no longer listed", body: "Your question was not sent." };
  return ja ? { tone: "danger", title: "ご相談を送信できませんでした", body: "入力は残っています。もう一度お試しください。" }
    : { tone: "danger", title: "We couldn't send your question", body: "Your message is still here. Please try again." };
}

/**
 * "Ask {host} a question": a sheet on a phone, a dialog on a desktop. The preview answers with the contract mock; a real
 * deployment posts to this site's own route, which keeps the question in the experience DB (#105, docs/guest-questions.md).
 * Nothing the traveler types is put in a URL, logged or sent to analytics, and the form is cleared once the question is accepted.
 */
export function AskHost({ slug, target, face, preview, nihoWebOrigin, locale = "en", translationNotice = false }: {
  slug: string;
  target: string;
  face?: Face;
  preview: boolean;
  nihoWebOrigin: string;
  locale?: "en" | "ja";
  /** The server says whether the question is translated into Japanese for the host (lib/translation-notice.ts); then one sentence says so. */
  translationNotice?: boolean;
}) {
  const ja = locale === "ja";
  const dialog = useRef<HTMLDialogElement>(null);
  const messageField = useRef<HTMLTextAreaElement>(null);
  const alertBox = useRef<HTMLDivElement>(null);
  const doneButton = useRef<HTMLButtonElement>(null);
  const api = useRef<Promise<ExperienceApiClient> | null>(null);
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const headingId = useId();
  const [topic, setTopic] = useState<AskHostTopic>("OTHER");
  const [message, setMessage] = useState("");
  const [guestName, setGuestName] = useState("");
  const [guestEmail, setGuestEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  /** 送った内容の控え。この画面の中だけに置く（URL・ログ・計測には出さない）。 */
  const [sentCopy, setSentCopy] = useState<{ topic: AskHostTopic; message: string } | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [retryUntil, setRetryUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const waitSeconds = retryUntil === null ? 0 : Math.max(0, Math.ceil((retryUntil - now) / 1000));

  useEffect(() => {
    if (retryUntil === null) return;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= retryUntil) setRetryUntil(null);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [retryUntil]);

  useEffect(() => {
    if (!problem) return;
    const control = problem.field ? document.getElementById(FIELD_IDS[problem.field]) : null;
    (control ?? alertBox.current)?.focus();
  }, [problem]);
  // The send button is gone once the question is accepted: keep focus inside the dialog, on the way out.
  useEffect(() => {
    if (sentTo) doneButton.current?.focus();
  }, [sentTo]);

  function open() {
    dialog.current?.showModal();
    (sentTo ? doneButton.current : messageField.current)?.focus();
  }
  function close() {
    dialog.current?.close();
  }
  // A question that was accepted starts the next one from a clean form.
  function closed() {
    if (sentTo) {
      setSentTo(null);
      setSentCopy(null);
      setTopic("OTHER");
      attempt.current = null;
    }
    setProblem(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending || waitSeconds > 0) return;
    setProblem(null);
    const draft = { topic, message: message.trim(), guestName: guestName.trim(), guestEmail: guestEmail.trim() };
    const invalid = askHostInputProblem(draft);
    if (invalid) {
      setProblem({ tone: "danger", title: (ja ? FIELD_PROBLEMS_JA : FIELD_PROBLEMS)[invalid], field: invalid });
      return;
    }
    // The same content is resent with the same key (one question on the server); any change gets a new key.
    const signature = JSON.stringify(draft);
    if (attempt.current?.signature !== signature) attempt.current = { signature, key: createClientRequestKey() };
    const request: AskHostRequest = { ...draft, ...(ja ? { language: "JA" } : {}), clientRequestKey: attempt.current.key };
    setSending(true);
    let result: AskHostResult;
    try {
      api.current ??= preview ? getBrowserApi(true, nihoWebOrigin) : Promise.resolve(getSiteQuestionsApi(window.location.origin));
      result = await (await api.current).askHost(slug, request);
    } catch {
      result = { ok: false, kind: "network_error" };
    }
    setSending(false);
    if (result.ok) {
      setSentTo(draft.guestEmail);
      setSentCopy({ topic: draft.topic, message: draft.message });
      setMessage("");
      setGuestName("");
      setGuestEmail("");
      attempt.current = null;
      return;
    }
    if (result.kind === "rejected" && result.error.code === "RATE_LIMITED" && result.retryAfterSeconds) {
      const current = Date.now();
      setNow(current);
      setRetryUntil(current + result.retryAfterSeconds * 1000);
    }
    setProblem(problemFor(result, target, ja));
  }

  const replyInstructions = ja
    ? `${target}からの返信はメールで届きます。`
    : translationNotice
      ? `Write in English. NIHO translates your question for ${target}, and the reply comes to your email.`
      : "The reply will come to your email.";
  return (
    <>
      <button type="button" onClick={open} className={buttonClass("secondary", "w-full sm:w-auto")}>
        <HandIcon name="chat" className="size-6" />
        {ja ? `${target}に相談する` : `Ask ${target} a question`}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        onClose={closed}
        onClick={(event) => { if (event.target === event.currentTarget) close(); }}
        className="m-auto mb-0 max-h-[92dvh] w-full max-w-none overflow-y-auto rounded-t-[22px] rounded-b-none bg-white p-0 text-ink backdrop:bg-black/60 sm:mb-auto sm:max-w-[34rem] sm:rounded-[22px]"
      >
        <div className="px-5 pt-2.5 pb-6 sm:px-7 sm:pt-6">
          <div aria-hidden className="mx-auto mb-3 h-1 w-10 rounded-full bg-line-strong sm:hidden" />
          <div className="flex items-center gap-3">
            {face ? <FaceBadge face={face} className="size-11 shrink-0 rounded-full text-body" sizes="44px" /> : null}
            <h2 id={headingId} className="min-w-0 text-section">{sentTo ? (ja ? "ご相談を送信しました" : "Question sent") : (ja ? `${target}へのご相談` : `Ask ${target}`)}</h2>
            <button type="button" onClick={close} aria-label={ja ? "閉じる" : "Close"} className="-mr-2 ml-auto grid size-11 shrink-0 place-items-center rounded-full hover:bg-sand">
              <HandIcon name="cross" className="size-6" />
            </button>
          </div>
          {sentTo ? (
            <div role="status" className="mt-5">
              {sentCopy ? <div className="rounded-2xl bg-sand p-4 text-meta">
                <p className="text-muted">{ja ? "送った内容" : "What you sent"}</p>
                <p className="mt-1 text-label">{(ja ? TOPIC_LABELS_JA : ASK_HOST_TOPIC_LABELS)[sentCopy.topic]}</p>
                <p className="mt-1 whitespace-pre-line [overflow-wrap:anywhere]">{sentCopy.message}</p>
              </div> : null}
              <p className="mt-4">{ja ? <>返信は <b className="break-all text-label">{sentTo}</b> にメールで届きます。迷惑メールも見てください。</> : <>The reply will come to <b className="break-all text-label">{sentTo}</b>. If you don’t see it, check your spam folder too.</>}</p>
              <button ref={doneButton} type="button" onClick={close} className={buttonClass("primary", "mt-6 w-full")}>{ja ? "閉じる" : "Done"}</button>
            </div>
          ) : (
            <form onSubmit={submit} noValidate className="mt-1">
              {problem && !problem.field ? (
                <div ref={alertBox} tabIndex={-1} role="alert" className="mt-4 outline-none">
                  <Notice tone={problem.tone} title={problem.title}>{problem.body}</Notice>
                </div>
              ) : null}
              <fieldset className="mt-4 min-w-0" aria-describedby={problem?.field === "topic" ? ERROR_IDS.topic : undefined}>
                <legend className="text-label">{ja ? "ご相談の種類" : "What is it about?"}</legend>
                <div className="mt-2 flex flex-wrap gap-2">
                  {ASK_HOST_TOPICS.map((value) => (
                    <label key={value} className="relative">
                      <input type="radio" name="ask-topic" id={value === topic ? FIELD_IDS.topic : undefined} value={value} checked={topic === value} onChange={() => setTopic(value)} className="peer absolute inset-0 z-[1] size-full cursor-pointer appearance-none rounded-full opacity-0" />
                      <span className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-line-strong bg-white px-4 peer-checked:border-moss peer-checked:bg-leaf-pale peer-checked:text-moss peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-moss text-meta">
                        {(ja ? TOPIC_LABELS_JA : ASK_HOST_TOPIC_LABELS)[value]}
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
              {problem?.field === "topic" ? <p id={ERROR_IDS.topic} className="mt-2 text-danger text-meta">{problem.title}</p> : null}
              <label className={BOOKING_FIELD_LABEL_CLASS_V1}>
                {ja ? "ご相談の内容" : "Your question"}
                <textarea ref={messageField} id={FIELD_IDS.message} name="message" required rows={4} maxLength={ASK_HOST_INPUT_LIMITS.messageMaxLength} value={message} onChange={(event) => setMessage(event.target.value)} aria-invalid={problem?.field === "message" || undefined} aria-describedby={problem?.field === "message" ? ERROR_IDS.message : undefined} className={`${BOOKING_FIELD_INPUT_CLASS_V1} min-h-[110px] resize-y`} />
              </label>
              {problem?.field === "message" ? <p id={ERROR_IDS.message} className="-mt-2 mb-3 text-danger text-meta">{problem.title}</p> : null}
              <label className={BOOKING_FIELD_LABEL_CLASS_V1}>
                {ja ? "お名前" : "Your name"}
                <input id={FIELD_IDS.guestName} name="guestName" required autoComplete="name" maxLength={ASK_HOST_INPUT_LIMITS.guestNameMaxLength} value={guestName} onChange={(event) => setGuestName(event.target.value)} aria-invalid={problem?.field === "guestName" || undefined} aria-describedby={problem?.field === "guestName" ? ERROR_IDS.guestName : undefined} className={BOOKING_FIELD_INPUT_CLASS_V1} />
              </label>
              {problem?.field === "guestName" ? <p id={ERROR_IDS.guestName} className="-mt-2 mb-3 text-danger text-meta">{problem.title}</p> : null}
              <label className={BOOKING_FIELD_LABEL_CLASS_V1}>
                {ja ? "メールアドレス" : "Email"} <small className="text-muted text-meta">{ja ? "（返信先）" : "(for the reply)"}</small>
                <input id={FIELD_IDS.guestEmail} name="guestEmail" required type="email" inputMode="email" autoComplete="email" maxLength={ASK_HOST_INPUT_LIMITS.guestEmailMaxLength} value={guestEmail} onChange={(event) => setGuestEmail(event.target.value)} aria-invalid={problem?.field === "guestEmail" || undefined} aria-describedby={problem?.field === "guestEmail" ? ERROR_IDS.guestEmail : undefined} className={BOOKING_FIELD_INPUT_CLASS_V1} />
              </label>
              {problem?.field === "guestEmail" ? <p id={ERROR_IDS.guestEmail} className="-mt-2 mb-3 text-danger text-meta">{problem.title}</p> : null}
              <p className="mt-3.5 flex items-start gap-2.5 text-muted text-meta">
                <HandIcon name="mail" className="size-6 shrink-0 text-moss" />
                <span>{replyInstructions}</span>
              </p>
              {!ja && translationNotice ? <TranslationNotice className="mt-2" /> : null}
              <button type="submit" disabled={sending || waitSeconds > 0} aria-busy={sending || undefined} className={buttonClass("primary", "mt-5 w-full")}>
                {sending ? (ja ? "送信中…" : "Sending…") : waitSeconds > 0 ? (ja ? `${waitSeconds}秒お待ちください` : `Please wait ${waitSeconds}s`) : (ja ? "相談を送る" : "Send question")}
              </button>
            </form>
          )}
        </div>
      </dialog>
    </>
  );
}
