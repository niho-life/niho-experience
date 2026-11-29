import "server-only";
import {
  BookingMessagesClosedError,
  PERSON_THREAD_LABEL,
  StoreAccessDeniedError,
  StoreNotFoundError,
  StoreValidationError,
  type GuestBookingThreadStart,
  type GuestQuestionMessage,
  type GuestQuestionRepository,
  type GuestQuestionThread,
  type GuestQuestionThreadBooking,
  type GuestQuestionThreadPage,
  type GuestQuestionThreadSummary,
  type GuestQuestionTopic,
  type GuestThreadKind,
  type HostActor,
} from "@niho-experience/experience-store";
import { config } from "@/lib/config";
import { hostApiPath } from "@/lib/host/api-path";
import { memberProfileRepository, siteThreadRepository } from "@/lib/experience/store-server";
import { logExperienceReadFailure } from "@/lib/experience/store-error-logging";
import type { HostProvider } from "@/lib/host/providers";
import { isHostMock, loadHostProviders, readHostSession } from "@/lib/host/server";
import { accessTokenUsable, type HostSession } from "@/lib/host/session";
import { anthropicTranslator, type Translator } from "@/lib/translation/anthropic";
import { hostReplyToEnglish } from "@/lib/translation/prompts";
import { actionTime } from "./bookings";
import { HOST_INVALID_INPUT_TEXT, HOST_SESSION_ENDED_TEXT } from "./errors";
import { todayInJapan } from "./format";
import { BOOKING_THREAD_CLOSED_TEXT, bookingOfNewThread, emptyThreadFor, newBookingThreadId, personExperienceId, REPLY_DRAFT_FAILED_TEXT, REPLY_DRAFT_UNAVAILABLE_TEXT } from "./messages";
import { mockExperienceBookings, mockExperienceThreads } from "./mock/experience-reservations";
import { MOCK_NOW, MOCK_TODAY } from "./mock/bookings";
import { MOCK_KITCHEN_EXPERIENCES } from "./mock/experiences";
import { siteBooking, siteBookingExperiences } from "./site-bookings";
import type { HostActionResult } from "./payout";
import type { HostConversationExperience, HostConversationPerson, HostThread, HostThreadBooking, HostThreadMessage } from "./types";

/*
 * メッセージ's 予約前の質問 (#106) kept in the experience DB (migration 0022, docs/guest-questions.md).
 * NIHO proves the account and that it is the provider's OWNER; the experience store checks its own
 * OWNER membership as well (ADR 0002). The guest's address never reaches the console. Anyone else,
 * or a deployment without EXPERIENCE_GUEST_QUESTIONS_ENABLED and the DB, keeps today's screen.
 *
 * A booking made on this site has its own thread in the same tables (#285 slice 6b, docs/guest-booking.md): the guest
 * writes on their booking page, the host reads and answers here. They are open with the guest's booking page
 * (siteThreadRepository): with only one of the two open, the screen shows that kind only. A booking without a thread
 * yet opens as an empty one (`?booking=`), which the host's first message starts.
 */

export const GUEST_QUESTION_OWNER_ONLY_TEXT = "予約前の質問は、オーナーとスタッフ（担当：すべての体験）が読み書きできます";
export const GUEST_QUESTION_MISSING_TEXT = "このやりとりは見つかりませんでした。一覧から選び直してください。";
export const GUEST_QUESTION_LOAD_FAILED_TEXT = "やりとりを読み込めませんでした。時間をおいて、もう一度お試しください。";
export const GUEST_QUESTION_REPLY_FAILED_TEXT = "返信を送れませんでした。時間をおいて、もう一度お試しください。";

/** The list reads this many threads, the latest first. */
const LIST_LIMIT = 50;
/** 英語にする waits this long for the Claude API; after that the host writes the English. */
export const REPLY_DRAFT_TIMEOUT_MS = 15_000;

/**
 * The experience (id and title) a stored thread is filed under. A message from a person's page has none of its own: it is
 * filed as "◯◯さんあて" (the person it was addressed to, #589), so a provider with several people sees whose it is.
 */
