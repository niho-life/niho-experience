"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { loadMoreGuestQuestionThreads, openGuestQuestionThread, sendGuestQuestionReply } from "@/host/actions";
import { resolveGuestQuestionThread } from "@/host/guest-question-resolution-action";
import { addReply, lastMessage, listTimeLabel, messagePreview, messagesHref, sortThreads, threadWhen, waitingSince } from "@/host/messages";
import type { HostConversationExperience, HostConversationPerson, HostThread, HostThreadMessage } from "@/host/types";
import { HostMessageThread, type ReplyInput } from "./HostMessageThread";
import { honorificName, MessageAvatar } from "./HostMessageUI";
import { consoleButtonClass } from "./host-ui";
import { refreshHostBadges } from "./HostBadges";

const TWO_COLUMNS = "(min-width: 64rem)";
const THREAD_HEADING = "thread-heading";
const rowId = (id: string) => `thread-row-${id}`;
const isPersonThread = (thread: HostThread) => Boolean(thread.person) || (thread.booking === null && (thread.experienceId === "person-page" || thread.experienceId.startsWith("person-page:")));

function plainClick(event: MouseEvent): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

function lastAuthor(message: HostThreadMessage | null, viewer: HostConversationPerson | undefined, mock: boolean): string {
  if (!message) return "";
  if (message.from === "support") return "NIHOサポート：";
  if (message.from !== "host") return "";
  const author = message.author ?? (mock ? viewer : undefined);
  const isSelf = message.author?.isSelf ?? (mock && viewer !== undefined);
  return isSelf ? "あなた：" : author ? `${author.name}：` : "ホスト：";
}

function RowArtwork({ thread, experience }: { thread: HostThread; experience: HostConversationExperience }) {
  const small = thread.person?.photoUrl || experience.coverUrl;
  return (
    <span aria-hidden="true" className="relative size-12 shrink-0 sm:size-14">
      <MessageAvatar name={thread.guest} className="size-12 text-lg sm:size-14 sm:text-[1.25rem]" />
      {small ? (
        // Public covers/profile photos are selected by the host response and may use more than one origin.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={small} alt="" referrerPolicy="no-referrer" className="absolute right-[-2px] bottom-[-2px] size-[25px] rounded-full object-cover ring-[2.5px] ring-canvas group-hover:ring-sand lg:group-data-[selected]:ring-sand" />
      ) : thread.person ? <MessageAvatar person={thread.person} className="absolute right-[-2px] bottom-[-2px] size-[25px] text-[0.6875rem] ring-[2.5px] ring-canvas group-hover:ring-sand lg:group-data-[selected]:ring-sand" /> : <span className="absolute right-[-2px] bottom-[-2px] size-[25px] rounded-full bg-sand ring-[2.5px] ring-canvas group-hover:ring-sand lg:group-data-[selected]:ring-sand" />}
    </span>
  );
}

type MessageFilter = "all" | "waiting" | "closed";

export interface HostMessagesProps {
  threads: readonly HostThread[];
  newThread: HostThread | null;
  experiences: readonly HostConversationExperience[];
  today: string;
  now: string;
  linkProviderId: string | null;
  providerId: string;
  viewer?: HostConversationPerson;
  supportHref?: string;
  pageNotice?: string;
  live?: { loaded: readonly string[]; nextCursor: string | null } | null;
}

