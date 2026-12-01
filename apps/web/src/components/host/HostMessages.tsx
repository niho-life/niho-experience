"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { loadMoreGuestQuestionThreads, openGuestQuestionThread, sendGuestQuestionReply } from "@/host/actions";
import { resolveGuestQuestionThread } from "@/host/guest-question-resolution-action";
import { addReply, lastMessage, listTimeLabel, messagePreview, messagesHref, sortThreads, threadWhen, waitingSince } from "@/host/messages";
import type { HostConversationExperience, HostConversationPerson, HostThread, HostThreadMessage } from "@/host/types";
import { HostLeaveDialog, useHostLeaveGuard } from "./HostLeaveGuard";
import { HostEmptyState } from "./HostEmptyState";
import { HostSegmented } from "./HostSegmented";
import { useAnyMessageDraft, useMessageDraftStore } from "./HostMessageDrafts";
import { HostMessageRow } from "./HostMessageRow";
import { threadToOpen } from "./HostMessageRead";
import { HostMessageThread, type ReplyInput } from "./HostMessageThread";
import { honorificName } from "./HostMessageUI";
import { consoleButtonClass } from "./host-ui";
import { refreshHostBadges } from "./HostBadges";

const TWO_COLUMNS = "(min-width: 64rem)";
const THREAD_HEADING = "thread-heading";
const rowId = (id: string) => `thread-row-${id}`;
const isPersonThread = (thread: HostThread) => Boolean(thread.person) || (thread.booking === null && (thread.experienceId === "person-page" || thread.experienceId.startsWith("person-page:")));