function experienceOf(thread: { productId: string | null; productTitle: string | null; personName?: string | null }): { id: string; title: string } {
  if (thread.productId !== null && thread.productTitle !== null) return { id: thread.productId, title: thread.productTitle };
  return { id: personExperienceId(thread.personName), title: thread.personName ? `${thread.personName}さんあて` : PERSON_THREAD_LABEL };
}

/** What a question is about, as the host reads it; "Other" names nothing. */
const TOPIC_JA: Record<GuestQuestionTopic, string | null> = { CHILDREN: "子ども", FOOD: "食べもの", ACCESS: "アクセス", LANGUAGE: "言葉", OTHER: null };

/** YYYY-MM-DDTHH:MM in Japan, as the console dates messages. */
export function japanMinute(utc: string): string {
  const at = Date.parse(utc);
  return actionTime(todayInJapan(at), at);
}

function ownerActor(provider: Pick<HostProvider, "id" | "actorId" | "memberRole">): HostActor {
  if (provider.memberRole !== "OWNER" && provider.memberRole !== "COHOST") throw new Error("A current provider responder is required.");
  return { providerId: provider.id, actorId: provider.actorId, calendarRoleCeiling: provider.memberRole === "OWNER" ? "OWNER" : "EDITOR" };
}

/** One stored message as メッセージ shows it: the guest's words (translation still null) or the host's reply and its email. */
export function hostThreadMessage(message: GuestQuestionMessage, language: GuestQuestionThreadSummary["language"]): HostThreadMessage {
  const at = japanMinute(message.createdAtUtc);
  if (message.author === "GUEST") {
    return { id: message.id, from: "guest", at, original: message.body, language: language === "JA" ? "ja" : "en", translation: message.bodyJa, viaEmail: message.source === "REPLY_PAGE" };
  }
  const status = message.deliveryStatus === "SENT" ? "sent" : message.deliveryStatus === "FAILED" ? "failed" : "pending";
  if (message.author === "SUPPORT") return { id: message.id, from: "support", at, english: message.body, status };
  return { id: message.id, from: "host", at, japanese: message.bodyJa ?? "", english: message.body, status };
}

type StoredThread = Omit<GuestQuestionThreadSummary, "lastMessage" | "waiting">;

/** This site's booking as a thread shows it: its date, start and party, and whether it still takes messages. */
export function hostThreadBooking(booking: GuestQuestionThreadBooking): HostThreadBooking {
  return {
    id: booking.publicBookingId,
    date: booking.localDate,
    start: booking.localStartTime,
    guests: booking.adultCount + booking.childCount,
    site: true,
    ...(booking.open ? {} : { closed: true as const }),
  };
}

export function hostThread(thread: ConversationSource, messages: readonly GuestQuestionMessage[], presentation?: Presentation): HostThread {
  const profile = thread.personMemberId ? presentation?.members.get(thread.personMemberId) : undefined;
  const person = thread.personName ? {
    name: thread.personName,
    photoUrl: profile?.photoUrl ?? null,
    href: profile && thread.personSlug && config.peoplePagesEnabled ? `/ja/people/${encodeURIComponent(thread.personSlug)}` : null,
  } : null;
  return {
    id: thread.id,
    ...(thread.needsReply === undefined ? {} : { needsReply: thread.needsReply }),
    ...(thread.resolvedGuestMessageId ? { resolvedGuestMessageId: thread.resolvedGuestMessageId } : {}),
    ...(thread.waitingSince === undefined ? {} : { waitingSince: thread.waitingSince }),
    experienceId: thread.productId ?? personExperienceId(thread.personName),
    ...(person ? { person } : {}),
    guest: thread.guestName,
    topic: thread.topic ? (TOPIC_JA[thread.topic] ?? null) : null,
    booking: thread.booking ? hostThreadBooking(thread.booking) : null,
    ...(thread.language === "JA" ? { guestLanguage: "ja" as const } : {}),
    messages: messages.map((message, index) => {
      const view = hostThreadMessage(message, thread.language);
      if (view.from !== "host" || !presentation) return view;
      const isSelf = message.authorActorId === presentation.actorId;
      const member = message.authorActorId ? presentation.members.get(message.authorActorId) : undefined;
      const previous = messages[index - 1];
      return {
        ...view,
        author: { ...(isSelf ? presentation.viewer : member ?? { name: "ホスト" }), isSelf },
        sameSenderAsPrevious: Boolean(previous?.author === "HOST" && message.authorActorId && previous.authorActorId === message.authorActorId),
      };
    }),
  };
}

