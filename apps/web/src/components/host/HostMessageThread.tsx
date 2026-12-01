"use client";

import Link from "next/link";
import { useHostTranslationAvailable } from "./HostTranslationContext";
import { useEffect, useId, useMemo, useRef, useState, type MouseEvent, type MouseEventHandler } from "react";
import { bookingsHref } from "@/host/bookings";
import { shortDateWithWeekdayJa } from "@/host/format";
import { BOOKING_THREAD_CLOSED_TEXT, guestMessageView, REPLY_STATUS, threadContext, threadHeading, waitingSince } from "@/host/messages";
import type { HostConversationExperience, HostConversationPerson, HostGuestMessage, HostReplyMessage, HostSupportMessage, HostThread, HostThreadMessage } from "@/host/types";
import { HostContactLink } from "./HostContactLink";
import { HostConfirmDialog } from "./HostConfirmDialog";
import { HostIcon } from "./HostIcon";
import { HostReloadAction } from "./HostReload";
import { HostSwitch } from "./HostSwitch";
import { consoleButtonClass, hostActionClass } from "./host-ui";
import { HostMessageComposer, type SendReply } from "./HostMessageComposer";
import type { MessageDraftStore } from "./HostMessageDrafts";
import { honorificName, MessageAvatar, useLatestMessage, useMessageViewport } from "./HostMessageUI";
import { bookingTimingLabel, guestLanguageLabel, isResolved, RESOLVE_CONFIRM_BODY, RESOLVED_EXPLANATION } from "./HostMessageWords";

export type { ReplyInput } from "./HostMessageComposer";

const BUBBLE = "max-w-full rounded-[22px] px-5 py-3.5 text-body whitespace-pre-wrap [overflow-wrap:anywhere]";
// 押せる範囲は 44px 以上（host-airy-v1 の決めごと10）。
const TEXT_BUTTON = "inline-flex min-h-11 items-center text-meta text-muted underline decoration-line-strong underline-offset-[3px] hover:decoration-current";
const MESSAGE_WIDTH = "min-w-0 max-w-[min(78%,560px)]";

const isPersonThread = (thread: HostThread) => Boolean(thread.person) || (thread.booking === null && (thread.experienceId === "person-page" || thread.experienceId.startsWith("person-page:")));
const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;
const messageTime = (at: string) => at.split("T")[1] ?? at;

function dateLabel(date: string, today: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  const base = new Date(`${today}T00:00:00Z`);
  const distance = Math.round((base.getTime() - day.getTime()) / 86_400_000);
  if (distance === 0) return "今日";
  if (distance === 1) return "昨日";
  const weekdays = ["日", "月", "火", "水", "木", "金", "土"];
  return `${day.getUTCMonth() + 1}月${day.getUTCDate()}日（${weekdays[day.getUTCDay()]}）`;
}

