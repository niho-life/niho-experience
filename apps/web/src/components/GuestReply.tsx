"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { BOOKING_FIELD_INPUT_CLASS_V1, BOOKING_FIELD_LABEL_CLASS_V1 } from "@niho/experience-presentation/v1";
import { createClientRequestKey } from "@niho-experience/api-client";
import { GUEST_CONTACT_EMAIL, guestContactHref } from "@/lib/guest-contact";
import { REPLY_PAGE_MESSAGE_MAX_LENGTH, openReplyLink, sendGuestReply, tokenFromFragment, type ReplyLinkView } from "@/lib/guest-reply";
import { HandIcon } from "./HandIcon";
import { TranslationNotice } from "./TranslationNotice";
import { ButtonLink, Notice, buttonClass } from "./ui";

type View =
  | { kind: "loading" }
  /** Unknown, expired or already used: the page does not say which. */
  | { kind: "closed" }
  | { kind: "failed" }
  | { kind: "open"; link: ReplyLinkView }
  | { kind: "sent"; host: string; ja: boolean };

const TIME = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const TIME_JA = new Intl.DateTimeFormat("ja", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });

function Conversation({ link }: { link: ReplyLinkView }) {
  const ja = link.language === "JA";
  return (
    <ol aria-label={ja ? "やりとり" : "Your conversation"} className="mt-6 flex flex-col gap-3.5">
      {link.messages.map((message, index) => {
        const mine = message.from === "guest";
        const who = mine ? (ja ? "あなた" : "You") : message.from === "support" ? (ja ? "NIHO事務局" : "NIHO Support") : link.hostDisplayName;
        return (
          <li key={`${message.atUtc}-${index}`} className={`flex flex-col ${mine ? "items-end" : "items-start"}`}>
            <div className={`max-w-[88%] rounded-2xl px-4 py-3 [overflow-wrap:anywhere] ${mine ? "rounded-tr-md bg-leaf-pale" : "rounded-tl-md bg-sand"}`}>
              <span className="sr-only">{who}{ja ? "：" : ":"}</span>
              <p className="whitespace-pre-wrap">{message.body}</p>
            </div>
            <p className="mt-1 px-1 text-muted text-caption">
              {who} · <time dateTime={message.atUtc}>{(ja ? TIME_JA : TIME).format(new Date(message.atUtc))}</time>
            </p>
          </li>
        );
      })}
    </ol>
  );
}

/** The words of a Japanese guest's page (a message sent from a person's page on the Japanese site, #589). */
const TOO_LONG_JA = `返信は${REPLY_PAGE_MESSAGE_MAX_LENGTH}文字までで書いてください。`;

/** What to know before writing the reply: English, where the answer arrives, one reply per link, and (when it applies) the translation notice. */
export function ReplyWritingNote({ hostDisplayName, translationNotice }: { hostDisplayName: string; translationNotice: boolean }) {
  return (
    <>
      <p className="mt-3.5 flex items-start gap-2.5 text-muted text-meta">
        <HandIcon name="mail" className="size-6 shrink-0 text-moss" />
        <span>Write in English. {hostDisplayName}&apos;s answer comes to your email. This link works for one reply.</span>
      </p>
      {translationNotice ? <TranslationNotice className="mt-2" /> : null}
    </>
  );
}

/**
 * The guest's reply page (#105, docs/guest-questions.md). The host's reply email links to `/questions/reply#t=<token>`:
 * the token is read from the fragment, taken out of the address bar at once and kept in memory only, then posted to this
 * site's own routes. The page shows the guest's words and the host's English and takes one reply per link. Nothing typed
 * goes to analytics, a URL or storage.
 */