/** A booking made on this site before anyone wrote: its empty thread, which the host's first message starts. */
export function emptyBookingThread(start: GuestBookingThreadStart): HostThread {
  return hostThread({ id: newBookingThreadId(start.booking.publicBookingId), productId: start.productId, guestName: start.guestName, topic: null, language: start.language, booking: start.booking }, []);
}

/** One page of the list as メッセージ shows it: each thread holds its last message only. */
export interface HostGuestQuestionPage {
  threads: HostThread[];
  experiences: HostConversationExperience[];
  nextCursor: string | null;
}

type ConversationSource = Pick<StoredThread, "id" | "productId" | "guestName" | "topic" | "language" | "booking">
  & Partial<Pick<StoredThread, "personName" | "personMemberId" | "personSlug" | "needsReply" | "resolvedGuestMessageId">>
  & Pick<HostThread, "waitingSince">;
type Conversation = { thread: StoredThread & Pick<HostThread, "waitingSince">; messages: readonly GuestQuestionMessage[] };
type ViewerSession = Pick<HostSession, "displayName" | "iconUrl">;
type Presentation = {
  actorId: string;
  viewer: HostConversationPerson;
  members: ReadonlyMap<string, HostConversationPerson>;
};

function asConversation(stored: GuestQuestionThread): Conversation {
  return { thread: stored, messages: stored.messages };
}

function summaries(page: GuestQuestionThreadPage): Conversation[] {
  return page.threads.map((thread) => ({
    thread: { ...thread, waitingSince: thread.waiting ? japanMinute(thread.waiting.sinceUtc) : null },
    messages: thread.waiting && thread.waiting.latestGuest.id !== thread.lastMessage.id
      ? [thread.waiting.latestGuest, thread.lastMessage]
      : [thread.lastMessage],
  }));
}

async function conversationPresentation(
  actor: HostActor,
  sources: readonly Conversation[],
  session?: ViewerSession | null,
): Promise<Presentation> {
  const profiles = memberProfileRepository();
  const memberIds = new Set<string>();
  for (const { thread, messages } of sources) {
    if (thread.personMemberId) memberIds.add(thread.personMemberId);
    for (const message of messages) {
      if (message.author === "HOST" && message.authorActorId && message.authorActorId !== actor.actorId) memberIds.add(message.authorActorId);
    }
  }
  const [published, own] = await Promise.all([
    memberIds.size ? profiles?.listConversationMembers(actor, [...memberIds]) : undefined,
    config.experienceHostPublicationApiEnabled
      ? profiles?.get({ providerId: actor.providerId, memberId: actor.actorId }).catch((error: unknown) => {
        if (error instanceof StoreAccessDeniedError || error instanceof StoreNotFoundError) return null;
        throw error;
      }) : undefined,
  ]);
  const api = `/host/api/member-profiles/${encodeURIComponent(actor.providerId)}`;
  const viewer = {
    // Some account sessions use the sign-in email as their display string.
    name: own?.draft?.name || (session?.displayName && !session.displayName.includes("@") ? session.displayName : "あなた"),
    photoUrl: own?.draft?.photoReady && own.draft.photo
      ? `${api}/photo?assetId=${encodeURIComponent(own.draft.photo.assetId)}`
      : session?.iconUrl ?? null,
  };
  const members = new Map([...(published ?? [])].map(([id, profile]) => [id, {
    name: profile.name,
    photoUrl: config.experienceHostPublicationApiEnabled
      ? `${api}/conversation-photo?assetId=${encodeURIComponent(profile.photoAssetId)}` : null,
  }]));
  return { actorId: actor.actorId, viewer, members };
}

