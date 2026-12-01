"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { BOOKING_FIELD_INPUT_CLASS_V1, BOOKING_FIELD_LABEL_CLASS_V1 } from "@niho/experience-presentation/v1";
import { createClientRequestKey } from "@niho-experience/api-client";
import { openReviewInvitation, reviewTokenFromFragment, submitGuestReview, type ReviewInvitationView, type ReviewSubmission } from "@/lib/guest-review";
import { ButtonLink, Notice, buttonClass } from "./ui";

type View =
  | { kind: "ready" }
  | { kind: "loading" }
  | { kind: "closed" }
  | { kind: "failed" }
  | { kind: "sent" }
  | { kind: "open"; invitation: ReviewInvitationView };

const JAPAN_TIME = new Intl.DateTimeFormat("en", {
  timeZone: "Asia/Tokyo", weekday: "short", year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
});

const JAPAN_TIME_JA = new Intl.DateTimeFormat("ja", {
  timeZone: "Asia/Tokyo", year: "numeric", month: "numeric", day: "numeric", weekday: "short", hour: "numeric", minute: "2-digit",
});

/** The words of the "what stood out" choices on the Japanese page: by the identifier the store keeps (the English `label` stays what the public review shows). */
export const TAG_LABEL_JA: Readonly<Record<string, string>> = {
  CALM_ATMOSPHERE: "落ち着いた雰囲気",
  GOOD_FOR_BEGINNERS: "初めてでも安心",
  EASY_TO_FIND: "場所が分かりやすい",
  GREAT_HOST: "すてきなホスト",
  GOOD_VALUE: "満足できる価格",
};

/** A choice's words on the page: Japanese where the page is Japanese, the store's own label otherwise. */
export function reviewTagLabel(tag: { value: string; label: string }, ja: boolean): string {
  return ja ? TAG_LABEL_JA[tag.value] ?? tag.label : tag.label;
}