export function GuestReply({ translationNotice = false, locale = "en" }: {
  /** The server says whether the answer is translated into Japanese for the host (lib/translation-notice.ts); then one sentence says so. */
  translationNotice?: boolean;
  /** Until a conversation is open the page knows no language of its own: the link says it (`?lang=ja`, #885). */
  locale?: "en" | "ja";
} = {}) {
  const token = useRef<string | null>(null);
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const alertBox = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ kind: "loading" });
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function load() {
    if (!token.current) {
      setView({ kind: "closed" });
      return;
    }
    setView({ kind: "loading" });
    const result = await openReplyLink(token.current);
    setView(result.kind === "open" ? { kind: "open", link: result.link } : { kind: result.kind });
  }

  useEffect(() => {
    // The token leaves the address bar before anything else: not in history, a bookmark or a shared screenshot.
    token.current = tokenFromFragment(window.location.hash) ?? token.current;
    if (window.location.hash) window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
    void load();
  }, []);

  useEffect(() => {
    if (problem) alertBox.current?.focus();
  }, [problem]);

  async function submit(event: FormEvent<HTMLFormElement>, link: ReplyLinkView) {
    event.preventDefault();
    if (sending || !token.current) return;
    const text = message.trim();
    if (!text || text.length > REPLY_PAGE_MESSAGE_MAX_LENGTH) {
      setProblem(link.language === "JA" ? TOO_LONG_JA : `Please write your reply in up to ${REPLY_PAGE_MESSAGE_MAX_LENGTH} characters.`);
      return;
    }
    setProblem(null);
    // The same words are sent again with the same key (one reply on the server); any change gets a new key.
    if (attempt.current?.signature !== text) attempt.current = { signature: text, key: createClientRequestKey() };
    setSending(true);
    const result = await sendGuestReply(token.current, text, attempt.current.key);
    setSending(false);
    if (result.kind === "sent") {
      token.current = null;
      setMessage("");
      setView({ kind: "sent", host: link.hostDisplayName, ja: link.language === "JA" });
    } else if (result.kind === "closed" || result.kind === "used") {
      token.current = null;
      setView({ kind: "closed" });
    } else if (result.kind === "invalid") {
      setProblem(link.language === "JA" ? TOO_LONG_JA : `Please write your reply in up to ${REPLY_PAGE_MESSAGE_MAX_LENGTH} characters.`);
    } else {
      setProblem(link.language === "JA" ? "返信を送れませんでした。内容は残っています。もう一度お試しください。" : "We couldn't send your reply. Your message is still here. Please try again.");
    }
  }

  if (view.kind === "loading") {
    return (
      <div className="container-page max-w-2xl py-12" aria-busy="true" lang={locale === "ja" ? "ja" : undefined}>
        <p role="status" className="text-muted">{locale === "ja" ? "やりとりを開いています…" : "Opening your conversation…"}</p>
      </div>
    );
  }

  if (view.kind === "closed" || view.kind === "failed") {
    const closed = view.kind === "closed";
    const ja = locale === "ja";
    return (
      <div className="container-page max-w-2xl py-12" lang={ja ? "ja" : undefined}>
        <p className="hand">{closed ? (ja ? "このリンクは終了しました" : "this link has closed") : (ja ? "うまくいきませんでした" : "something went wrong")}</p>
        <h1 className="mt-1 text-title">{closed ? (ja ? "この返信リンクは、もう使えません" : "This reply link can't be used any more") : (ja ? "やりとりを開けませんでした" : "We couldn't open your conversation")}</h1>
        <p className="mt-3 text-muted">
          {closed
            ? (ja ? "ホストからのメールのリンクは、期限内に1回だけ返信できます。まだご質問がある場合は、体験のページからあらためてホストにおたずねください。" : "Each link in the host's email works for one reply, for a limited time. If you still have a question, ask the host again from the experience page.")
            : (ja ? "しばらくしてから、もう一度お試しください。リンクはまだ使えます。" : "Please try again in a moment. Your link still works.")}
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          {closed ? null : (
            <button type="button" onClick={() => void load()} className={buttonClass("primary")}>
              {ja ? "もう一度試す" : "Try again"}
            </button>
          )}
          <ButtonLink href={ja ? "/ja/experiences" : "/experiences"} variant={closed ? "primary" : "secondary"}>{ja ? "体験を探す" : "Browse experiences"}</ButtonLink>
        </div>
      </div>
    );
  }

  if (view.kind === "sent") {
    if (view.ja) {
      return (
        <div lang="ja" className="container-page max-w-2xl py-12">
          <h1 className="text-title">返信を送りました</h1>
          <p role="status" className="mt-3 text-muted">{view.host}さんからの返事は、メールに届きます。見当たらないときは、迷惑メールのフォルダーもご確認ください。</p>
          <div className="mt-6 flex flex-wrap gap-3">
            <ButtonLink href="/ja/experiences" variant="secondary">体験を見る</ButtonLink>
          </div>
        </div>
      );
    }
    return (
      <div className="container-page max-w-2xl py-12">
        <p className="hand">on its way</p>
        <h1 className="mt-1 text-title">Reply sent</h1>
        <p role="status" className="mt-3 text-muted">{view.host} will answer by email. If you don&apos;t see it, look in your spam folder.</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <ButtonLink href="/experiences" variant="secondary">Browse experiences</ButtonLink>
        </div>
      </div>
    );
  }

  const { link } = view;
  if (link.hostClosed) {
    // The host has closed (#942): this link takes no reply, and NIHO answers instead.
    const ja = link.language === "JA";
    return (
      <div className="container-page max-w-2xl py-12" lang={ja ? "ja" : undefined}>
        <h1 className="text-title">{ja ? `${link.hostDisplayName}は受付を終えました` : `${link.hostDisplayName} has closed`}</h1>
        <p className="mt-3 text-muted">
          {ja ? <>このリンクからは返信できません。ご連絡は、<a href={guestContactHref()} className="text-moss underline">NIHO（{GUEST_CONTACT_EMAIL}）</a>へお送りください。</>
            : <>You can&apos;t reply through this link. Please write to <a href={guestContactHref()} className="text-moss underline">NIHO ({GUEST_CONTACT_EMAIL})</a> instead.</>}
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <ButtonLink href={ja ? "/ja/experiences" : "/experiences"} variant="secondary">{ja ? "体験を探す" : "Browse experiences"}</ButtonLink>
        </div>
      </div>
    );
  }
  if (link.language === "JA") {
    return (
      <div lang="ja" className="container-page max-w-2xl py-12">
        <h1 className="text-title">{link.hostDisplayName}さんとのやりとり</h1>
        {link.experienceTitle ? <p className="mt-3 text-muted">{link.experienceTitle}について</p> : null}
        <Conversation link={link} />
        <form onSubmit={(event) => void submit(event, link)} noValidate aria-label="返信" className="mt-8 border-t border-line pt-6">
          {problem ? (
            <div ref={alertBox} tabIndex={-1} role="alert" className="mb-4 outline-none">
              <Notice tone="danger" title={problem} />
            </div>
          ) : null}
          <label className={BOOKING_FIELD_LABEL_CLASS_V1}>
            返信
            <textarea
              name="message"
              required
              rows={4}
              maxLength={REPLY_PAGE_MESSAGE_MAX_LENGTH}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              aria-invalid={problem ? true : undefined}
              className={`${BOOKING_FIELD_INPUT_CLASS_V1} min-h-[110px] resize-y`}
            />
          </label>
          <p className="mt-3.5 flex items-start gap-2.5 text-muted text-meta">
            <HandIcon name="mail" className="size-6 shrink-0 text-moss" />
            <span>{link.hostDisplayName}さんからの返事は、メールに届きます。このリンクから返信できるのは1回です。</span>
          </p>
          <button type="submit" disabled={sending} aria-busy={sending || undefined} className={buttonClass("primary", "mt-5 w-full sm:w-auto")}>
            {sending ? "送っています…" : "返信を送る"}
          </button>
        </form>
      </div>
    );
  }
  return (
    <div className="container-page max-w-2xl py-12">
      <p className="hand">reply to your host</p>
      <h1 className="mt-1 text-title">Your conversation with {link.hostDisplayName}</h1>
      {link.experienceTitle ? <p className="mt-3 text-muted">About {link.experienceTitle}</p> : null}
      <Conversation link={link} />
      <form onSubmit={(event) => void submit(event, link)} noValidate className="mt-8 border-t border-line pt-6">
        {problem ? (
          <div ref={alertBox} tabIndex={-1} role="alert" className="mb-4 outline-none">
            <Notice tone="danger" title={problem} />
          </div>
        ) : null}
        <label className={BOOKING_FIELD_LABEL_CLASS_V1}>
          Your reply
          <textarea
            name="message"
            required
            rows={4}
            maxLength={REPLY_PAGE_MESSAGE_MAX_LENGTH}
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            aria-invalid={problem ? true : undefined}
            className={`${BOOKING_FIELD_INPUT_CLASS_V1} min-h-[110px] resize-y`}
          />
        </label>
        <ReplyWritingNote hostDisplayName={link.hostDisplayName} translationNotice={translationNotice} />
        <button type="submit" disabled={sending} aria-busy={sending || undefined} className={buttonClass("primary", "mt-5 w-full sm:w-auto")}>
          {sending ? "Sending…" : "Send reply"}
        </button>
      </form>
    </div>
  );
}