async function experiencePreviews(
  questions: GuestQuestionRepository,
  actor: HostActor,
  sources: readonly Conversation[],
  extra: readonly HostConversationExperience[] = [],
): Promise<HostConversationExperience[]> {
  const experiences = new Map(sources.map(({ thread }) => experienceOf(thread)).map((experience) => [experience.id, experience]));
  extra.forEach((experience) => experiences.set(experience.id, experience));
  const ids = [...new Set([
    ...sources.flatMap(({ thread }) => thread.productId === null ? [] : [thread.productId]),
    ...extra.map((experience) => experience.id),
  ])];
  const previews = ids.length ? await questions.listExperiencePreviews(actor, ids) : new Map();
  return [...experiences.values()].map((experience) => {
    const media = previews.get(experience.id);
    if (!media) return experience;
    const { slug, publicCoverId, draftCoverId } = media;
    return {
      ...experience,
      href: slug ? `/ja/experiences/${encodeURIComponent(slug)}` : null,
      coverUrl: draftCoverId && config.experienceHostPublicationApiEnabled
        ? hostApiPath(`/host/api/products/${encodeURIComponent(experience.id)}/media/${encodeURIComponent(draftCoverId)}`, actor.providerId)
        : publicCoverId ? `/api/public/experience-media/${encodeURIComponent(publicCoverId)}` : null,
    };
  });
}

/** Whether a stored thread is of the kind open here (null: both). */
function ofKind(thread: { booking: unknown }, kind: GuestThreadKind | null): boolean {
  return kind === null || (kind === "BOOKING") === (thread.booking !== null);
}

/** Opening a thread: every message, then it counts as read. A thread of a kind closed here is not found. */
async function openThread(questions: GuestQuestionRepository, actor: HostActor, threadId: string, kind: GuestThreadKind | null): Promise<Conversation> {
  const stored = await questions.getThread(actor, threadId);
  if (!ofKind(stored, kind)) throw new StoreNotFoundError("guest question");
  await questions.markThreadRead(actor, threadId);
  return asConversation(stored);
}

export type HostGuestQuestionsLoad =
  | {
      status: "live";
      /** The latest first. A thread not opened yet holds its last message only (`loaded` lists the whole ones). */
      threads: HostThread[];
      loaded: string[];
      /** `?thread=` (or `?booking=`) names none of the provider's threads or bookings made on this site. */
      requestedMissing: boolean;
      /** `?booking=` names this site's booking nobody wrote in yet: its empty thread, which the first reply starts. */
      newThread: HostThread | null;
      experiences: HostConversationExperience[];
      viewer?: HostConversationPerson;
      /** さらに表示 reads the older threads from here; null when every thread is on the list. */
      nextCursor: string | null;
      today: string;
      now: string;
      preview?: true;
    }
  /** Not kept here for them: the flag is off, no DB, not the OWNER (NIHO or the experience DB). Today's screen. */
  | { status: "closed" }
  | { status: "error" };

/**
 * メッセージ for an OWNER (NIHO's role): the provider's questions and this site's bookings' threads, and the one
 * `?thread=` names, opened; or this site's booking `?booking=` names (#285 slice 6b), its thread opened or, before
 * anyone wrote, its empty one.
 */
