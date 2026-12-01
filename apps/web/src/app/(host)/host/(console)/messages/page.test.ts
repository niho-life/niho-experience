import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

type Load = Mock<(...args: unknown[]) => Promise<unknown>>;

/** Experience予約の会話と質問だけを開くホストメッセージ画面。 */
const state = vi.hoisted(() => ({
  memberRole: "OWNER" as string,
  questions: { status: "closed" } as Record<string, unknown>,
  loadGuestQuestions: null as null | Load,
}));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", async (importActual) => ({
  ...(await importActual<typeof import("next/navigation")>()),
  notFound: () => { throw new Error("NOT_FOUND"); },
}));
vi.mock("@/host/actions", () => ({
  loadMoreGuestQuestionThreads: vi.fn(), openGuestQuestionThread: vi.fn(), sendGuestQuestionReply: vi.fn(), draftReplyEnglish: vi.fn(),
}));
vi.mock("@/host/data", () => ({
  hostPageContext: async () => ({
    session: { nihoUserId: "sample-niho-user" },
    providers: [],
    provider: { id: "sample-provider", displayName: "Synthetic provider", memberRole: state.memberRole },
    providerNotFound: false,
    linkProviderId: "sample-provider",
  }),
}));
vi.mock("@/host/guest-questions-server", () => ({
  GUEST_QUESTION_LOAD_FAILED_TEXT: "synthetic load failure",
  loadGuestQuestions: (...args: unknown[]) => state.loadGuestQuestions!(...args),
}));

import HostMessagesPage from "./page";
import { HostEmptyState } from "@/components/host/HostEmptyState";
import { HostMessages } from "@/components/host/HostMessages";
import { HostReloadAction } from "@/components/host/HostReload";
import { HostSubHeader } from "@/components/host/HostSubHeader";

const BOOKING = "0f8fad5b-d9cb-469f-a165-708677289501";
const NEW_THREAD = { id: `new-booking-${BOOKING}`, experienceId: "walk", guest: "Sample Booker", topic: null, booking: { id: BOOKING, date: "2026-11-14", start: "10:00", guests: 3, site: true }, messages: [] };
const LIVE = { status: "live", threads: [], loaded: [NEW_THREAD.id], requestedMissing: false, newThread: NEW_THREAD, experiences: [{ id: "walk", title: "Synthetic walk" }], nextCursor: null, today: "2026-10-31", now: "2026-10-31T10:00" };

beforeEach(() => {
  state.memberRole = "OWNER";
  state.questions = { status: "closed" };
  state.loadGuestQuestions = vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => state.questions);
});

async function page(query: Record<string, string> = {}): Promise<ReactElement<Record<string, unknown>>> {
  let element: unknown = await HostMessagesPage({ searchParams: Promise.resolve(query) });
  while (isValidElement(element) && typeof element.type === "function" && element.type.name === "SiteThreads") {
    element = (element.type as (props: unknown) => unknown)(element.props);
  }
  expect(isValidElement(element)).toBe(true);
  return element as ReactElement<Record<string, unknown>>;
}

function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children as ReactNode)];
}

describe("Experience messages", () => {
  it("opens an Experience booking's empty thread from its booking ID", async () => {
    state.questions = LIVE;
    const view = await page({ booking: BOOKING });
    expect(view.type).toBe(HostMessages);
    expect(view.props).toMatchObject({ newThread: NEW_THREAD, providerId: "sample-provider", linkProviderId: "sample-provider", live: { loaded: [NEW_THREAD.id], nextCursor: null } });
    expect(state.loadGuestQuestions).toHaveBeenCalledWith(expect.objectContaining({ id: "sample-provider" }), null, BOOKING, { nihoUserId: "sample-niho-user" });
  });

  it("opens a thread directly without legacy source selection", async () => {
    state.questions = { ...LIVE, newThread: null, loaded: [] };
    const view = await page({ thread: "th-3012" });
    expect(view.type).toBe(HostMessages);
    expect(state.loadGuestQuestions).toHaveBeenCalledWith(expect.objectContaining({ id: "sample-provider" }), "th-3012", null, { nihoUserId: "sample-niho-user" });
  });

  it("reports missing, unavailable and closed Experience threads without an old-system fallback", async () => {
    state.questions = { ...LIVE, requestedMissing: true };
    await expect(page({ booking: BOOKING })).rejects.toThrow("NOT_FOUND");
    state.questions = { status: "error" };
    const listError = await page();
    expect(listError.props).toMatchObject({ isThread: false, messagesHref: "/host/messages?providerId=sample-provider", title: "メッセージを読み込めませんでした" });
    const renderUnavailable = (element: ReactElement<Record<string, unknown>>) => (element.type as (props: Record<string, unknown>) => ReactNode)(element.props);
    expect(elements(renderUnavailable(listError)).some((element) => element.type === HostSubHeader)).toBe(false);
    const threadError = await page({ thread: "th-3012" });
    expect(threadError.props).toMatchObject({ isThread: true, messagesHref: "/host/messages?providerId=sample-provider" });
    expect(elements(renderUnavailable(threadError)).find((element) => element.type === HostSubHeader)?.props).toMatchObject({ backLabel: "メッセージ", backHref: "/host/messages?providerId=sample-provider" });
    state.questions = { status: "closed" };
    expect((await page()).props).toMatchObject({ isThread: false, messagesHref: "/host/messages?providerId=sample-provider" });
  });

  it("読み込めなかったときは「読み直す」を出し、開いていた会話のまま開き直す。準備中は内部の言葉で説明しない（#869）", async () => {
    const renderUnavailable = (element: ReactElement<Record<string, unknown>>) => (element.type as (props: Record<string, unknown>) => ReactNode)(element.props);
    const retryLink = (element: ReactElement<Record<string, unknown>>) => {
      const action = elements(renderUnavailable(element)).find((node) => node.type === HostEmptyState)?.props.action;
      return isValidElement<Record<string, unknown>>(action) && action.type === HostReloadAction ? action : undefined;
    };
    state.questions = { status: "error" };
    expect(retryLink(await page())?.props.href).toBe("/host/messages?providerId=sample-provider");
    expect(retryLink(await page({ thread: "th-3012" }))?.props.href).toBe("/host/messages?providerId=sample-provider&thread=th-3012");
    expect(retryLink(await page({ booking: BOOKING }))?.props.href).toBe(`/host/messages?providerId=sample-provider&booking=${BOOKING}`);
    state.questions = { status: "closed" };
    const closed = await page();
    expect(retryLink(closed)).toBeUndefined();
    const texts = JSON.stringify(elements(renderUnavailable(closed)).filter((node) => node.type === HostEmptyState).map((node) => ({ title: node.props.title, text: node.props.text })));
    expect(texts).toContain("準備ができしだい");
    expect(texts).not.toMatch(/Experience|接続|有効/);
  });

  it("keeps the message page OWNER-only", async () => {
    state.memberRole = "EDITOR";
    await expect(page()).rejects.toThrow("NOT_FOUND");
    expect(state.loadGuestQuestions).not.toHaveBeenCalled();
  });
});