/** The token never leaves memory except in same-origin POST bodies. No review text is placed in analytics or storage. */
export function GuestReviewWrite({ tags, locale = "en" }: { tags: readonly { value: string; label: string }[]; /** The page's language (`?lang=ja` in a Japanese guest's email, #885). The review's own language is chosen below. */ locale?: "en" | "ja" }) {
  const ja = locale === "ja";
  const t = (en: string, jp: string) => (ja ? jp : en);
  const token = useRef<string | null>(null);
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const alertBox = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ kind: "loading" });
  const [rating, setRating] = useState(0);
  const [body, setBody] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [originLabel, setOriginLabel] = useState("");
  const [noteToHost, setNoteToHost] = useState("");
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** The language the review is written in: what the guest chooses, from the page's language to begin with. */
  const [reviewLanguage, setReviewLanguage] = useState<"EN" | "JA">(locale === "ja" ? "JA" : "EN");

  useEffect(() => {
    token.current = reviewTokenFromFragment(window.location.hash);
    if (window.location.hash) window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
    setView({ kind: token.current ? "ready" : "closed" });
  }, []);

  useEffect(() => {
    if (problem) alertBox.current?.focus();
  }, [problem]);

  async function open() {
    if (!token.current) return setView({ kind: "closed" });
    setView({ kind: "loading" });
    const result = await openReviewInvitation(token.current);
    setView(result.kind === "open" ? { kind: "open", invitation: result.invitation } : { kind: result.kind });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending || !token.current) return;
    const review: Omit<ReviewSubmission, "clientRequestKey"> = {
      language: reviewLanguage, rating, body: body.trim(), displayName: displayName.trim(), tags: selectedTags,
      originLabel: originLabel.trim() || null, noteToHost: noteToHost.trim() || null,
    };
    if (rating < 1 || rating > 5 || !review.body || review.body.length > 2000 || !review.displayName || review.displayName.length > 60) {
      setProblem(t("Please add a rating, a name and a review of up to 2,000 characters.", "星の数、お名前、2,000字までの感想を入れてください。"));
      return;
    }
    setProblem(null);
    const signature = JSON.stringify(review);
    if (attempt.current?.signature !== signature) attempt.current = { signature, key: createClientRequestKey() };
    setSending(true);
    const result = await submitGuestReview(token.current, { ...review, clientRequestKey: attempt.current.key });
    setSending(false);
    if (result.kind === "sent") {
      token.current = null;
      setView({ kind: "sent" });
    } else if (result.kind === "closed" || result.kind === "used") {
      token.current = null;
      setView({ kind: "closed" });
    } else if (result.kind === "invalid") {
      setProblem(t("Please check your rating, name, review and note, then try again.", "星の数、お名前、感想、メモをご確認のうえ、もう一度お試しください。"));
    } else {
      setProblem(t("We couldn't save your review. Your words are still here, and trying again is safe.", "感想を保存できませんでした。入力した内容は残っています。もう一度送っても、二重に投稿されることはありません。"));
    }
  }

  if (view.kind === "ready" || view.kind === "loading") {
    return (
      <div className="container-page max-w-2xl py-12" lang={ja ? "ja" : undefined}>
        <p className="hand">{t("your experience", "ご体験")}</p>
        <h1 className="mt-1 text-title">{t("Write your review", "感想を書く")}</h1>
        <p className="mt-3 text-muted">{t("Your link opens one review for one booking.", "このリンクで、1件のご予約について、感想を1つ書けます。")}</p>
        {view.kind === "ready" ? <button type="button" onClick={() => void open()} className={buttonClass("primary", "mt-6")}>{t("Open your review", "感想を書き始める")}</button>
          : <p role="status" aria-busy="true" className="mt-6 text-muted">{t("Opening your review…", "開いています…")}</p>}
      </div>
    );
  }

  if (view.kind === "sent") {
    return (
      <div className="container-page max-w-2xl py-12" lang={ja ? "ja" : undefined}>
        <p className="hand">{t("thank you", "ありがとうございます")}</p>
        <h1 className="mt-1 text-title">{t("Review published", "感想を公開しました")}</h1>
        <p role="status" className="mt-3 text-muted">{t("Thank you for sharing your experience with future guests.", "これから参加する方への、貴重な情報をありがとうございます。")}</p>
        <ButtonLink href={ja ? "/ja/experiences" : "/experiences"} variant="secondary">{t("Browse experiences", "体験を探す")}</ButtonLink>
      </div>
    );
  }

  if (view.kind === "closed" || view.kind === "failed") {
    return (
      <div className="container-page max-w-2xl py-12" lang={ja ? "ja" : undefined}>
        <h1 className="text-title">{view.kind === "closed" ? t("This review link can't be used", "この感想のリンクは使えません") : t("We couldn't open your review", "感想を開けませんでした")}</h1>
        <p className="mt-3 text-muted">{view.kind === "closed" ? t("The link may have expired, been used, or no longer be available for this booking.", "リンクの期限が切れたか、すでに使われたか、このご予約では使えなくなった可能性があります。") : t("Please try again in a moment. Your link is still here.", "しばらくしてから、もう一度お試しください。リンクはまだ使えます。")}</p>
        <div className="mt-6 flex flex-wrap gap-3">
          {view.kind === "failed" ? <button type="button" onClick={() => void open()} className={buttonClass("primary")}>{t("Try again", "もう一度試す")}</button> : null}
          <ButtonLink href={ja ? "/bookings?lang=ja" : "/bookings"} variant={view.kind === "closed" ? "primary" : "secondary"}>{t("Find your booking", "ご予約を確認する")}</ButtonLink>
        </div>
      </div>
    );
  }

  const { invitation } = view;
  return (
    <div className="container-page max-w-2xl py-12" lang={ja ? "ja" : undefined}>
      <p className="hand">{t("your experience", "ご体験")}</p>
      <h1 className="mt-1 text-title">{ja ? `${invitation.experienceTitle}の感想` : `Review ${invitation.experienceTitle}`}</h1>
      <p className="mt-3 text-muted">{ja ? `ホスト：${invitation.hostDisplayName} · ` : `Hosted by ${invitation.hostDisplayName} · `}<time dateTime={invitation.sessionStartUtc}>{ja ? `${JAPAN_TIME_JA.format(new Date(invitation.sessionStartUtc))}（日本時間）` : `${JAPAN_TIME.format(new Date(invitation.sessionStartUtc))} Japan time`}</time></p>
      <p className="mt-3 text-muted">{t("Your review will be public as soon as you send it. You can send one review with this link.", "感想は、送るとすぐに公開されます。このリンクで送れる感想は、1件です。")}</p>
      <form onSubmit={(event) => void submit(event)} noValidate className="mt-8 space-y-6">
        {problem ? <div ref={alertBox} tabIndex={-1} role="alert" className="outline-none"><Notice tone="danger" title={problem} /></div> : null}
        <fieldset>
          <legend className={BOOKING_FIELD_LABEL_CLASS_V1}>{t("Your rating", "星の数")}</legend>
          <div className="mt-2 flex flex-wrap gap-3">
            {[5, 4, 3, 2, 1].map((value) => (
              <label key={value} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-2">
                <input type="radio" name="rating" value={value} checked={rating === value} onChange={() => setRating(value)} disabled={sending} />
                {ja ? `星${value}つ` : `${value} ${value === 1 ? "star" : "stars"}`}
              </label>
            ))}
          </div>
        </fieldset>
        <label className={BOOKING_FIELD_LABEL_CLASS_V1}>
          {t("Your name on the review", "感想に載せるお名前")}
          <input className={BOOKING_FIELD_INPUT_CLASS_V1} value={displayName} maxLength={60} required onChange={(event) => setDisplayName(event.target.value)} disabled={sending} />
        </label>
        <fieldset>
          {/* The review is shown to future guests in the language it is written in: the guest says which, and only EN or JA go (#885). */}
          <legend className={BOOKING_FIELD_LABEL_CLASS_V1}>{t("The language you write in", "感想を書く言語")}</legend>
          <div className="mt-2 flex flex-wrap gap-3">
            {([["EN", "English"], ["JA", "日本語"]] as const).map(([value, label]) => (
              <label key={value} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-2">
                <input type="radio" name="review-language" value={value} checked={reviewLanguage === value} onChange={() => setReviewLanguage(value)} disabled={sending} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <label className={BOOKING_FIELD_LABEL_CLASS_V1}>
          {t("Your review", "感想")}
          <textarea className={`${BOOKING_FIELD_INPUT_CLASS_V1} min-h-[140px] resize-y`} rows={5} value={body} maxLength={2000} required onChange={(event) => setBody(event.target.value)} disabled={sending} />
        </label>
        <fieldset>
          <legend className={BOOKING_FIELD_LABEL_CLASS_V1}>{t("What stood out? (optional)", "印象に残ったことは？（任意）")}</legend>
          <div className="mt-2 flex flex-wrap gap-3">
            {tags.map((tag) => (
              <label key={tag.value} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-2">
                <input type="checkbox" checked={selectedTags.includes(tag.value)} onChange={(event) => setSelectedTags((current) => event.target.checked ? [...current, tag.value] : current.filter((value) => value !== tag.value))} disabled={sending} />
                {reviewTagLabel(tag, ja)}
              </label>
            ))}
          </div>
        </fieldset>
        <label className={BOOKING_FIELD_LABEL_CLASS_V1}>
          {t("Where you're from (optional, public)", "お住まいの国や地域（任意・公開されます）")}
          <input className={BOOKING_FIELD_INPUT_CLASS_V1} value={originLabel} maxLength={60} onChange={(event) => setOriginLabel(event.target.value)} disabled={sending} />
        </label>
        <label className={BOOKING_FIELD_LABEL_CLASS_V1}>
          {t("A private note to your host (optional)", "ホストへの非公開のメモ（任意）")}
          <textarea className={`${BOOKING_FIELD_INPUT_CLASS_V1} min-h-[90px] resize-y`} rows={3} value={noteToHost} maxLength={500} onChange={(event) => setNoteToHost(event.target.value)} disabled={sending} />
        </label>
        <button type="submit" disabled={sending} aria-busy={sending || undefined} className={buttonClass("primary", "w-full sm:w-auto")}>{sending ? t("Publishing…", "公開しています…") : t("Publish review", "感想を公開する")}</button>
      </form>
    </div>
  );
}