export async function loadGuestQuestions(provider: HostProvider, requestedThread: string | null, requestedBooking: string | null = null, session?: ViewerSession): Promise<HostGuestQuestionsLoad> {
  if (isHostMock()) {
    if (provider.memberRole !== "OWNER" && provider.memberRole !== "COHOST") return { status: "closed" };
    const stored = mockExperienceBookings(provider.id);
    const viewer = { name: "サンプルのホスト", photoUrl: "/sample/photos/host-takuya.jpg" };
    const threads = mockExperienceThreads(provider.id).map((thread): HostThread => ({
      ...thread,
      messages: thread.messages.map((message) => message.from !== "host" ? message : {
        ...message,
        author: message.id === "th-3007-2"
          ? { name: "サンプルのスタッフ", photoUrl: "/sample/photos/host-yukino.jpg", isSelf: false }
          : { ...viewer, isSelf: true },
      }),
    }));
    const booking = stored.find((row) => row.publicBookingId === requestedBooking);
    const bookedThread = threads.find((row) => row.booking?.id === requestedBooking);
    const newThread = !requestedThread && booking && !bookedThread ? emptyThreadFor(siteBooking(booking)) : null;
    if (newThread?.booking && booking) {
      newThread.booking.site = true;
      if (booking.status === "CANCELLED") newThread.booking.closed = true;
      if (booking.language === "JA") newThread.guestLanguage = "ja";
    }
    return {
      status: "live", threads, newThread, loaded: threads.map((thread) => thread.id),
      requestedMissing: requestedThread ? !threads.some((thread) => thread.id === requestedThread) : requestedBooking !== null && !booking,
      viewer,
      experiences: siteBookingExperiences(stored).map((item) => {
        const experience = MOCK_KITCHEN_EXPERIENCES.find(({ id }) => id === item.id);
        return { ...item, coverUrl: experience?.cover ?? null, href: experience?.status === "live" ? `/ja/experiences/${experience.slug}` : null };
      }),
      nextCursor: null, today: MOCK_TODAY, now: MOCK_NOW, preview: true,
    };
  }
  const site = siteThreadRepository();
  if (!site || (provider.memberRole !== "OWNER" && provider.memberRole !== "COHOST")) return { status: "closed" };
  const { repository: questions, kind } = site;
  const actor = ownerActor(provider);
  try {
    const page = await questions.listThreads(actor, { limit: LIST_LIMIT, kind });
    const sources = summaries(page);
    const extra: HostConversationExperience[] = [];
    const loaded: string[] = [];
    let requestedMissing = false;
    let newThread: HostThread | null = null;
    const show = (opened: Conversation) => {
      const index = sources.findIndex(({ thread }) => thread.id === opened.thread.id);
      if (index >= 0) sources[index] = opened;
      else sources.push(opened);
      loaded.push(opened.thread.id);
    };
    try {
      if (requestedThread) {
        show(await openThread(questions, actor, requestedThread, kind));
      } else if (requestedBooking && kind !== "QUESTION") {
        const start = await questions.findBookingThread(actor, requestedBooking);
        if (start.threadId) {
          show(await openThread(questions, actor, start.threadId, kind));
        } else {
          newThread = emptyBookingThread(start);
          extra.push({ id: start.productId, title: start.productTitle });
          loaded.push(newThread.id);
        }
      }
    } catch (error) {
      if (!(error instanceof StoreNotFoundError || error instanceof StoreValidationError)) throw error;
      requestedMissing = true;
    }
    const now = Date.now();
    const today = todayInJapan(now);
    const [presentation, experiences] = await Promise.all([
      conversationPresentation(actor, sources, session),
      experiencePreviews(questions, actor, sources, extra),
    ]);
    return {
      status: "live", threads: sources.map(({ thread, messages }) => hostThread(thread, messages, presentation)),
      loaded, requestedMissing, newThread, viewer: presentation.viewer, experiences, nextCursor: page.nextCursor, today, now: actionTime(today, now),
    };
  } catch (error) {
    if (error instanceof StoreAccessDeniedError) return { status: "closed" };
    logExperienceReadFailure("guest_questions_load", error);
    return { status: "error" };
  }
}

type OwnerCheck = { ok: true; questions: GuestQuestionRepository; kind: GuestThreadKind | null; actor: HostActor; session: ViewerSession } | { ok: false; message: string };

