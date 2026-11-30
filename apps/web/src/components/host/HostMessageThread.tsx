"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type MouseEvent, type MouseEventHandler } from "react";
import { bookingsHref } from "@/host/bookings";
import { BOOKING_THREAD_CLOSED_TEXT, guestMessageView, languageNameJa, REPLY_STATUS, threadContext, threadHeading, waitingSince } from "@/host/messages";
import type { HostConversationExperience, HostConversationPerson, HostGuestMessage, HostReplyMessage, HostSupportMessage, HostThread, HostThreadMessage } from "@/host/types";
import { HostIcon } from "./HostIcon";
import { HostMessageComposer, type SendReply } from "./HostMessageComposer";
import { ConversationFaces, honorificName, MessageAvatar, useLatestMessage, useMessageViewport } from "./HostMessageUI";

export type { ReplyInput } from "./HostMessageComposer";

const BUBBLE = "max-w-full rounded-[20px] px-[15px] py-2.5 text-[0.9375rem] leading-[1.62] whitespace-pre-wrap [overflow-wrap:anywhere]";
const TEXT_BUTTON = "inline-flex min-h-7 items-center text-xs font-extrabold text-ink-soft underline decoration-line-strong underline-offset-[3px] hover:decoration-current";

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

function latestHost(thread: HostThread, viewer: HostConversationPerson | null, mock: boolean): HostConversationPerson | null {
  const reply = thread.messages.findLast((message): message is HostReplyMessage => message.from === "host");
  return reply ? hostPerson(reply, viewer, mock) : viewer;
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
  const canToggle = view.original !== null;
  return (
    <li data-message className={`flex items-end gap-2 ${groupStart ? "mt-3" : "mt-1"}`}>
      <span className="grid w-7 shrink-0 place-items-center">{groupEnd ? <MessageAvatar name={guest} className="size-7 text-xs" /> : null}</span>
      <div className="min-w-0 max-w-[min(76%,540px)]">
        {groupStart ? <p className="px-1 pb-1 text-xs leading-[1.4] text-muted">{firstName(guest)} · <time dateTime={`${message.at}+09:00`}>{messageTime(message.at)}</time>{message.viaEmail ? <span> · メールで返信</span> : null}</p> : message.viaEmail ? <p className="px-1 pb-1 text-xs leading-[1.4] text-muted"><time dateTime={`${message.at}+09:00`}>{messageTime(message.at)}</time> · メールで返信</p> : null}
        <p lang={original && view.original ? message.language : view.lang} className={`${BUBBLE} bg-sand`}>{original && view.original ? view.original : view.text}</p>
        {canToggle || view.untranslated ? (
          <p className="flex min-h-7 flex-wrap items-center gap-x-2 px-1 text-xs leading-normal text-muted">
            {canToggle ? <><span>{original ? "原文" : view.note}</span><button type="button" onClick={onToggle} className={TEXT_BUTTON}>{original ? "訳を見る" : "原文を見る"}</button></> : null}
            {view.untranslated ? <span className="font-extrabold text-warn">翻訳できませんでした</span> : null}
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
    <li data-message className={`flex flex-row-reverse items-end gap-2 ${groupStart ? "mt-3" : "mt-1"}`}>
      <span className="grid w-7 shrink-0 place-items-center">{groupEnd ? <MessageAvatar person={author} name={name} className="size-7 text-xs" /> : null}</span>
      <div className="min-w-0 max-w-[min(76%,540px)] text-right">
        {groupStart ? <p className="px-1 pb-1 text-xs leading-[1.4] text-muted">{isSelf ? "あなた" : name} · <time dateTime={`${message.at}+09:00`}>{messageTime(message.at)}</time></p> : null}
        <p lang={english || !message.japanese ? "en" : "ja"} className={`${BUBBLE} text-left ${isSelf ? "bg-ink text-white" : "bg-sand text-ink"}`}>{english ? message.english : message.japanese || message.english}</p>
        {(message.japanese && message.english) || showStatus ? (
          <p className="flex min-h-7 flex-wrap items-center justify-end gap-x-2 px-1 text-xs leading-normal text-muted">
            {message.japanese && message.english ? <button type="button" onClick={onToggle} className={TEXT_BUTTON}>{english ? "日本語を見る" : "送った英語を見る"}</button> : null}
            {showStatus ? <span className={message.status === "failed" ? "font-extrabold text-danger" : ""}>{message.status === "sent" ? "✓ メールで送信済み" : REPLY_STATUS[message.status]}</span> : null}
          </p>
        ) : null}
      </div>
    </li>
  );
}

function SupportMessage({ message, groupStart, groupEnd }: { message: HostSupportMessage; groupStart: boolean; groupEnd: boolean }) {
  const showStatus = message.status !== "sent" || groupEnd;
  return (
    <li data-message className={`flex flex-row-reverse items-end gap-2 ${groupStart ? "mt-3" : "mt-1"}`}>
      <span className="grid w-7 shrink-0 place-items-center">{groupEnd ? <MessageAvatar name="NIHOサポート" className="size-7 !bg-info-pale text-xs !text-info" /> : null}</span>
      <div className="min-w-0 max-w-[min(76%,540px)] text-right">
        {groupStart ? <p className="px-1 pb-1 text-xs leading-[1.4] text-muted">NIHOサポート · <time dateTime={`${message.at}+09:00`}>{messageTime(message.at)}</time></p> : null}
        <p lang="en" className={`${BUBBLE} bg-sand text-left text-ink`}>{message.english}</p>
        {showStatus ? <p className={`min-h-7 px-1 text-xs leading-7 ${message.status === "failed" ? "font-extrabold text-danger" : "text-muted"}`}>{REPLY_STATUS[message.status]}</p> : null}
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
  if (isPersonThread(thread)) return <div className="flex flex-col items-center px-3 pt-6 pb-1 text-center text-[0.8125rem] leading-[1.5] text-muted"><span className={thread.person ? "mt-2" : ""}>{thread.person ? `${honorificName(thread.person.name)}のページから届きました` : "人物ページから届きました"}</span></div>;
  return <div className="flex flex-col items-center px-3 pt-6 pb-1 text-center text-[0.8125rem] leading-[1.5] text-muted"><ContextImage experience={experience} /><b className="mt-2 block text-[0.875rem] font-bold text-ink">{experience.title}</b><span>{thread.booking ? bookingDistance(thread.booking.date, today) : "についての質問です"}</span></div>;
}

function ConversationContext({ thread, experience, linkProviderId }: { thread: HostThread; experience: HostConversationExperience; linkProviderId: string | null }) {
  const pageLink = "mt-2 inline-flex items-center gap-1 text-sm font-bold underline underline-offset-4";
  if (thread.booking) return <div>
    <Link href={bookingsHref({ providerId: linkProviderId, booking: thread.booking.id })} aria-label="予約を見る" className="block overflow-hidden rounded-[20px] bg-canvas shadow-card hover:bg-sand">
      <ContextImage experience={experience} className="block h-32 w-full" />
      <span className="block p-4">
        <b className="block text-base leading-snug [overflow-wrap:anywhere]">{experience.title || "予約"}</b>
        <span className="block text-sm text-muted">{threadContext(thread)}</span>
        <span className={pageLink}>予約を見る<HostIcon name="chevronRight" className="size-4" /></span>
      </span>
    </Link>
    {experience.href ? <a href={experience.href} className={pageLink}>体験ページを見る<HostIcon name="chevronRight" className="size-4" /></a> : null}
  </div>;

  if (isPersonThread(thread)) return <section>
    <h4 className="mb-2 text-base font-bold">人物ページから届いたメッセージ</h4>
    {thread.person ? <div className="flex items-center gap-3">
      <MessageAvatar person={thread.person} className="size-11 text-base" />
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <b className="block">{thread.person.name}</b>
        {thread.person.href ? <a href={thread.person.href} className={pageLink}>ページを見る<HostIcon name="chevronRight" className="size-4" /></a> : null}
      </div>
    </div> : null}
  </section>;

  return <section>
    <h4 className="mb-1 text-base font-bold">予約前の質問{thread.topic ? ` · ${thread.topic}` : ""}</h4>
    {experience.title ? <p className="text-sm text-muted [overflow-wrap:anywhere]">{experience.title}</p> : null}
    {experience.href ? <a href={experience.href} className={pageLink}>体験ページを見る<HostIcon name="chevronRight" className="size-4" /></a> : null}
  </section>;
}

type ResolutionResult = { ok: true; message: string; changed: boolean } | { ok: false; message: string };

function ThreadDetails({ thread, experience, viewer, supportHref, linkProviderId, showOriginal, onOriginal, onResolve, resolutionBlocked }: { thread: HostThread; experience: HostConversationExperience; viewer: HostConversationPerson | null; supportHref?: string; linkProviderId: string | null; showOriginal: boolean; onOriginal: () => void; onResolve: (lastGuestMessageId: string) => Promise<ResolutionResult>; resolutionBlocked: boolean }) {
  const resolutionStatus = useRef<HTMLParagraphElement>(null);
  const resolving = useRef(false);
  const [resolution, setResolution] = useState<{ busy: boolean; message: string | null; alert: boolean }>({ busy: false, message: null, alert: false });
  const last = thread.messages.at(-1);
  const canResolve = !resolutionBlocked && Boolean(waitingSince(thread)) && last?.from === "guest";
  const resolve = async () => {
    if (!canResolve || last?.from !== "guest" || resolving.current) return;
    resolving.current = true;
    setResolution({ busy: true, message: null, alert: false });
    const result = await onResolve(last.id);
    resolving.current = false;
    setResolution({ busy: false, message: result.message, alert: !result.ok || result.changed });
    requestAnimationFrame(() => resolutionStatus.current?.focus());
  };
  return (
    <div className="pb-4">
      <ConversationContext thread={thread} experience={experience} linkProviderId={linkProviderId} />
      <h4 className="mt-7 text-base font-bold">この会話の人</h4>
      <div className="mt-2 space-y-2">
        <div className="flex items-center gap-3"><MessageAvatar name={thread.guest} className="size-10 text-sm" /><span className="min-w-0 [overflow-wrap:anywhere]"><b className="block">{honorificName(thread.guest)}</b><small className="text-muted">{thread.booking ? "予約者" : isPersonThread(thread) ? "メッセージをくれた人" : "質問した人"} · {languageNameJa(thread.guestLanguage ?? "en")}</small></span></div>
        {thread.person ? <div className="flex items-center gap-3"><MessageAvatar person={thread.person} className="size-10 text-sm" /><span className="min-w-0 [overflow-wrap:anywhere]"><b className="block">{thread.person.name}</b><small className="text-muted">宛先のホスト</small></span></div> : viewer ? <div className="flex items-center gap-3"><MessageAvatar person={viewer} className="size-10 text-sm" /><span className="min-w-0 [overflow-wrap:anywhere]"><b className="block">{viewer.name}</b><small className="text-muted">あなた · ホスト</small></span></div> : null}
      </div>
      <h4 className="mt-7 text-base font-bold">表示</h4>
      <button type="button" role="switch" aria-checked={showOriginal} onClick={onOriginal} aria-label="もとの言語で表示" className="flex min-h-[52px] w-full items-center gap-3 text-left"><span className="min-w-0 flex-1"><b className="block">もとの言語で表示</b><small className="text-muted">翻訳の前の文を出します</small></span><span aria-hidden="true" className={`w-11 rounded-full p-[3px] transition-colors motion-reduce:transition-none ${showOriginal ? "bg-ink" : "bg-line-strong"}`}><span className={`block size-5 rounded-full bg-white transition-transform motion-reduce:transition-none ${showOriginal ? "translate-x-[18px]" : ""}`} /></span></button>
      {canResolve || resolution.message ? (
        <div className="mt-4">
          {resolution.message ? (
            <p ref={resolutionStatus} role={resolution.alert ? "alert" : "status"} tabIndex={-1} className={`mb-2 rounded-xl px-3 py-2 text-[0.8125rem] leading-normal font-extrabold focus:outline-none focus-visible:ring-2 focus-visible:ring-moss ${resolution.alert ? "bg-danger-pale text-danger" : "bg-sand text-ink"}`}>
              {resolution.message}
            </p>
          ) : null}
          {canResolve ? (
            <button type="button" disabled={resolution.busy} onClick={() => void resolve()} className="inline-flex min-h-11 items-center rounded-full border border-line-strong px-4 text-[0.8125rem] font-extrabold hover:bg-sand disabled:cursor-wait disabled:opacity-60">
              {resolution.busy ? "対応済みにしています…" : "対応済みにする"}
            </button>
          ) : null}
        </div>
      ) : null}
      {thread.booking?.closed ? <div className="mt-5 rounded-xl bg-sand p-3 text-[0.8125rem] leading-normal"><b className="block text-ink">この会話は終了しました</b><span className="text-muted">{BOOKING_THREAD_CLOSED_TEXT}</span></div> : null}
      {supportHref ? <a href={supportHref} className="mt-5 inline-flex min-h-10 items-center gap-1 font-extrabold text-ink-soft underline decoration-line-strong underline-offset-4">NIHO に問い合わせ<HostIcon name="external" className="size-4" /></a> : null}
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
  viewer?: HostConversationPerson;
  supportHref?: string;
  mock?: boolean;
  onSend: SendReply;
  onResolve: (lastGuestMessageId: string) => Promise<ResolutionResult>;
  loading?: { failed: string | null } | null;
}

export function HostMessageThread({ thread, experience, today, headingId, backHref, onBack, linkProviderId, providerId, viewer, supportHref, mock = false, onSend, onResolve, loading = null }: HostMessageThreadProps) {
  const root = useRef<HTMLElement>(null);
  const feed = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const detailButton = useRef<HTMLButtonElement>(null);
  const closePanelButton = useRef<HTMLButtonElement>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [feedScrolled, setFeedScrolled] = useState(false);
  const [showAllOriginal, setShowAllOriginal] = useState(false);
  const [originals, setOriginals] = useState<ReadonlySet<string>>(() => new Set());
  const [english, setEnglish] = useState<ReadonlySet<string>>(() => new Set());
  const self = viewer ?? null;
  const guest = useMemo<HostConversationPerson>(() => ({ name: thread.guest }), [thread.guest]);
  const headerHost = isPersonThread(thread) ? (thread.person ?? latestHost(thread, self, mock)) : latestHost(thread, self, mock);
  const items = useMemo(() => timeline(thread.messages, self, mock), [mock, self, thread.messages]);
  useMessageViewport(root);
  useLatestMessage(feed, `${thread.id}:${thread.messages.length}`);

  const closeDetails = () => {
    if (dialog.current?.open) dialog.current.close();
    else {
      setDetailsOpen(false);
      detailButton.current?.focus();
    }
  };
  const toggleDetails = (event: MouseEvent<HTMLButtonElement>) => {
    detailButton.current = event.currentTarget;
    if (detailsOpen) return closeDetails();
    if (window.matchMedia("(min-width: 80rem)").matches) setDetailsOpen(true);
    else {
      dialog.current?.showModal();
      setDetailsOpen(true);
    }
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
    const media = window.matchMedia("(min-width: 80rem)");
    if (media.matches) closePanelButton.current?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && media.matches) {
        event.preventDefault();
        setDetailsOpen(false);
        detailButton.current?.focus();
      }
    };
    const resize = () => {
      if (dialog.current?.open) dialog.current.close();
      else { setDetailsOpen(false); detailButton.current?.focus(); }
    };
    window.addEventListener("keydown", escape);
    media.addEventListener("change", resize);
    return () => {
      window.removeEventListener("keydown", escape);
      media.removeEventListener("change", resize);
    };
  }, [detailsOpen]);

  const details = <ThreadDetails thread={thread} experience={experience} viewer={self} supportHref={supportHref} linkProviderId={linkProviderId} showOriginal={showAllOriginal} onOriginal={() => { setShowAllOriginal((show) => !show); setOriginals(new Set()); }} onResolve={onResolve} resolutionBlocked={loading !== null} />;
  return (
    <div className={`h-full min-h-0 overflow-hidden bg-canvas xl:grid ${detailsOpen ? "xl:grid-cols-[minmax(0,1fr)_316px]" : "xl:grid-cols-1"}`}>
      <section ref={root} aria-label={threadHeading(thread)} className="flex h-[var(--message-viewport-height,100dvh)] min-h-0 flex-col overflow-hidden bg-canvas lg:h-dvh">
        <header data-scrolled={feedScrolled || undefined} className="relative z-10 grid shrink-0 grid-cols-[52px_minmax(0,1fr)_64px] items-start bg-canvas px-2 pt-1.5 pb-2.5 transition-shadow motion-reduce:transition-none data-[scrolled]:shadow-[0_6px_12px_-8px_rgb(28_28_26/0.24)] lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center lg:gap-3 lg:px-7 lg:py-4">
          <a href={backHref} onClick={onBack} aria-label="メッセージへ戻る" className="grid size-11 place-items-center rounded-full hover:bg-sand lg:hidden"><HostIcon name="chevronLeft" className="size-[22px]" /></a>
          <div className="flex min-w-0 flex-col items-center text-center lg:flex-row lg:gap-3.5 lg:text-left"><ConversationFaces guest={guest} host={headerHost} /><span className="mt-1.5 block min-w-0 max-w-full lg:mt-0"><h2 id={headingId} aria-label={threadHeading(thread)} tabIndex={-1} className="truncate text-[0.9375rem] leading-[1.35] font-extrabold focus:outline-none lg:text-lg">{honorificName(thread.guest)}</h2><span className="block truncate text-[0.78125rem] leading-[1.4] text-muted">{isPersonThread(thread) ? (thread.person ? `${honorificName(thread.person.name)}あて` : "人物ページから") : thread.booking ? threadContext(thread) : `予約前の質問${thread.topic ? ` · ${thread.topic}` : ""}`}</span></span></div>
          <button type="button" aria-expanded={detailsOpen} onClick={toggleDetails} className="mt-1 min-h-11 justify-self-end rounded-full bg-sand px-3.5 text-[0.8125rem] font-extrabold whitespace-nowrap hover:bg-line aria-expanded:bg-ink aria-expanded:text-white lg:mt-0">詳細</button>
        </header>
        {loading ? <p role={loading.failed ? "alert" : "status"} className={`shrink-0 px-5 py-2 text-[0.8125rem] ${loading.failed ? "font-extrabold text-danger" : "text-muted"}`}>{loading.failed ?? "前のやりとりを読み込んでいます…"}</p> : null}
        <div ref={feed} onScroll={(event) => setFeedScrolled(event.currentTarget.scrollTop > 4)} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="flex min-h-full flex-col px-3.5 pb-3 md:px-7">
            <div className="mt-auto"><ThreadIntro thread={thread} experience={experience} today={today} /></div>
            {!thread.messages.length ? <p className="self-center px-4 pt-4 pb-2 text-center text-[0.875rem] text-muted">{honorificName(thread.guest)}に、はじめのひとことを送りましょう</p> : null}
            <ol role="list" aria-label="やりとり">
              {items.map((item) => {
                if (item.kind === "date") return (
                  <li key={`date-${item.date}`} className="my-3 text-center text-xs font-bold text-muted">{dateLabel(item.date, today)}</li>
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
        {thread.booking?.closed ? <div className="shrink-0 px-5 py-4 text-center text-[0.8125rem] text-muted"><p>この予約の会話は終了しました。</p><button type="button" onClick={toggleDetails} className={TEXT_BUTTON}>詳細を見る</button></div> : <HostMessageComposer thread={thread} providerId={providerId} onSend={onSend} />}
      </section>
      {detailsOpen ? <aside aria-label="詳細" className="hidden min-h-0 overflow-y-auto bg-canvas px-5 py-4 xl:block">
        <div className="mb-3 flex items-center justify-between gap-2"><h3 className="text-xl font-extrabold">詳細</h3><button ref={closePanelButton} type="button" onClick={closeDetails} aria-label="詳細を閉じる" className="grid size-11 place-items-center rounded-full hover:bg-sand"><HostIcon name="close" className="size-5" /></button></div>
        {details}
      </aside> : null}
      <dialog ref={dialog} aria-label="詳細" className="fixed inset-x-0 top-auto bottom-0 m-0 max-h-[92dvh] w-full max-w-none rounded-t-[24px] bg-canvas px-5 pt-2 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-ink backdrop:bg-ink/40 lg:inset-y-0 lg:right-0 lg:left-auto lg:h-dvh lg:max-h-none lg:w-[320px] lg:rounded-none lg:shadow-[-12px_0_30px_rgb(0_0_0/0.08)] xl:hidden">
        <div className="sticky top-0 z-10 mb-3 flex items-center justify-between gap-2 bg-canvas"><h3 className="text-xl font-extrabold">詳細</h3><button type="button" onClick={closeDetails} aria-label="詳細を閉じる" className="grid size-11 place-items-center rounded-full hover:bg-sand"><HostIcon name="close" className="size-5" /></button></div>
        {details}
      </dialog>
    </div>
  );
}