function plainClick(event: Pick<MouseEvent, "button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">): boolean {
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
  const requested = useRef<Set<string>>(new Set());
  const focusDetail = useRef(false);
  const lastOpened = useRef<string | null>(null);
  const drafts = useMessageDraftStore();
  const anyDraft = useAnyMessageDraft(drafts);
  // 会話の移動はこの画面の中の移動で、書きかけはメモリに残る。離脱の確認は、画面を離れるときだけ出す。
  // 共有の離脱ガードは window の capture で、クエリが違う <a> をすべて止める。先に preventDefault しておくと
  // ガードは見送り、行の onClick が pushState する。ガードより先に登録するため、useHostLeaveGuard より前に置く。
  useLayoutEffect(() => {
    const insideScreen = (event: globalThis.MouseEvent) => {
      if (event.defaultPrevented || !plainClick(event)) return;
      if (event.target instanceof Element && event.target.closest("a[data-messages-move]")) event.preventDefault();
    };
    window.addEventListener("click", insideScreen, true);
    return () => window.removeEventListener("click", insideScreen, true);
  }, []);
  const leaveGuard = useHostLeaveGuard(anyDraft ? "dirty" : null);

  const threadId = searchParams.get("thread") || null;
  const bookingId = threadId ? null : searchParams.get("booking") || null;
  const opened = threadId ?? bookingId;
  const sub = opened !== null;
  const listHref = messagesHref({ providerId: linkProviderId });
  const sorted = sortThreads(threads);
  const selected = threadId ? (threads.find((thread) => thread.id === threadId) ?? null) : bookingId ? (threads.find((thread) => thread.booking?.id === bookingId) ?? (newThread?.booking?.id === bookingId ? newThread : null)) : null;
  const selectedId = selected?.id ?? null;
  // 開くと既読になるので、URL か行の選択で会話が決まるまで、どの会話も開かない（#842）。
  const shown = sub ? selected : null;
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
    const toOpen = threadToOpen({ live: live !== null, chosenId: shownId, loaded, requested: requested.current });
    if (toOpen === null) return;
    requested.current.add(toOpen);
    void openGuestQuestionThread({ providerId, threadId: toOpen }).then(
      (result) => {
        if (result.ok) {
          setThreads((current) => current.map((item) => item.id === result.thread.id ? result.thread : item));
          setLoaded((current) => new Set(current).add(result.thread.id));
        } else {
          requested.current.delete(toOpen);
          setLoadFailed((current) => ({ ...current, [toOpen]: result.message }));
        }
      },
      () => {
        requested.current.delete(toOpen);
        setLoadFailed((current) => ({ ...current, [toOpen]: "やりとりを読み込めませんでした。時間をおいて、もう一度お試しください。" }));
      },
    );
  }, [live, shownId, loaded, providerId]);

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
  const filters = [
    { key: "all", label: "すべて" },
    // 未取得のページがある間は、返信待ちの件数を出さない（全件が分からないため）。
    { key: "waiting", label: "返信待ち", ...(cursor === null && waitingCount ? { count: waitingCount } : {}) },
    { key: "closed", label: "終了" },
  ];

  return (
    <div data-host-messages-workspace className={`min-w-0 bg-canvas lg:grid lg:h-[calc(100dvh-var(--host-top,0px))] lg:grid-cols-[360px_minmax(0,1fr)] xl:grid-cols-[380px_minmax(0,1fr)] ${sub ? "h-[calc(100dvh-var(--host-top,0px))] overflow-hidden" : ""}`}>
      <div className={`min-w-0 lg:flex lg:min-h-0 lg:flex-col lg:border-r lg:border-line ${sub ? "max-lg:hidden" : ""}`}>
        <div className="shrink-0 px-6 pt-4 max-[360px]:px-4 md:pt-8 lg:px-6 lg:pt-10">
          <h1 data-host-page-title className="text-title">メッセージ</h1>
          {pageNotice ? <p role="alert" className="text-body mt-3 rounded-2xl bg-warn-pale px-4 py-3 text-warn">{pageNotice}</p> : null}
          <div className="mt-5 pb-3 lg:mt-6">
            <HostSegmented label="絞り込み" current={filter} items={filters} onSelect={(key) => setFilter(key as MessageFilter)} />
          </div>
        </div>
        <section aria-label="メッセージの一覧" className="min-h-0 px-3 pb-6 sm:px-4 lg:flex-1 lg:overflow-y-auto">
          {visible.length ? <ul className="flex flex-col gap-1">{visible.map((thread) => {
            const last = lastMessage(thread);
            const experience = experienceOf(thread.experienceId);
            const kind = isPersonThread(thread)
              ? (thread.person ? `${honorificName(thread.person.name)}あて` : "人物ページから")
              : thread.booking
                ? [experience.title, threadWhen(thread)].filter(Boolean).join(" · ")
                : ["予約前の質問", thread.topic, experience.title].filter(Boolean).join(" · ");
            return (
              <li key={thread.id}>
                <HostMessageRow
                  id={rowId(thread.id)}
                  href={messagesHref({ providerId: linkProviderId, thread: thread.id })}
                  threadId={thread.id}
                  drafts={drafts}
                  chosen={thread.id === selectedId}
                  onOpen={(event) => open(event, thread.id)}
                  guest={thread.guest}
                  time={last ? { at: last.at, label: listTimeLabel(last.at, today) } : null}
                  preview={last ? `${lastAuthor(last, viewer, !live)}${messagePreview(last)}` : "まだメッセージはありません"}
                  meta={thread.booking?.closed ? `終了 · ${kind}` : kind}
                  waiting={Boolean(waitingSince(thread))}
                />
              </li>
            );
          })}</ul> : <p className="text-body px-5 py-10 text-center text-muted">{emptyCopy}</p>}
          {live && cursor ? <div className="p-3">{more.failed ? <p role="alert" className="text-body mb-2 text-muted">{more.failed}</p> : null}<button type="button" disabled={more.busy} onClick={() => void loadMore()} className={consoleButtonClass("secondary", "sm", "min-h-11")}>{more.busy ? "読み込み中…" : "続きを見る"}</button></div> : null}
        </section>
      </div>

      <div className={`min-h-0 min-w-0 ${sub ? "" : "max-lg:hidden"}`}>
        {sub ? <h1 className="sr-only">メッセージ</h1> : null}
        {shown ? <HostMessageThread key={shown.id} thread={shown} experience={experienceOf(shown.experienceId)} today={today} headingId={THREAD_HEADING} backHref={listHref} onBack={(event) => move(event, listHref)} linkProviderId={linkProviderId} providerId={providerId} drafts={drafts} viewer={viewer} supportHref={supportHref} mock={!live} onSend={(reply) => send(shown, reply)} onResolve={(lastGuestMessageId) => resolve(shown, lastGuestMessageId)} loading={live && !loaded.has(shown.id) ? { failed: loadFailed[shown.id] ?? null } : null} />
          : sub ? <section className="m-4 rounded-2xl border border-line p-5"><a href={listHref} data-messages-move="" onClick={(event) => move(event, listHref)} className="text-body mb-3 inline-block underline lg:hidden">メッセージへ戻る</a><h2 className="text-section">このやりとりは見つかりませんでした</h2><p className="text-body mt-1 text-muted">一覧から選び直してください。</p></section>
            // 開くと既読になるので、選ぶまで右側は空。
            : <div className="flex h-full items-center justify-center">{sorted.length ? <HostEmptyState title="会話を選んでください" text="一覧から選ぶと、やりとりを表示します。" /> : <HostEmptyState title="質問や連絡が届くと、ここに並びます" />}</div>}
      </div>
      {leaveGuard.asking ? <HostLeaveDialog requestKey={leaveGuard.requestKey} onStay={leaveGuard.stay} onLeave={leaveGuard.leave} /> : null}
    </div>
  );
}