function bookingDistance(date: string, today: string): string {
  const distance = Math.round((new Date(`${date}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()) / 86_400_000);
  if (distance === 0) return "本日の予約です";
  if (distance === 1) return "明日の予約です";
  if (distance > 1) return `予約まであと${distance}日です`;
  return "開催済みの予約です";
}

function hostPerson(message: HostReplyMessage, viewer: HostConversationPerson | null, mock: boolean): HostConversationPerson | null {
  return message.author ?? (mock ? viewer : null);
}

function sameHost(previous: HostReplyMessage, current: HostReplyMessage, viewer: HostConversationPerson | null, mock: boolean): boolean {
  if (current.sameSenderAsPrevious !== undefined) return current.sameSenderAsPrevious;
  if (!mock) return false;
  return hostPerson(previous, viewer, true)?.name === hostPerson(current, viewer, true)?.name;
}

function toggleId(values: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(values);
  if (!next.delete(id)) next.add(id);
  return next;
}

type TimelineItem = { kind: "date"; date: string } | { kind: "message"; message: HostThreadMessage; groupStart: boolean; groupEnd: boolean };

function timeline(messages: readonly HostThreadMessage[], viewer: HostConversationPerson | null, mock: boolean): TimelineItem[] {
  const result: TimelineItem[] = [];
  let lastDate = "";
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]!;
    const date = message.at.split("T")[0] ?? "";
    if (date !== lastDate) {
      result.push({ kind: "date", date });
      lastDate = date;
    }
    const previous = messages[index - 1];
    const next = messages[index + 1];
    const withPrevious = Boolean(previous && previous.at.split("T")[0] === date && previous.from === message.from && (message.from !== "host" || (previous.from === "host" && sameHost(previous, message, viewer, mock))));
    const withNext = Boolean(next && next.at.split("T")[0] === date && next.from === message.from && (next.from !== "host" || (message.from === "host" && sameHost(message, next, viewer, mock))));
    result.push({ kind: "message", message, groupStart: !withPrevious, groupEnd: !withNext });
  }
  return result;
}

function GuestMessage({ message, guest, groupStart, groupEnd, original, onToggle }: { message: HostGuestMessage; guest: string; groupStart: boolean; groupEnd: boolean; original: boolean; onToggle: () => void }) {
  const view = guestMessageView(message);
  // 英訳が使えない設定では、訳が無いのは失敗ではない。原文（英語）のまま出し、「翻訳できませんでした」とは言わない（#912）。
  const translation = useHostTranslationAvailable();
  const canToggle = view.original !== null;
  return (
    <li data-message className={`flex items-end gap-3 ${groupStart ? "mt-4" : "mt-1"}`}>
      <span className="grid w-9 shrink-0 place-items-center">{groupEnd ? <MessageAvatar name={guest} className="size-9 text-meta" /> : null}</span>
      <div className={MESSAGE_WIDTH}>
        {groupStart ? <p className="text-meta px-1 pb-1 text-muted">{firstName(guest)} · <time dateTime={`${message.at}+09:00`}>{messageTime(message.at)}</time>{message.viaEmail ? <span> · メールで返信</span> : null}</p> : message.viaEmail ? <p className="text-meta px-1 pb-1 text-muted"><time dateTime={`${message.at}+09:00`}>{messageTime(message.at)}</time> · メールで返信</p> : null}
        <p lang={original && view.original ? message.language : view.lang} className={`${BUBBLE} bg-sand`}>{original && view.original ? view.original : view.text}</p>
        {canToggle || (view.untranslated && translation) ? (
          <p className="text-meta flex min-h-11 flex-wrap items-center gap-x-3 px-1 text-muted">
            {canToggle ? <><span>{original ? "原文" : view.note}</span><button type="button" onClick={onToggle} className={TEXT_BUTTON}>{original ? "訳を見る" : "原文を見る"}</button></> : null}
            {view.untranslated && translation ? <span className="font-strong text-warn">翻訳できませんでした</span> : null}
          </p>
        ) : null}
      </div>
    </li>
  );
}

function ReplyMessage({ message, viewer, mock, groupStart, groupEnd, english, onToggle }: { message: HostReplyMessage; viewer: HostConversationPerson | null; mock: boolean; groupStart: boolean; groupEnd: boolean; english: boolean; onToggle: () => void }) {
  const author = hostPerson(message, viewer, mock);
  const isSelf = message.author?.isSelf ?? (mock && viewer !== null);
  const showStatus = message.status !== "sent" || groupEnd;
  const name = author?.name ?? "ホスト";
  return (
    <li data-message className={`flex flex-row-reverse items-end gap-3 ${groupStart ? "mt-4" : "mt-1"}`}>
      <span className="grid w-9 shrink-0 place-items-center">{groupEnd ? <MessageAvatar person={author} name={name} className="size-9 text-meta" /> : null}</span>
      <div className={`${MESSAGE_WIDTH} text-right`}>
        {groupStart ? <p className="text-meta px-1 pb-1 text-muted">{isSelf ? "あなた" : name} · <time dateTime={`${message.at}+09:00`}>{messageTime(message.at)}</time></p> : null}
        <p lang={english || !message.japanese ? "en" : "ja"} className={`${BUBBLE} text-left ${isSelf ? "bg-ink text-white" : "bg-sand text-ink"}`}>{english ? message.english : message.japanese || message.english}</p>
        {(message.japanese && message.english) || showStatus ? (
          <p className="text-meta flex min-h-11 flex-wrap items-center justify-end gap-x-3 px-1 text-muted">
            {message.japanese && message.english ? <button type="button" onClick={onToggle} className={TEXT_BUTTON}>{english ? "日本語を見る" : "送った英語を見る"}</button> : null}
            {showStatus ? <span className={message.status === "failed" ? "font-strong text-danger" : ""}>{message.status === "sent" ? "✓ メールで送信済み" : REPLY_STATUS[message.status]}</span> : null}
          </p>
        ) : null}
      </div>
    </li>
  );
}

function SupportMessage({ message, groupStart, groupEnd }: { message: HostSupportMessage; groupStart: boolean; groupEnd: boolean }) {
  const showStatus = message.status !== "sent" || groupEnd;
  return (
    <li data-message className={`flex flex-row-reverse items-end gap-3 ${groupStart ? "mt-4" : "mt-1"}`}>
      <span className="grid w-9 shrink-0 place-items-center">{groupEnd ? <MessageAvatar name="NIHOサポート" className="size-9 !bg-info-pale text-meta !text-info" /> : null}</span>
      <div className={`${MESSAGE_WIDTH} text-right`}>
        {groupStart ? <p className="text-meta px-1 pb-1 text-muted">NIHOサポート · <time dateTime={`${message.at}+09:00`}>{messageTime(message.at)}</time></p> : null}
        <p lang="en" className={`${BUBBLE} bg-sand text-left text-ink`}>{message.english}</p>
        {showStatus ? <p className={`text-meta flex min-h-11 items-center justify-end px-1 ${message.status === "failed" ? "font-strong text-danger" : "text-muted"}`}>{REPLY_STATUS[message.status]}</p> : null}
      </div>
    </li>
  );
}

function ContextImage({ experience, className = "size-[72px] rounded-[20px]" }: { experience: HostConversationExperience; className?: string }) {
  const url = experience.coverUrl;
  if (url) {
    // Public cover/profile URLs are selected by the host response and may use more than one configured origin.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt="" referrerPolicy="no-referrer" className={`${className} shrink-0 object-cover`} />;
  }
  return <span aria-hidden="true" className={`${className} block shrink-0 bg-sand`} />;
}

function ThreadIntro({ thread, experience, today }: { thread: HostThread; experience: HostConversationExperience; today: string }) {
  if (isPersonThread(thread)) return <div className="text-meta flex flex-col items-center px-3 pt-6 pb-1 text-center text-muted"><span className={thread.person ? "mt-2" : ""}>{thread.person ? `${honorificName(thread.person.name)}のページから届きました` : "人物ページから届きました"}</span></div>;
  return <div className="text-meta flex flex-col items-center px-3 pt-6 pb-1 text-center text-muted"><ContextImage experience={experience} /><b className="text-label mt-2 block text-ink">{experience.title}</b><span>{thread.booking ? bookingDistance(thread.booking.date, today) : "についての質問です"}</span></div>;
}

const PAGE_LINK = "text-meta mt-1 inline-flex min-h-11 items-center gap-1 text-ink underline underline-offset-4 hover:text-moss";

/** 予約の会話の右列（#842）：写真つきの要約（日時・人数・予約）と「予約を見る」。予約は日付と受け付けているか（`closed`）だけが分かる（#869：予約の画面の区分と同じ言葉）。 */
function BookingSummary({ thread, experience, linkProviderId, today }: { thread: HostThread & { booking: NonNullable<HostThread["booking"]> }; experience: HostConversationExperience; linkProviderId: string | null; today: string }) {
  const { booking } = thread;
  const rows = [
    ["日時", `${shortDateWithWeekdayJa(booking.date)}${booking.start}`],
    ["人数", `${booking.guests}名`],
    ["予約", bookingTimingLabel(booking, today)],
  ] as const;
  return (
    <section aria-label="予約の内容">
      <ContextImage experience={experience} className="block h-28 w-full rounded-[20px]" />
      <p className="text-label mt-4 [overflow-wrap:anywhere]">{experience.title || "予約"}</p>
      <dl className="mt-2">
        {rows.map(([name, value]) => <div key={name} className="flex items-center gap-4 border-b border-line py-2.5 last:border-b-0"><dt className="text-meta flex-1 text-muted">{name}</dt><dd className="text-label tabular-nums">{value}</dd></div>)}
      </dl>
      <Link href={bookingsHref({ providerId: linkProviderId, booking: booking.id })} className={hostActionClass("outline", { extra: "mt-3 w-full" })}>予約を見る</Link>
      {experience.href ? <a href={experience.href} className={PAGE_LINK}>体験ページを見る<HostIcon name="chevronRight" className="size-4" /></a> : null}
    </section>
  );
}

/** 質問・人物あての会話は要約を持たない：何についての会話かだけを書く。 */
function ConversationContext({ thread, experience }: { thread: HostThread; experience: HostConversationExperience }) {
  if (isPersonThread(thread)) return <section>
    <h4 className="text-heading mb-2">人物ページから届いたメッセージ</h4>
    {thread.person ? <div className="flex items-center gap-3">
      <MessageAvatar person={thread.person} className="size-11 text-body" />
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <b className="text-label block">{thread.person.name}</b>
        {thread.person.href ? <a href={thread.person.href} className={PAGE_LINK}>ページを見る<HostIcon name="chevronRight" className="size-4" /></a> : null}
      </div>
    </div> : null}
  </section>;

  return <section>
    <h4 className="text-heading mb-1">予約前の質問{thread.topic ? ` · ${thread.topic}` : ""}</h4>
    {experience.title ? <p className="text-meta text-muted [overflow-wrap:anywhere]">{experience.title}</p> : null}
    {experience.href ? <a href={experience.href} className={PAGE_LINK}>体験ページを見る<HostIcon name="chevronRight" className="size-4" /></a> : null}
  </section>;
}

type ResolutionResult = { ok: true; message: string; changed: boolean } | { ok: false; message: string };

/**
 * 会話の右列の中身（`xl` 以上は常設の列、それより狭い幅は「詳細」のダイアログ）。
 * 予約の要約のほか、対応済みにする・原文で表示・NIHOに問い合わせ・終了の理由を、ここに必ず残す。旅行者のメールアドレス・電話は出さない。
 */
function ThreadDetails({ thread, experience, today, viewer, linkProviderId, showOriginal, onOriginal, onResolve, resolutionBlocked }: { thread: HostThread; experience: HostConversationExperience; today: string; viewer: HostConversationPerson | null; linkProviderId: string | null; showOriginal: boolean; onOriginal: () => void; onResolve: (lastGuestMessageId: string) => Promise<ResolutionResult>; resolutionBlocked: boolean }) {
  const resolutionStatus = useRef<HTMLParagraphElement>(null);
  const resolving = useRef(false);
  const stayButton = useRef<HTMLButtonElement>(null);
  const [confirming, setConfirming] = useState(false);
  const originalId = useId();
  const [resolution, setResolution] = useState<{ busy: boolean; message: string | null; alert: boolean }>({ busy: false, message: null, alert: false });
  const last = thread.messages.at(-1);
  const canResolve = !resolutionBlocked && Boolean(waitingSince(thread)) && last?.from === "guest";
  const resolved = isResolved(thread);
  const resolve = async () => {
    if (!canResolve || last?.from !== "guest" || resolving.current) return;
    resolving.current = true;
    setResolution({ busy: true, message: null, alert: false });
    const result = await onResolve(last.id);
    resolving.current = false;
    setResolution({ busy: false, message: result.message, alert: !result.ok || result.changed });
    requestAnimationFrame(() => resolutionStatus.current?.focus());
  };
  const booking = thread.booking;
  return (
    <div className="pb-4">
      {booking ? <BookingSummary thread={{ ...thread, booking }} experience={experience} linkProviderId={linkProviderId} today={today} /> : <ConversationContext thread={thread} experience={experience} />}
      {thread.booking?.closed ? <div className="text-body mt-4 rounded-2xl bg-sand p-4"><b className="text-label block text-ink">この会話は終了しました</b><span className="text-meta text-muted">{BOOKING_THREAD_CLOSED_TEXT}</span></div> : null}
      <div className="mt-4 border-t border-line pt-2">
        {canResolve || resolution.message || resolved ? (
          <div className="mb-1">
            {resolution.message ? (
              <p ref={resolutionStatus} role={resolution.alert ? "alert" : "status"} tabIndex={-1} className={`text-body mb-2 rounded-xl px-4 py-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-moss ${resolution.alert ? "bg-danger-pale text-danger" : "bg-sand text-ink"}`}>
                {resolution.message}
              </p>
            ) : null}
            {resolved ? <div className="text-body mb-2 rounded-2xl bg-sand p-4"><b className="text-label block text-ink">対応済み</b><span className="text-meta text-muted">{RESOLVED_EXPLANATION}</span></div> : null}
            {canResolve ? (
              <>
                <button type="button" disabled={resolution.busy} onClick={() => setConfirming(true)} className={hostActionClass("link", { extra: "disabled:cursor-wait disabled:opacity-60" })}>
                  {resolution.busy ? "対応済みにしています…" : "対応済みにする"}
                </button>
                <p className="text-meta mb-2 text-muted">返信せずに閉じます。</p>
              </>
            ) : null}
          </div>
        ) : null}
        {confirming ? (
          <HostConfirmDialog
            title="この会話を対応済みにしますか？"
            description={RESOLVE_CONFIRM_BODY}
            focusRef={stayButton}
            stayRef={stayButton}
            confirm={<button type="submit" className={consoleButtonClass("primary")}>対応済みにする</button>}
            onConfirm={() => void resolve()}
            onClose={() => setConfirming(false)}
          />
        ) : null}
        <label htmlFor={originalId} className="flex min-h-11 w-full cursor-pointer items-center gap-4"><span className="min-w-0 flex-1"><b className="text-label block">原文で表示</b><small className="text-meta text-muted">翻訳の前の文を出します</small></span><HostSwitch id={originalId} checked={showOriginal} onChange={onOriginal} /></label>
        <div><HostContactLink bookingId={thread.booking?.site ? thread.booking.id : null} /></div>
      </div>
      <h4 className="text-heading mt-6 border-t border-line pt-6">この会話の人</h4>
      <div className="mt-2 space-y-3">
        <div className="flex items-center gap-3"><MessageAvatar name={thread.guest} className="size-10 text-meta" /><span className="min-w-0 [overflow-wrap:anywhere]"><b className="text-label block">{honorificName(thread.guest)}</b><small className="text-meta text-muted">{[thread.booking ? "予約者" : isPersonThread(thread) ? "メッセージをくれた人" : "質問した人", guestLanguageLabel(thread.guestLanguage)].filter(Boolean).join(" · ")}</small></span></div>
        {thread.person ? <div className="flex items-center gap-3"><MessageAvatar person={thread.person} className="size-10 text-meta" /><span className="min-w-0 [overflow-wrap:anywhere]"><b className="text-label block">{thread.person.name}</b><small className="text-meta text-muted">宛先のホスト</small></span></div> : viewer ? <div className="flex items-center gap-3"><MessageAvatar person={viewer} className="size-10 text-meta" /><span className="min-w-0 [overflow-wrap:anywhere]"><b className="text-label block">{viewer.name}</b><small className="text-meta text-muted">あなた · ホスト</small></span></div> : null}
      </div>
    </div>
  );
}

export interface HostMessageThreadProps {
  thread: HostThread;
  experience: HostConversationExperience;
  today: string;
  headingId: string;
  backHref: string;
  onBack?: MouseEventHandler<HTMLAnchorElement>;
  linkProviderId: string | null;
  providerId: string;
  drafts: MessageDraftStore;
  viewer?: HostConversationPerson;
  mock?: boolean;
  onSend: SendReply;
  onResolve: (lastGuestMessageId: string) => Promise<ResolutionResult>;
  loading?: { failed: string | null; onRetry?: () => void } | null;
}

const WIDE_COLUMN = "(min-width: 80rem)";

export function HostMessageThread({ thread, experience, today, headingId, backHref, onBack, linkProviderId, providerId, drafts, viewer, mock = false, onSend, onResolve, loading = null }: HostMessageThreadProps) {
  const root = useRef<HTMLElement>(null);
  const feed = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const detailButton = useRef<HTMLButtonElement>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [feedScrolled, setFeedScrolled] = useState(false);
  const [showAllOriginal, setShowAllOriginal] = useState(false);
  const [originals, setOriginals] = useState<ReadonlySet<string>>(() => new Set());
  const [english, setEnglish] = useState<ReadonlySet<string>>(() => new Set());
  const self = viewer ?? null;
  const items = useMemo(() => timeline(thread.messages, self, mock), [mock, self, thread.messages]);
  useMessageViewport(root);
  useLatestMessage(feed, `${thread.id}:${thread.messages.length}`);

  // `xl` 以上は右の列が常設。それより狭い幅では「詳細」がダイアログを開く。
  const closeDetails = () => {
    if (dialog.current?.open) dialog.current.close();
    else {
      setDetailsOpen(false);
      detailButton.current?.focus();
    }
  };
  const openDetails = (event: MouseEvent<HTMLButtonElement>) => {
    detailButton.current = event.currentTarget;
    dialog.current?.showModal();
    setDetailsOpen(true);
  };
  useEffect(() => {
    const panel = dialog.current;
    if (!panel) return;
    const restore = () => { setDetailsOpen(false); detailButton.current?.focus(); };
    panel.addEventListener("close", restore);
    return () => panel.removeEventListener("close", restore);
  }, []);
  useEffect(() => {
    if (!detailsOpen) return;
    const media = window.matchMedia(WIDE_COLUMN);
    // 開いたまま列が常設になる幅へ広がったら、重ねた詳細は閉じる（同じ内容が右に出ている）。
    const widen = () => { if (media.matches) closeDetails(); };
    media.addEventListener("change", widen);
    return () => media.removeEventListener("change", widen);
  }, [detailsOpen]);

  const details = <ThreadDetails thread={thread} experience={experience} today={today} viewer={self} linkProviderId={linkProviderId} showOriginal={showAllOriginal} onOriginal={() => { setShowAllOriginal((show) => !show); setOriginals(new Set()); }} onResolve={onResolve} resolutionBlocked={loading !== null} />;
  const subtitle = isPersonThread(thread) ? (thread.person ? `${honorificName(thread.person.name)}あて` : "人物ページから") : thread.booking ? threadContext(thread) : `予約前の質問${thread.topic ? ` · ${thread.topic}` : ""}`;
  const subtitleShown = isResolved(thread) ? `対応済み · ${subtitle}` : subtitle;
  return (
    <div className="h-full min-h-0 overflow-hidden bg-canvas xl:grid xl:grid-cols-[minmax(0,1fr)_340px]">
      <section ref={root} aria-label={threadHeading(thread)} className="flex h-[var(--message-viewport-height,100dvh)] min-h-0 min-w-0 flex-col overflow-hidden bg-canvas lg:h-[calc(100dvh-var(--host-top,0px))]">
        <header data-scrolled={feedScrolled || undefined} className="relative z-10 grid shrink-0 grid-cols-[52px_minmax(0,1fr)_auto] items-center bg-canvas px-2 py-2 transition-shadow data-[scrolled]:shadow-[0_6px_12px_-8px_rgb(28_28_26/0.24)] motion-reduce:transition-none lg:min-h-20 lg:grid-cols-[minmax(0,1fr)_auto] lg:gap-3 lg:px-10 xl:grid-cols-[minmax(0,1fr)]">
          <a href={backHref} data-messages-move="" onClick={onBack} aria-label="メッセージへ戻る" className="grid size-11 place-items-center rounded-full hover:bg-sand lg:hidden"><HostIcon name="chevronLeft" className="size-[22px]" /></a>
          <div className="min-w-0 text-center lg:text-left"><h2 id={headingId} aria-label={threadHeading(thread)} tabIndex={-1} className="text-section truncate focus:outline-none max-lg:text-heading">{honorificName(thread.guest)}</h2><span className="text-meta block truncate! text-muted">{subtitleShown}</span></div>
          <button type="button" aria-haspopup="dialog" aria-expanded={detailsOpen} onClick={openDetails} className="text-action-sm min-h-11 justify-self-end rounded-full bg-sand px-4 whitespace-nowrap hover:bg-line xl:hidden">詳細</button>
        </header>
        {loading ? <div className="shrink-0 px-5 py-2 lg:px-10"><p role={loading.failed ? "alert" : "status"} className={`text-meta ${loading.failed ? "font-strong text-danger" : "text-muted"}`}>{loading.failed ?? "前のやりとりを読み込んでいます…"}</p>{loading.failed && loading.onRetry ? <HostReloadAction onReload={loading.onRetry} /> : null}</div> : null}
        <div ref={feed} onScroll={(event) => setFeedScrolled(event.currentTarget.scrollTop > 4)} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="flex min-h-full flex-col px-4 pb-4 md:px-10">
            <div className="mt-auto"><ThreadIntro thread={thread} experience={experience} today={today} /></div>
            {!thread.messages.length ? <p className="text-body self-center px-4 pt-4 pb-2 text-center text-muted">{honorificName(thread.guest)}に、はじめのひとことを送りましょう</p> : null}
            <ol role="list" aria-label="やりとり">
              {items.map((item) => {
                if (item.kind === "date") return (
                  <li key={`date-${item.date}`} className="text-meta my-4 text-center text-muted">{dateLabel(item.date, today)}</li>
                );
                const { message, groupStart, groupEnd } = item;
                if (message.from === "guest") return (
                  <GuestMessage
                    key={message.id} message={message} guest={thread.guest} groupStart={groupStart} groupEnd={groupEnd}
                    original={showAllOriginal !== originals.has(message.id)}
                    onToggle={() => setOriginals((current) => toggleId(current, message.id))}
                  />
                );
                if (message.from === "host") return (
                  <ReplyMessage
                    key={message.id} message={message} viewer={self} mock={mock} groupStart={groupStart} groupEnd={groupEnd}
                    english={english.has(message.id)}
                    onToggle={() => setEnglish((current) => toggleId(current, message.id))}
                  />
                );
                return <SupportMessage key={message.id} message={message} groupStart={groupStart} groupEnd={groupEnd} />;
              })}
            </ol>
          </div>
        </div>
        {thread.booking?.closed ? <div className="text-meta shrink-0 px-5 py-4 text-center text-muted"><p>この予約の会話は終了しました。</p><button type="button" onClick={openDetails} className={`${TEXT_BUTTON} xl:hidden`}>詳細を見る</button></div> : <HostMessageComposer thread={thread} providerId={providerId} drafts={drafts} onSend={onSend} />}
      </section>
      <aside aria-label="会話の内容" className="hidden min-h-0 overflow-y-auto overscroll-contain border-l border-line bg-canvas px-8 pt-[18px] pb-6 xl:block xl:h-[calc(100dvh-var(--host-top,0px))]">
        {details}
      </aside>
      <dialog ref={dialog} aria-label="詳細" className="fixed inset-x-0 top-auto bottom-0 m-0 max-h-[92dvh] w-full max-w-none rounded-t-[24px] bg-canvas px-5 pt-2 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-ink backdrop:bg-ink/40 lg:inset-y-0 lg:right-0 lg:left-auto lg:h-dvh lg:max-h-none lg:w-[360px] lg:rounded-none lg:shadow-[-12px_0_30px_rgb(0_0_0/0.08)] xl:hidden">
        <div className="sticky top-0 z-10 mb-3 flex items-center justify-between gap-2 bg-canvas"><h3 className="text-section">詳細</h3><button type="button" onClick={closeDetails} aria-label="詳細を閉じる" className="grid size-11 place-items-center rounded-full hover:bg-sand"><HostIcon name="close" className="size-5" /></button></div>
        {details}
      </dialog>
    </div>
  );
}