/** A usable session, the store, and NIHO saying this account owns the provider. */
async function asOwner(providerId: string, failed: string): Promise<OwnerCheck> {
  const session = await readHostSession();
  if (!session || !accessTokenUsable(session, Date.now())) return { ok: false, message: HOST_SESSION_ENDED_TEXT };
  const site = siteThreadRepository();
  if (!site) return { ok: false, message: failed };
  const providers = await loadHostProviders();
  if (providers.status !== "ok") return { ok: false, message: providers.status === "error" ? failed : HOST_SESSION_ENDED_TEXT };
  const provider = providers.providers.find((entry) => entry.id === providerId);
  if (!provider || (provider.memberRole !== "OWNER" && provider.memberRole !== "COHOST")) return { ok: false, message: GUEST_QUESTION_OWNER_ONLY_TEXT };
  return { ok: true, questions: site.repository, kind: site.kind, actor: ownerActor(provider), session };
}

function failure(error: unknown, failed: string): { ok: false; message: string } {
  if (error instanceof StoreAccessDeniedError) return { ok: false, message: GUEST_QUESTION_OWNER_ONLY_TEXT };
  if (error instanceof StoreNotFoundError) return { ok: false, message: GUEST_QUESTION_MISSING_TEXT };
  if (error instanceof StoreValidationError) return { ok: false, message: HOST_INVALID_INPUT_TEXT };
  if (error instanceof BookingMessagesClosedError) return { ok: false, message: BOOKING_THREAD_CLOSED_TEXT };
  return { ok: false, message: failed };
}

/** A thread opened on the screen (the list holds its last message only): every message, and it counts as read. */
export async function openGuestQuestion(providerId: string, threadId: string): Promise<HostActionResult<{ thread: HostThread }>> {
  const owner = await asOwner(providerId, GUEST_QUESTION_LOAD_FAILED_TEXT);
  if (!owner.ok) return owner;
  try {
    const { thread, messages } = await openThread(owner.questions, owner.actor, threadId, owner.kind);
    const presentation = await conversationPresentation(owner.actor, [{ thread, messages }], owner.session);
    return { ok: true, message: "", thread: hostThread(thread, messages, presentation) };
  } catch (error) {
    return failure(error, GUEST_QUESTION_LOAD_FAILED_TEXT);
  }
}

/** Acknowledge the latest guest message without sending a reply. */
export async function resolveGuestQuestion(providerId: string, threadId: string, lastGuestMessageId: string): Promise<HostActionResult<{ thread: HostThread; changed: boolean }>> {
  const failed = "対応済みにできませんでした。時間をおいて、もう一度お試しください。";
  const owner = await asOwner(providerId, failed);
  if (!owner.ok) return owner;
  try {
    const outcome = await owner.questions.resolveThread(owner.actor, threadId, lastGuestMessageId, owner.kind);
    const stored = await owner.questions.getThread(owner.actor, threadId);
    const presentation = await conversationPresentation(owner.actor, [asConversation(stored)], owner.session);
    const changed = outcome === "changed" || stored.messages.at(-1)?.id !== lastGuestMessageId.toLowerCase();
    const message = changed ? "会話に新しいメッセージがあります。内容を確認してください。" : "対応済みにしました";
    return { ok: true, message, changed, thread: hostThread(stored, stored.messages, presentation) };
  } catch (error) {
    return failure(error, failed);
  }
}

/** さらに表示: the threads older than the list's last one, from the cursor the previous page gave. */
export async function loadMoreGuestQuestions(providerId: string, cursor: string): Promise<HostActionResult<HostGuestQuestionPage>> {
  const owner = await asOwner(providerId, GUEST_QUESTION_LOAD_FAILED_TEXT);
  if (!owner.ok) return owner;
  try {
    const page = await owner.questions.listThreads(owner.actor, { limit: LIST_LIMIT, cursor, kind: owner.kind });
    const sources = summaries(page);
    const [presentation, experiences] = await Promise.all([
      conversationPresentation(owner.actor, sources, owner.session),
      experiencePreviews(owner.questions, owner.actor, sources),
    ]);
    return { ok: true, message: "", threads: sources.map(({ thread, messages }) => hostThread(thread, messages, presentation)), experiences, nextCursor: page.nextCursor };
  } catch (error) {
    return failure(error, GUEST_QUESTION_LOAD_FAILED_TEXT);
  }
}

