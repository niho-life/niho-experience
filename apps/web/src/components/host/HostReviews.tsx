"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { draftReviewReplyEnglish } from "@/host/actions";
import { guestMessageView } from "@/host/messages";
import type { HostNotice as HostNoticeValue } from "@/host/payout";
import { loadMoreReviewList, publishGuestReviewReply, reportGuestReview, translateGuestReviewBody } from "@/host/review-actions";
import {
  publishReviewReply,
  ratingLabel,
  replyDates,
  replyDraftFrom,
  reportReview,
  REVIEW_REPLY_TEXT_LIMIT,
  REVIEW_REPORT_NOTE_LIMIT,
  REVIEW_REPORT_REASONS,
  REVIEW_REPORTED_TEXT,
  reviewAnchor,
  reviewerLabel,
  reviewIdFromHash,
  reviewReplyDraftState,
  reviewReplyStage,
  reviewSessionLabel,
  reviewsHref,
  reviewsOf,
  reviewSummary,
  reviewSummaryNotes,
  reviewSummaryOfCounts,
  reviewTagLabels,
  sortReviews,
  type ReviewCount,
} from "@/host/reviews";
import type { HostReview, HostReviewReportReason, HostReviewText } from "@/host/types";
import { HOST_MENU_PATH, withProvider } from "@/lib/host/routes";
import { DISABLED, FIELD_LABEL, useFocusAfterRender } from "./editor-parts";
import { TEXTAREA } from "./fields";
import { CHOICE, CHOICE_INPUT, GROUP_LABEL } from "./HostBookingDialogs";
import { HostConfirmDialog } from "./HostConfirmDialog";
import { HostIcon } from "./HostIcon";
import { HostLeaveDialog, useHostLeaveGuard } from "./HostLeaveGuard";
import { hasDraftText, useAnyMessageDraft, useMessageDraftStore, type MessageDraftStore } from "./HostMessageDrafts";
import { isReplyConflict, ReviewConflictPanel } from "./HostReviewsConflict";
import { HostNotice } from "./HostNotice";
import { HostNoticeLine } from "./HostNoticeLine";
import { HostSegmented } from "./HostSegmented";
import { HostSubHeader } from "./HostSubHeader";
import { consoleButtonClass, hostActionClass } from "./host-ui";
import { replySignature, reportSignature, reviewAttempt, withRevision, withReviewTranslation, withSavedReview, type ReviewAttempt, type ReviewWrite } from "./live-review-state";
import { ReplyDraftFields, useReplyDraft } from "./ReplyDraftFields";
import { useHostTranslationAvailable } from "./HostTranslationContext";
import { HostPageBody, InitialAvatar, PageHead, RatingStars } from "./ui";
import { refreshHostBadges } from "./HostBadges";

/**
 * The reviewer's name is the review's anchor (`#review-{id}`) and takes focus: a fragment that
 * names an element that cannot take focus makes the browser move focus away to the page.
 */
const headingId = (id: string) => reviewAnchor(id);
const replyHeadingId = (id: string) => `${reviewAnchor(id)}-reply`;
const replyButtonId = (id: string) => `${reviewAnchor(id)}-reply-button`;
const SMALL_HEADING = "font-sans text-label";