export function HostMessages(props: HostMessagesProps) {
  const { threads: initialThreads, newThread, experiences: initialExperiences, today, now, linkProviderId, providerId, viewer, supportHref, pageNotice, live = null } = props;
  const searchParams = useSearchParams();
  const [threads, setThreads] = useState<readonly HostThread[]>(initialThreads);
  const [loaded, setLoaded] = useState<ReadonlySet<string>>(() => new Set(live?.loaded ?? []));
  const [loadFailed, setLoadFailed] = useState<Readonly<Record<string, string>>>({});
  const [cursor, setCursor] = useState<string | null>(live?.nextCursor ?? null);
  const [more, setMore] = useState<{ busy: boolean; failed: string | null }>({ busy: false, failed: null });
  const [experiences, setExperiences] = useState<readonly HostConversationExperience[]>(initialExperiences);
  const [filter, setFilter] = useState<MessageFilter>("all");
  const [defaultThreadId] = useState<string | null>(() => sortThreads(initialThreads)[0]?.id ?? null);
  const requested = useRef<Set<string>>(new Set());
  const focusDetail = useRef(false);
  const lastOpened = useRef<string | null>(null);

  const threadId = searchParams.get("thread") || null;
  const bookingId = threadId ? null : searchParams.get("booking") || null;
  const opened = threadId ?? bookingId;
  const sub = opened !== null;
  const listHref = messagesHref({ providerId: linkProviderId });
  const sorted = sortThreads(threads);
  const selected = threadId ? (threads.find((thread) => thread.id === threadId) ?? null) : bookingId ? (threads.find((thread) => thread.booking?.id === bookingId) ?? (newThread?.booking?.id === bookingId ? newThread : null)) : null;
  const selectedId = selected?.id ?? null;
  const shown = sub ? selected : (threads.find((thread) => thread.id === defaultThreadId) ?? sorted[0] ?? null);
  const experienceOf = (id: string): HostConversationExperience => experiences.find((experience) => experience.id === id) ?? { id, title: "" };

  useEffect(() => {
    if (opened) {
      lastOpened.current = selectedId;
      if (focusDetail.current) document.getElementById(THREAD_HEADING)?.focus();
      focusDetail.current = false;
      return;
    }
    const back = lastOpened.current;
    lastOpened.current = null;
    if (back && !window.matchMedia(TWO_COLUMNS).matches) document.getElementById(rowId(back))?.focus();
  }, [opened, selectedId]);

  const shownId = shown?.id ?? null;
  useEffect(() => {
    if (!live || !shownId || loaded.has(shownId) || requested.current.has(shownId)) return;
    if (!sub && !window.matchMedia(TWO_COLUMNS).matches) return;
    requested.current.add(shownId);
    void openGuestQuestionThread({ providerId, threadId: shownId }).then(
      (result) => {
        if (result.ok) {
          setThreads((current) => current.map((item) => item.id === result.thread.id ? result.thread : item));
          setLoaded((current) => new Set(current).add(result.thread.id));
        } else {
          requested.current.delete(shownId);
          setLoadFailed((current) => ({ ...current, [shownId]: result.message }));
        }
      },
      () => {
        requested.current.delete(shownId);
        setLoadFailed((current) => ({ ...current, [shownId]: "やりとりを読み込めませんでした。時間をおいて、もう一度お試しください。" }));
      },
    );
  }, [live, shownId, loaded, sub, providerId]);

  const loadMore = async () => {
    if (!cursor || more.busy) return;
    setMore({ busy: true, failed: null });
    try {
      const result = await loadMoreGuestQuestionThreads({ providerId, cursor });
      if (!result.ok) return setMore({ busy: false, failed: result.message });
      setThreads((current) => [...current, ...result.threads.filter((thread) => !current.some((item) => item.id === thread.id))]);
      setExperiences((current) => [...current, ...result.experiences.filter((experience) => !current.some((item) => item.id === experience.id))]);
      setCursor(result.nextCursor);
      setMore({ busy: false, failed: null });
    } catch {
      setMore({ busy: false, failed: "続きを読み込めませんでした。時間をおいて、もう一度お試しください。" });
    }
  };

  const move = (event: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (!plainClick(event)) return;
    event.preventDefault();
    window.history.pushState(null, "", href);
  };
  const open = (event: MouseEvent<HTMLAnchorElement>, id: string) => {
    if (!plainClick(event)) return;
    event.preventDefault();
    window.history.pushState(null, "", messagesHref({ providerId: linkProviderId, thread: id }));
    if (!window.matchMedia(TWO_COLUMNS).matches) {
      window.scrollTo(0, 0);
      focusDetail.current = true;
    }
  };

  const send = async (thread: HostThread, reply: ReplyInput): Promise<string | null> => {
    let updated: HostThread;
    if (live) {
      try {
        const result = await sendGuestQuestionReply({ providerId, threadId: thread.id, japanese: reply.japanese, english: reply.english, commandId: reply.commandId });
        if (!result.ok) return result.message;
        updated = result.thread;
        setLoaded((current) => new Set(current).add(updated.id));
      } catch {
        return "返信を送れませんでした。時間をおいて、もう一度お試しください。";
      }
    } else updated = addReply(thread, reply, now);
    setThreads((current) => current.some((item) => item.id === thread.id) ? current.map((item) => item.id === thread.id ? updated : item) : [...current, updated]);
    refreshHostBadges();
    if (!sub) window.history.replaceState(null, "", messagesHref({ providerId: linkProviderId, thread: updated.id }));
    return null;
  };

  const resolve = async (thread: HostThread, lastGuestMessageId: string) => {
    if (!live) {
      const updated = { ...thread, needsReply: false, resolvedGuestMessageId: lastGuestMessageId };
      setThreads((current) => current.map((item) => item.id === thread.id ? updated : item));
      refreshHostBadges();
      return { ok: true as const, message: "対応済みにしました", changed: false };
    }
    try {
      const result = await resolveGuestQuestionThread({ providerId, threadId: thread.id, lastGuestMessageId });
      if (!result.ok) return result;
      setThreads((current) => current.map((item) => {
        if (item.id !== thread.id) return item;
        const currentLast = lastMessage(item)?.id;
        // A reply sent while this request was pending may already be on the screen.
        return currentLast === lastGuestMessageId || currentLast === lastMessage(result.thread)?.id ? result.thread : item;
      }));
      setLoaded((current) => new Set(current).add(result.thread.id));
      refreshHostBadges();
      return result;
    } catch {
      return { ok: false as const, message: "対応済みにできませんでした。時間をおいて、もう一度お試しください。" };
    }
  };

  const waitingCount = sorted.filter((thread) => waitingSince(thread)).length;
  const visible = sorted.filter((thread) => filter === "all" || (filter === "waiting" ? Boolean(waitingSince(thread)) : Boolean(thread.booking?.closed)));
  const emptyCopy = filter === "waiting" ? "返信を待っている人はいません" : filter === "closed" ? "終了した会話はありません" : "質問や連絡はまだありません";

  return (
    <div data-host-messages-workspace className={`min-w-0 bg-canvas lg:grid lg:h-dvh lg:grid-cols-[320px_minmax(0,1fr)] ${sub ? "h-dvh overflow-hidden" : ""}`}>
      <div className={`min-w-0 lg:flex lg:min-h-0 lg:flex-col lg:border-r lg:border-line ${sub ? "max-lg:hidden" : ""}`}>
        <div className="shrink-0 px-6 pt-3.5 max-[360px]:px-4 md:pt-5 lg:px-5 lg:pt-6">
          <h1 data-host-page-title className="text-[2rem] leading-[1.2] font-bold tracking-[-0.02em] md:font-display md:text-[1.625rem] md:font-medium lg:text-[1.4375rem]">メッセージ</h1>
          {pageNotice ? <p role="alert" className="mt-3 rounded-2xl bg-warn-pale px-4 py-3 text-warn">{pageNotice}</p> : null}
          <div className="flex gap-2 overflow-x-auto py-3 lg:gap-1.5 lg:py-2.5">
            {([['all', 'すべて'], ['waiting', '返信待ち'], ['closed', '終了']] as const).map(([key, label]) => <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)} className="h-[38px] shrink-0 rounded-full bg-sand px-3.5 text-[0.8125rem] font-bold text-ink-soft aria-pressed:bg-ink aria-pressed:text-white lg:h-[34px]">{label}{key === "waiting" && cursor === null && waitingCount ? <span className="ml-1 opacity-80">{waitingCount}</span> : null}</button>)}
          </div>
        </div>
        <section aria-label="メッセージの一覧" className="min-h-0 px-3 pb-3 sm:px-4 lg:flex-1 lg:overflow-y-auto">
          {visible.length ? <ul>{visible.map((thread) => {
            const last = lastMessage(thread);
            const waiting = Boolean(waitingSince(thread));
            const chosen = thread.id === selectedId;
            const active = chosen || (!sub && thread.id === shown?.id);
            const stateLabel = waiting ? "返信待ち" : thread.booking?.closed ? "終了" : thread.booking ? "予約あり" : isPersonThread(thread) ? "メッセージ" : "予約前の質問";
            const experience = experienceOf(thread.experienceId);
            const context = isPersonThread(thread)
              ? (thread.person ? `${honorificName(thread.person.name)}あて` : "人物ページから")
              : experience.title;
            return (
              <li key={thread.id}>
                <a
                  id={rowId(thread.id)}
                  href={messagesHref({ providerId: linkProviderId, thread: thread.id })}
                  aria-current={chosen ? "page" : undefined}
                  data-selected={active ? "" : undefined}
                  onClick={(event) => open(event, thread.id)}
                  className="group my-1 flex min-w-0 items-center gap-3 rounded-2xl px-3 py-3 text-left hover:bg-sand focus-visible:outline-offset-[-3px] lg:data-[selected]:bg-sand"
                >
                  <RowArtwork thread={thread} experience={experience} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2 text-xs leading-[1.4] text-muted">
                      <span className={`inline-flex min-w-0 items-center gap-1.5 font-bold ${waiting ? "text-moss" : ""}`}>
                        {waiting ? <span aria-hidden="true" className="size-[7px] shrink-0 rounded-full bg-moss" /> : null}
                        {stateLabel}
                      </span>
                      {last ? <time dateTime={`${last.at}+09:00`} className="shrink-0 tabular-nums">{listTimeLabel(last.at, today)}</time> : null}
                    </span>
                    <b className={`mt-0.5 block truncate text-[0.9375rem] leading-[1.35] ${waiting ? "font-black" : "font-bold"}`}>{thread.guest}</b>
                    <span className={`block truncate text-[0.875rem] leading-[1.5] ${waiting ? "font-semibold text-ink" : "text-muted"}`}>
                      {last ? `${lastAuthor(last, viewer, !live)}${messagePreview(last)}` : "まだメッセージはありません"}
                    </span>
                    <span className="block truncate text-xs leading-[1.45] text-muted">{[context, thread.booking ? threadWhen(thread) : ""].filter(Boolean).join(" · ")}</span>
                  </span>
                </a>
              </li>
            );
          })}</ul> : <p className="px-5 py-10 text-center text-muted">{emptyCopy}</p>}
          {live && cursor ? <div className="p-3">{more.failed ? <p role="alert" className="mb-2 text-[0.8125rem] text-ink-soft">{more.failed}</p> : null}<button type="button" disabled={more.busy} onClick={() => void loadMore()} className={consoleButtonClass("secondary", "sm")}>{more.busy ? "読み込み中…" : "続きを見る"}</button></div> : null}
        </section>
      </div>

      <div className={`min-w-0 min-h-0 ${sub ? "" : "max-lg:hidden"}`}>
        {sub ? <h1 className="sr-only">メッセージ</h1> : null}
        {shown ? <HostMessageThread key={shown.id} thread={shown} experience={experienceOf(shown.experienceId)} today={today} headingId={THREAD_HEADING} backHref={listHref} onBack={(event) => move(event, listHref)} linkProviderId={linkProviderId} providerId={providerId} viewer={viewer} supportHref={supportHref} mock={!live} onSend={(reply) => send(shown, reply)} onResolve={(lastGuestMessageId) => resolve(shown, lastGuestMessageId)} loading={live && !loaded.has(shown.id) ? { failed: loadFailed[shown.id] ?? null } : null} /> : sub ? <section className="m-4 rounded-2xl border border-line p-5"><a href={listHref} onClick={(event) => move(event, listHref)} className="mb-3 inline-block underline lg:hidden">メッセージへ戻る</a><h2 className="font-bold">このやりとりは見つかりませんでした</h2><p className="mt-1 text-ink-soft">一覧から選び直してください。</p></section> : null}
      </div>
    </div>
  );
}