/**
 * この英語で送る: the English the guest gets by email, with the Japanese the host wrote (none when they
 * wrote the English directly). `commandId` comes from the browser, so a retry is the same reply.
 * Answers the thread as it is now, the reply waiting for the email (送信待ち). The empty thread of this site's
 * booking (#285 slice 6b) is started by it, and answered with its stored id.
 */
export async function replyToGuestQuestion(providerId: string, threadId: string, reply: { japanese: string; english: string; commandId: string }): Promise<HostActionResult<{ thread: HostThread }>> {
  const owner = await asOwner(providerId, GUEST_QUESTION_REPLY_FAILED_TEXT);
  if (!owner.ok) return owner;
  // An empty English is allowed only for a guest who writes Japanese (#608): the store refuses it otherwise.
  const input = { english: reply.english.trim() === "" ? null : reply.english, japanese: reply.japanese.trim() || null, commandId: reply.commandId };
  const bookingId = bookingOfNewThread(threadId);
  try {
    let storedId = threadId;
    if (bookingId) {
      if (owner.kind === "QUESTION") throw new StoreNotFoundError("guest booking");
      storedId = (await owner.questions.replyToBooking(owner.actor, bookingId, input)).threadId;
    } else {
      if (owner.kind !== null && !ofKind(await owner.questions.getThread(owner.actor, threadId), owner.kind)) throw new StoreNotFoundError("guest question");
      await owner.questions.reply(owner.actor, threadId, input);
    }
    const stored = await owner.questions.getThread(owner.actor, storedId);
    const presentation = await conversationPresentation(owner.actor, [asConversation(stored)], owner.session);
    return { ok: true, message: "送りました", thread: hostThread(stored, stored.messages, presentation) };
  } catch (error) {
    return failure(error, GUEST_QUESTION_REPLY_FAILED_TEXT);
  }
}

/**
 * 英語にする for a question kept here (#285 slice 5, owner decision 2026-10-31): the Claude API's English of
 * the host's Japanese, with the guest's last message for context, for the host to check and correct before
 * sending; nothing is sent or saved here. Translation off: the host writes the English, as before
 * (REPLY_DRAFT_UNAVAILABLE_TEXT). On, but the API unreachable, slow (15 s), declining or answering nothing
 * usable: the host may try again or write the English (REPLY_DRAFT_FAILED_TEXT).
 */
export async function draftGuestQuestionEnglish(
  providerId: string,
  threadId: string,
  japanese: string,
  translator: () => Translator | null = () => anthropicTranslator({ timeoutMs: REPLY_DRAFT_TIMEOUT_MS }),
): Promise<HostActionResult<{ english: string }>> {
  const session = await readHostSession();
  if (!session || !accessTokenUsable(session, Date.now())) return { ok: false, message: HOST_SESSION_ENDED_TEXT };
  const translate = translator();
  if (!translate) return { ok: false, message: REPLY_DRAFT_UNAVAILABLE_TEXT };
  const owner = await asOwner(providerId, REPLY_DRAFT_UNAVAILABLE_TEXT);
  if (!owner.ok) return owner;
  let guestMessage: string | null = null;
  try {
    // The OWNER's thread only; its last guest message is the context. This site's booking nobody wrote in yet has none.
    const bookingId = bookingOfNewThread(threadId);
    const storedId = bookingId ? (await owner.questions.findBookingThread(owner.actor, bookingId)).threadId : threadId;
    if (storedId) {
      const thread = await owner.questions.getThread(owner.actor, storedId);
      guestMessage = thread.messages.findLast((message) => message.author === "GUEST")?.body ?? null;
    }
  } catch (error) {
    return failure(error, REPLY_DRAFT_FAILED_TEXT);
  }
  const result = await translate(hostReplyToEnglish({ japanese, guestMessage }));
  return result.ok ? { ok: true, message: "英語にしました", english: result.text } : { ok: false, message: REPLY_DRAFT_FAILED_TEXT };
}