/** What a guest wrote: NIHO's translation with their own words under it, or their words alone (and why). */
function ReviewText({ text, onTranslate, translating = false }: { text: HostReviewText; onTranslate?: () => void; translating?: boolean }) {
  const view = guestMessageView(text);
  // 英訳が使えない設定では、日本語の訳が無いのは失敗ではない。「日本語で読む」も「翻訳できませんでした」も出さず、原文のまま読んでもらう（#912）。
  const translation = useHostTranslationAvailable();
  const canTranslate = Boolean(onTranslate) && translation;
  return (
    <>
      <p lang={view.lang} className="whitespace-pre-wrap [overflow-wrap:anywhere]">
        {view.text}
      </p>
      {view.original ? (
        <p lang={text.language} className="mt-1.5 text-body  whitespace-pre-wrap text-muted [overflow-wrap:anywhere]">
          <span lang="ja" className="sr-only">
            原文：
          </span>
          {view.original}
        </p>
      ) : null}
      {view.note && (!view.untranslated || translation) ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-meta ">
          {!view.untranslated || !canTranslate ? <span className={["text-caption", (`inline-flex items-center rounded-full px-2  ${view.untranslated ? "bg-warn-pale text-warn" : "bg-info-pale text-info"}`)].filter(Boolean).join(" ")}>{view.note}</span> : null}
          {view.untranslated && canTranslate ? (
            <button type="button" onClick={onTranslate} disabled={translating} className={hostActionClass("outline", { small: true, extra: DISABLED })}>
              {translating ? "日本語にしています…" : "日本語で読む"}
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/** The host's published reply: the Japanese they wrote, the English the page shows behind 公開した英語, and when. */
function PublishedReply({ review }: { review: HostReview }) {
  const reply = review.reply;
  if (!reply) return null;
  const dates = replyDates(reply);
  return (
    <div className="text-body mt-6 rounded-[20px] bg-sand px-6 py-5">
      <h3 id={replyHeadingId(review.id)} tabIndex={-1} className={`${SMALL_HEADING} text-muted focus:outline-none`}>
        あなたの返信
      </h3>
      {reply.japanese ? (
        <>
          <p className="mt-0.5 whitespace-pre-wrap [overflow-wrap:anywhere]">{reply.japanese}</p>
          <details className="group mt-1.5">
            <summary className="text-action-sm inline-flex min-h-11 cursor-pointer list-none items-center gap-1 text-moss [&::-webkit-details-marker]:hidden">
              公開した英語
              <HostIcon name="chevronDown" className="size-3.5 group-open:rotate-180" />
            </summary>
            <p lang="en" className="mt-1 whitespace-pre-wrap text-muted [overflow-wrap:anywhere]">
              {reply.english}
            </p>
          </details>
        </>
      ) : (
        <p lang="en" className="mt-0.5 whitespace-pre-wrap [overflow-wrap:anywhere]">
          {reply.english}
        </p>
      )}
      <p className="text-meta mt-2 text-muted">{[dates.published, dates.edited].filter(Boolean).join(" · ")}</p>
    </div>
  );
}

export interface ReplyInput {
  japanese: string;
  english: string;
}

/**
 * 返信する / 返信を直す: 日本語で書く → 英語にする → "公開される英語" (英語を作り直す / 英語を直す)
 * → 返信を公開する. A correction starts from the published reply and waits for a change. Hidden
 * (not dropped) while another review's reply is open, so the Japanese written so far stays; so
 * does a reply the store could not take (`busy` while it is sent, live).
 */
function ReviewReplyComposer({ review, providerId, hidden, busy, conflict, reloadHref, replyDrafts, onPublish, onCancel }: { review: HostReview; providerId: string; hidden: boolean; busy: ReviewBusy | null; conflict: boolean; reloadHref: string; replyDrafts: MessageDraftStore; onPublish: (reply: ReplyInput) => void; onCancel: () => void }) {
  const japaneseField = useRef<HTMLTextAreaElement>(null);
  const published = review.reply;
  const draft = useReplyDraft((japanese) => draftReviewReplyEnglish({ providerId, reviewId: review.id, japanese }), { initial: published ? replyDraftFrom(published) : undefined });
  const { canSend, unchanged } = reviewReplyDraftState(draft, published);
  const [discarding, setDiscarding] = useState(false);
  const stay = useRef<HTMLButtonElement>(null);
  // 書いた分が失われるのは、公開済みの返信から変えたとき・新しく書いたときだけ（直していない「返信を直す」は失うものが無い）。
  const written = !unchanged && hasDraftText(draft);

  // 書きかけは、画面を離れるときの確認のため、この画面のメモリにだけ知らせる（保存はしない）。
  useEffect(() => {
    if (written) replyDrafts.write(review.id, { japanese: draft.japanese, english: draft.english, madeFrom: null, direct: false, attempt: null });
    else replyDrafts.clear(review.id);
  }, [replyDrafts, review.id, written, draft.japanese, draft.english]);
  useEffect(() => () => replyDrafts.clear(review.id), [replyDrafts, review.id]);

  // Opened (again): the Japanese is where the host goes on.
  useEffect(() => {
    if (!hidden) japaneseField.current?.focus();
  }, [hidden]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSend || draft.drafting || busy !== null) return;
    onPublish({ japanese: draft.japanese, english: draft.english });
  };

  return (
    <>
      <form onSubmit={submit} hidden={hidden} aria-label={`${review.reviewer.name} さんへの返信`} aria-busy={busy !== null || undefined} className="mt-6 border-t border-line pt-6">
        <ReplyDraftFields
          airy
          draft={draft}
          japaneseRef={japaneseField}
          maxLength={REVIEW_REPLY_TEXT_LIMIT}
          englishLabel="公開される英語"
          submitLabel={busy === "reply" ? "公開しています…" : "返信を公開する"}
          canSubmit={canSend && busy === null}
          disabled={busy !== null}
          extra={
            <button type="button" onClick={() => (written ? setDiscarding(true) : onCancel())} disabled={busy !== null} className={hostActionClass("link", { extra: DISABLED })}>
              やめる
            </button>
          }
        />
        <p className="text-meta mt-3 text-muted">{unchanged ? "日本語か英語を直すと公開できます" : "返信は体験のページに英語で公開されます"}</p>
        {conflict ? <ReviewConflictPanel reply={draft} reloadHref={reloadHref} /> : null}
      </form>
      {/* 確認は別の form を持つので、返信の form の外に置く。 */}
      {discarding ? (
        <HostConfirmDialog
          title="書いた返信を消しますか？"
          description="ここまでに書いた日本語と英語は消えます。公開済みの返信は変わりません。"
          focusRef={stay}
          stayRef={stay}
          confirm={<button type="submit" className={consoleButtonClass("primary")}>返信を消す</button>}
          onConfirm={onCancel}
          onClose={() => setDiscarding(false)}
        />
      ) : null}
    </>
  );
}

/**
 * NIHO に報告する: the reason first (個人情報・事実と違う・不適切・その他) and, if the host wants,
 * a word for NIHO. The review stays as it is until NIHO decides. Nothing happens until its own
 * button is pressed; it waits for a reason.
 */
function ReviewReportDialog({ review, onConfirm, onClose }: { review: HostReview; onConfirm: (reason: HostReviewReportReason, note: string) => void; onClose: () => void }) {
  const baseId = useId();
  const [reason, setReason] = useState<HostReviewReportReason | null>(null);
  const [note, setNote] = useState("");
  const first = useRef<HTMLInputElement>(null);
  const hintId = `${baseId}-waiting`;
  return (
    <HostConfirmDialog
      title="このレビューを NIHO に報告しますか？"
      description={`${reviewerLabel(review)} のレビューを NIHO が確認します。報告してもレビューは隠れません。どうするかは NIHO が決めます。`}
      focusRef={first}
      hint={
        reason ? null : (
          <p id={hintId} className="basis-full text-meta text-muted">
            理由を選ぶと報告できます
          </p>
        )
      }
      confirm={
        <button type="submit" disabled={!reason} aria-describedby={reason ? undefined : hintId} className={consoleButtonClass("primary", "md", DISABLED)}>
          NIHO に報告する
        </button>
      }
      onConfirm={() => {
        if (reason) onConfirm(reason, note.trim());
      }}
      onClose={onClose}
    >
      <fieldset className="mt-4 min-w-0">
        <legend className={GROUP_LABEL}>報告の理由</legend>
        <div className="flex flex-wrap gap-2">
          {REVIEW_REPORT_REASONS.map((item, index) => (
            <label key={item.value} className={["text-label", (`${CHOICE} inline-flex min-h-9 items-center rounded-full px-3.5 py-1  `)].filter(Boolean).join(" ")}>
              <input
                ref={index === 0 ? first : undefined}
                type="radio"
                name={`${baseId}-reason`}
                value={item.value}
                checked={reason === item.value}
                onChange={() => setReason(item.value)}
                className={`${CHOICE_INPUT} rounded-full`}
              />
              {item.label}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="mt-4 flex flex-col gap-1.5">
        <label htmlFor={`${baseId}-note`} className={FIELD_LABEL}>
          ひとこと（任意）
        </label>
        <textarea id={`${baseId}-note`} rows={3} maxLength={REVIEW_REPORT_NOTE_LIMIT} value={note} onChange={(event) => setNote(event.currentTarget.value)} className={TEXTAREA} />
      </div>
    </HostConfirmDialog>
  );
}

interface ReviewRowProps {
  review: HostReview;
  hidden: boolean;
  experienceTitle: string;
  providerId: string;
  /** This review's reply was opened and is kept (hidden while another one is open). */
  kept: boolean;
  /** …and it is the one shown. */
  composing: boolean;
  /** Live: its reply or report is with the store. */
  busy: ReviewBusy | null;
  notice: HostNoticeValue | null;
  /** The one 返信する on the screen that is leaf-colored (#843): the first review still without a reply, while no reply is open. */
  primary: boolean;
  /** 競合の案内の「ページを読み直す」の行き先（開いている絞り込みのまま）。 */
  reloadHref: string;
  replyDrafts: MessageDraftStore;
  onReply: () => void;
  onCancel: () => void;
  onPublish: (reply: ReplyInput) => void;
  onTranslate?: () => void;
  onReport: () => void;
}

/**
 * One review: who and where from, the session and the stars, the good points, the guest's words
 * (translated, with the original), the note for the host, the reply and 報告する. Every review is
 * published when written (owner decision 2026-10-31), so each one takes a reply.
 */
function ReviewRow({ review, hidden, experienceTitle, providerId, kept, composing, busy, notice, primary, reloadHref, replyDrafts, onReply, onCancel, onPublish, onTranslate, onReport }: ReviewRowProps) {
  const stage = reviewReplyStage(review);
  const tags = reviewTagLabels(review.tags);
  return (
    <li hidden={hidden} className="min-w-0">
      <div className="flex items-center gap-4">
        <InitialAvatar name={review.reviewer.name} className="size-12 text-heading" />
        <div className="min-w-0">
          <h2 id={headingId(review.id)} tabIndex={-1} className="text-heading scroll-mt-[calc(5rem+var(--host-top,0px))] font-sans [overflow-wrap:anywhere] focus:outline-none">
            {reviewerLabel(review)}
          </h2>
          <p className="text-meta text-muted [overflow-wrap:anywhere]">{reviewSessionLabel(review, experienceTitle)}</p>
          <p><RatingStars rating={review.rating} label={ratingLabel(review.rating)} /></p>
        </div>
      </div>

      {tags.length ? (
        <ul aria-label="よかった点" className="mt-5 flex flex-wrap gap-2">
          {tags.map((tag) => (
            <li key={tag} className="text-meta inline-flex min-h-7 items-center rounded-full bg-sand px-3 text-muted">
              {tag}
            </li>
          ))}
        </ul>
      ) : null}

      <div className="text-body mt-5">
        <ReviewText text={review.body} onTranslate={onTranslate} translating={busy === "translate"} />
      </div>

      {review.privateNote ? (
        <div className="text-body mt-5 rounded-[20px] bg-leaf-pale px-6 py-5">
          <h3 className={`${SMALL_HEADING} mb-1 text-moss`}>あなただけへのメモ</h3>
          <ReviewText text={review.privateNote} />
        </div>
      ) : null}

      {stage === "replied" && !composing ? <PublishedReply review={review} /> : null}
      {kept ? <ReviewReplyComposer review={review} providerId={providerId} hidden={!composing} busy={busy} conflict={isReplyConflict(notice)} reloadHref={reloadHref} replyDrafts={replyDrafts} onPublish={onPublish} onCancel={onCancel} /> : null}

      <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2">
        {composing ? null : (
          <button id={replyButtonId(review.id)} type="button" aria-describedby={headingId(review.id)} onClick={onReply} disabled={busy !== null}
            className={hostActionClass(primary ? "primary" : "outline", { small: !primary, extra: DISABLED })}>
            {stage === "replied" ? "返信を直す" : "返信する"}
          </button>
        )}
        {review.report ? (
          <span className="text-meta ml-auto inline-flex min-h-11 items-center gap-1 text-muted">
            <HostIcon name="check" className="size-3.5" />
            報告済み
          </span>
        ) : (
          <button type="button" aria-describedby={headingId(review.id)} onClick={onReport} disabled={busy !== null} className={hostActionClass("link", { extra: `ml-auto ${DISABLED}` })}>
            {busy === "report" ? "報告しています…" : "報告する"}
          </button>
        )}
      </div>
      <HostNoticeLine notice={notice} className="mt-2" />
    </li>
  );
}

export interface HostReviewsProps {
  reviews: readonly HostReview[];
  /** The provider's experiences, for the select and each review's session line. */
  experiences: readonly { id: string; title: string }[];
  /** The moment a reply or a report is dated with (YYYY-MM-DDTHH:MM, JST; the preview's fixed one in mock mode). */
  now: string;
  /** The URL's own `?providerId=` (when well formed), carried on every link. */
  linkProviderId: string | null;
  /** The provider shown: 英語にする asks NIHO for its reviews. */
  providerId: string;
  /** A requested provider could not be opened; the selected fallback stays usable. */
  pageNotice?: string;
  /**
   * Reviews kept in the experience DB (#108, http mode): a reply and a report go to the store, and the
   * review it answers replaces the one on the screen. `revisions` holds each review's reply revision (0:
   * none yet), which a correction is checked against. The screen reads them a page at a time:
   * `nextCursor` reads the next one (続きを見る), null when every review is here; `counts` count all of
   * them by experience, for the average. Absent in mock mode.
   */
  live?: { revisions: Readonly<Record<string, number>>; nextCursor: string | null; counts: readonly ReviewCount[] } | null;
}

const LIVE_FAILED: Record<ReviewWrite, string> = {
  reply: "返信を公開できませんでした。時間をおいて、もう一度お試しください。",
  report: "報告できませんでした。時間をおいて、もう一度お試しください。",
};
type ReviewBusy = ReviewWrite | "translate";
const MORE_FAILED = "レビューを読み込めませんでした。時間をおいて、もう一度お試しください。";

/**
 * レビュー (#108, the journey mock's H4): every review of the provider's experiences, the newest
 * first, with the published ones' average on top; one experience's with `?experience=` (a select
 * from two experiences). A screen under メニュー (phones: "‹ メニュー", no bottom tabs).
 * `#review-{id}` scrolls to one review and focuses its name.
 *
 * Mock mode: a reply and a report change this screen only (the preview note says nothing is kept).
 * Reviews kept in the experience DB (`live`, #108) send them to the store and show the review it
 * reads back; one that fails keeps what the host wrote and says why. They come a page at a time
 * (続きを見る), while the average and the select count all of them.
 */
export function HostReviews({ reviews: initialReviews, experiences, now, linkProviderId, providerId, live = null, pageNotice }: HostReviewsProps) {
  const searchParams = useSearchParams();
  const [reviews, setReviews] = useState<readonly HostReview[]>(initialReviews);
  /** The reviews whose reply was opened and is kept, and the one shown: one at a time. */
  const [drafts, setDrafts] = useState<readonly string[]>([]);
  const [composing, setComposing] = useState<string | null>(null);
  const [notices, setNotices] = useState<Readonly<Record<string, HostNoticeValue | null>>>({});
  const [reporting, setReporting] = useState<HostReview | null>(null);
  /** Live: each reply's revision, what is with the store (by review), and the command id of each try. */
  const [revisions, setRevisions] = useState<Readonly<Record<string, number>>>(live?.revisions ?? {});
  const [busy, setBusy] = useState<Readonly<Record<string, ReviewBusy>>>({});
  /** Live: where the next page starts (null once every review is here), and how reading it went. */
  const [cursor, setCursor] = useState<string | null>(live?.nextCursor ?? null);
  const [more, setMore] = useState<{ busy: boolean; failed: string | null }>({ busy: false, failed: null });
  const sending = useRef<Set<string>>(new Set());
  const attempts = useRef<Map<string, ReviewAttempt>>(new Map());
  const focusLater = useFocusAfterRender();
  // 書きかけの返信があるまま別の画面へ移ると、確認を出す（メモリだけ。保存はしない）。
  const replyDrafts = useMessageDraftStore();
  const anyReplyDraft = useAnyMessageDraft(replyDrafts);
  const leaveGuard = useHostLeaveGuard(anyReplyDraft ? "dirty" : null);

  const requested = searchParams.get("experience");
  const experienceId = experiences.some((experience) => experience.id === requested) ? requested : null;
  const shown = sortReviews(reviewsOf(reviews, experienceId));
  const allReviews = sortReviews(reviews);
  const summary = live ? reviewSummaryOfCounts(live.counts, experienceId) : reviewSummary(shown);
  const notes = reviewSummaryNotes(summary);
  const titleOf = (id: string) => experiences.find((experience) => experience.id === id)?.title ?? "";

  // メニュー's "読んで返信する" leads to one review: its name takes focus (and the screen scrolls there).
  useEffect(() => {
    const focusRequested = () => {
      const id = reviewIdFromHash(window.location.hash);
      if (id) document.getElementById(headingId(id))?.focus();
    };
    focusRequested();
    window.addEventListener("hashchange", focusRequested);
    return () => window.removeEventListener("hashchange", focusRequested);
  }, []);

  // Functional updates: a live answer arrives after other changes on the screen.
  const replace = (updated: HostReview) => {
    setReviews((current) => withSavedReview(current, updated));
    refreshHostBadges();
  };
  const say = (id: string, text: string) => setNotices((current) => ({ ...current, [id]: text ? { tone: "success", message: text } : null }));
  const fail = (id: string, text: string) => setNotices((current) => ({ ...current, [id]: { tone: "error", message: text } }));
  const drop = (id: string) => {
    setDrafts((current) => current.filter((draft) => draft !== id));
    setComposing((current) => (current === id ? null : current));
  };

  const reply = (id: string) => {
    setDrafts((current) => (current.includes(id) ? current : [...current, id]));
    setComposing(id);
    say(id, "");
  };

  /** やめる: the reply written so far goes; focus is back on the button that opened it. */
  const cancel = (id: string) => {
    drop(id);
    focusLater(replyButtonId(id));
  };

  /**
   * Live: one reply or report with the store at a time per review. The same try again (a failure
   * retried as it was) keeps its command id, so the store takes it once. Null when it failed.
   */
  const sendLive = async <T,>(review: HostReview, write: ReviewWrite, signature: string, run: (commandId: string) => Promise<T>): Promise<T | null> => {
    if (sending.current.has(review.id)) return null;
    const key = `${write}:${review.id}`;
    const attempt = reviewAttempt(attempts.current.get(key), signature, () => crypto.randomUUID());
    attempts.current.set(key, attempt);
    sending.current.add(review.id);
    setBusy((current) => ({ ...current, [review.id]: write }));
    say(review.id, "");
    try {
      return await run(attempt.commandId);
    } catch {
      fail(review.id, LIVE_FAILED[write]);
      return null;
    } finally {
      sending.current.delete(review.id);
      setBusy((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== review.id)));
    }
  };

  /** Live: the review the store answered, and its reply revision for the next correction. */
  const settle = (write: ReviewWrite, saved: { review: HostReview; revision: number }) => {
    attempts.current.delete(`${write}:${saved.review.id}`);
    replace(saved.review);
    setRevisions((current) => withRevision(current, saved.review.id, saved.revision));
  };

  /** Live: explicitly translate this one public review body. Reply drafts stay mounted and untouched. */
  const translateBody = async (review: HostReview) => {
    if (sending.current.has(review.id)) return;
    sending.current.add(review.id);
    setBusy((current) => ({ ...current, [review.id]: "translate" }));
    say(review.id, "");
    try {
      const result = await translateGuestReviewBody({ providerId, reviewId: review.id });
      if (!result.ok) {
        fail(review.id, result.message);
        return;
      }
      setReviews((current) => withReviewTranslation(current, result.review));
      say(review.id, result.message);
    } catch {
      fail(review.id, "日本語にできませんでした。原文を読みながら返信するか、もう一度お試しください");
    } finally {
      sending.current.delete(review.id);
      setBusy((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== review.id)));
    }
  };

  const publishLive = async (review: HostReview, input: ReplyInput) => {
    const result = await sendLive(review, "reply", replySignature(review.id, input), (commandId) =>
      publishGuestReviewReply({ providerId, reviewId: review.id, japanese: input.japanese, english: input.english, commandId, expectedRevision: revisions[review.id] ?? 0 }),
    );
    if (!result) return;
    if (!result.ok) {
      // What the host wrote stays on the screen.
      fail(review.id, result.message);
      return;
    }
    settle("reply", result);
    drop(review.id);
    say(review.id, result.message);
    focusLater(replyHeadingId(review.id));
  };

  /** The dialog closes at once: the review's name takes focus, and the line under it says how the report went. */
  const reportLive = async (review: HostReview, reason: HostReviewReportReason, note: string) => {
    focusLater(headingId(review.id));
    const result = await sendLive(review, "report", reportSignature(review.id, reason, note), (commandId) => reportGuestReview({ providerId, reviewId: review.id, reason, note, commandId }));
    if (!result) return;
    if (!result.ok) {
      fail(review.id, result.message);
      return;
    }
    settle("report", result);
    say(review.id, result.message);
  };

  const publish = (review: HostReview, input: ReplyInput) => {
    if (live) {
      void publishLive(review, input);
      return;
    }
    const updated = publishReviewReply(review, input, now);
    if (updated === review) return;
    replace(updated);
    drop(review.id);
    say(review.id, review.reply ? "返信を直しました" : "返信を公開しました");
    focusLater(replyHeadingId(review.id));
  };

  /** Live: 続きを見る joins the next page to the list (a review already on it keeps what happened to it here). */
  const loadMore = async () => {
    if (!cursor || more.busy) return;
    setMore({ busy: true, failed: null });
    let result: Awaited<ReturnType<typeof loadMoreReviewList>>;
    try {
      result = await loadMoreReviewList({ providerId, cursor });
    } catch {
      setMore({ busy: false, failed: MORE_FAILED });
      return;
    }
    if (!result.ok) {
      setMore({ busy: false, failed: result.message });
      return;
    }
    const page = result;
    setReviews((current) => [...current, ...page.reviews.filter((review) => !current.some((known) => known.id === review.id))]);
    setRevisions((current) => ({ ...page.revisions, ...current }));
    setCursor(page.nextCursor);
    setMore({ busy: false, failed: null });
  };

  // Mock mode keeps the report on this screen.
  const report = (review: HostReview, reason: HostReviewReportReason, note: string) => {
    if (live) {
      void reportLive(review, reason, note);
      return;
    }
    replace(reportReview(review, reason, now, note));
    say(review.id, REVIEW_REPORTED_TEXT);
    focusLater(headingId(review.id));
  };

  // 1つ目だけ葉色: the first review (in the order shown) that still has no reply, while no reply is open (the open one's 返信を公開する is the leaf).
  const primaryReplyId = composing ? null : shown.find((review) => reviewReplyStage(review) !== "replied")?.id ?? null;
  const countLine = `公開 ${summary.published} 件`;

  return (
    <>
      <HostSubHeader backHref={withProvider(HOST_MENU_PATH, linkProviderId)} backLabel="メニュー" title="" />
      <HostPageBody width="page">
        <PageHead title="レビュー" />
        {pageNotice ? <div className="mb-8"><HostNotice tone="stop">{pageNotice}</HostNotice></div> : null}

        {summary.average || summary.published > 0 ? (
          <div className="flex flex-col items-center gap-2 pt-4 pb-10 text-center md:pb-14">
            {summary.average ? (
              <>
                <p className="text-display tabular-nums">
                  <span className="sr-only">平均 </span>
                  {summary.average}
                  <span className="sr-only"> 点</span>
                </p>
                <p className="text-body text-muted tabular-nums">{countLine}</p>
              </>
            ) : <p className="text-title tabular-nums">{countLine}</p>}
          </div>
        ) : null}
        {notes.length ? (
          <ul aria-label="レビューの要約" className="text-meta mb-8 flex flex-wrap justify-center gap-x-4 gap-y-1 text-center text-muted">
            {notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        ) : null}
        {experiences.length > 1 ? (
          <div className="mb-10 flex justify-center md:mb-14">
            <HostSegmented
              label="体験で絞り込む"
              current={experienceId ?? ""}
              items={[{ key: "", label: "すべての体験" }, ...experiences.map((experience) => ({ key: experience.id, label: experience.title }))]}
              onSelect={(key) => window.history.pushState(null, "", reviewsHref({ providerId: linkProviderId, experience: key || null }))}
            />
          </div>
        ) : null}

        <section aria-label="レビューの一覧" className="border-t border-line pt-12 md:pt-16">
          {allReviews.length ? (
            <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(26rem,100%),1fr))] gap-x-20 gap-y-16">
              {allReviews.map((review) => (
                <ReviewRow
                  key={review.id}
                  review={review}
                  hidden={!!experienceId && review.experienceId !== experienceId}
                  experienceTitle={titleOf(review.experienceId)}
                  providerId={providerId}
                  kept={drafts.includes(review.id)}
                  composing={composing === review.id}
                  busy={busy[review.id] ?? null}
                  notice={notices[review.id] ?? null}
                  primary={primaryReplyId === review.id}
                  reloadHref={reviewsHref({ providerId: linkProviderId, experience: experienceId })}
                  replyDrafts={replyDrafts}
                  onReply={() => reply(review.id)}
                  onCancel={() => cancel(review.id)}
                  onPublish={(input) => publish(review, input)}
                  onTranslate={live && review.body.language !== "ja" && review.body.translation === null ? () => void translateBody(review) : undefined}
                  onReport={() => setReporting(review)}
                />
              ))}
            </ul>
          ) : null}
          {!shown.length && !cursor ? (
            <p className="text-body py-12 text-center text-muted">レビューはまだありません</p>
          ) : null}
          {live && cursor ? (
            <div className="mt-14 flex flex-col items-center gap-3">
              {more.failed ? <p role="alert" className="text-body text-center text-muted">{more.failed}</p> : null}
              <button type="button" disabled={more.busy} onClick={() => void loadMore()} className={hostActionClass("outline", { extra: DISABLED })}>
                {more.busy ? "読み込み中…" : "続きを見る"}
              </button>
            </div>
          ) : null}
        </section>
      </HostPageBody>
      {leaveGuard.asking ? <HostLeaveDialog title="書きかけの返信があります" body="このまま移動すると、書いた返信は失われます。" requestKey={leaveGuard.requestKey} onStay={leaveGuard.stay} onLeave={leaveGuard.leave} /> : null}
      {reporting ? <ReviewReportDialog review={reporting} onConfirm={(reason, note) => report(reporting, reason, note)} onClose={() => setReporting(null)} /> : null}
    </>
  );
}
