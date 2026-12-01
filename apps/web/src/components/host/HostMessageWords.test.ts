import { describe, expect, it } from "vitest";
import type { HostThread, HostThreadMessage } from "@/host/types";
import { bookingTimingLabel, emptyListCopy, guestLanguageLabel, isResolved, matchesFilter, moreListCopy, RESOLVE_CONFIRM_BODY, RESOLVED_EXPLANATION } from "./HostMessageWords";

const guestMessage = (id: string, at = "2026-12-01T09:00"): HostThreadMessage => ({ id, from: "guest", at, original: "Hello", language: "en", translation: "こんにちは", viaEmail: false });
const hostMessage = (id: string, at = "2026-12-01T10:00"): HostThreadMessage => ({ id, from: "host", at, japanese: "はい", english: "Yes", status: "sent" });
const thread = (patch: Partial<HostThread>): HostThread => ({ id: "t", experienceId: "e", guest: "Emma", topic: null, booking: null, messages: [guestMessage("m1")], ...patch });

describe("対応済み（返信せずに閉じた会話）", () => {
  it("最新が旅行者で、もう返信を求めていない会話だけが対応済み", () => {
    expect(isResolved(thread({ needsReply: false }))).toBe(true);
    expect(isResolved(thread({ needsReply: true }))).toBe(false);
    expect(isResolved(thread({}))).toBe(false);
  });

  it("ホストが返信した会話は対応済みではない（返信で閉じたものと、返信せず閉じたものを分ける）", () => {
    expect(isResolved(thread({ needsReply: false, messages: [guestMessage("m1"), hostMessage("m2")] }))).toBe(false);
  });

  it("新しい旅行者のメッセージが届くと、サーバーが needsReply を戻すので対応済みでなくなり、返信待ちに戻る", () => {
    const resolved = thread({ needsReply: false, resolvedGuestMessageId: "m1" });
    expect(matchesFilter(resolved, "resolved")).toBe(true);
    expect(matchesFilter(resolved, "waiting")).toBe(false);
    const again = { ...resolved, needsReply: true, messages: [...resolved.messages, guestMessage("m2", "2026-12-02T09:00")] };
    expect(matchesFilter(again, "resolved")).toBe(false);
    expect(matchesFilter(again, "waiting")).toBe(true);
  });
});

describe("絞り込み", () => {
  const closed = thread({ booking: { id: "b", date: "2026-11-01", start: "10:00", guests: 2, closed: true } });
  it("終了は予約が終わった会話、対応済みとは別のもの", () => {
    expect(matchesFilter(closed, "closed")).toBe(true);
    expect(matchesFilter(closed, "resolved")).toBe(false);
    expect(matchesFilter(thread({ needsReply: false }), "closed")).toBe(false);
  });
  it("すべては何も落とさない", () => {
    expect(matchesFilter(closed, "all")).toBe(true);
  });
});

describe("該当が無いときの文", () => {
  it("続きが無ければ言い切り、続きがあれば「ここまでの会話には」と範囲を言う", () => {
    expect(emptyListCopy("waiting", false)).toBe("返信を待っている人はいません");
    expect(emptyListCopy("waiting", true)).toBe("ここまでの会話には、返信待ちの会話はありません");
    expect(emptyListCopy("resolved", false)).toBe("対応済みの会話はありません");
    expect(emptyListCopy("resolved", true)).toBe("ここまでの会話には、対応済みの会話はありません");
    expect(emptyListCopy("closed", true)).toBe("ここまでの会話には、終了した会話はありません");
    expect(emptyListCopy("all", true)).toBe("質問や連絡はまだありません");
  });
  it("続きがあるときに「いません」と言い切らない", () => {
    for (const filter of ["waiting", "resolved", "closed"] as const) expect(emptyListCopy(filter, true)).toMatch(/^ここまでの会話には/);
  });
  it("絞り込んだ一覧の下で、読み込んだ分だけを表示していると言う（すべてでは言わない）", () => {
    expect(moreListCopy("all")).toBeNull();
    expect(moreListCopy("waiting")).toContain("読み込んだ会話の中だけ");
  });
});

describe("言葉の決まり", () => {
  it("対応済みは、戻り方（新しいメッセージで返信待ちに戻る）を言う", () => {
    expect(RESOLVED_EXPLANATION).toContain("新しいメッセージが届くと、返信待ちに戻ります");
    expect(RESOLVE_CONFIRM_BODY).toContain("新しいメッセージが届くと自動で返信待ちに戻ります");
  });
  it("会話の相手の言語：日本語・英語は名前を出し、分からない言語は出さない", () => {
    expect(guestLanguageLabel("ja")).toBe("日本語");
    expect(guestLanguageLabel("en")).toBe("英語");
    expect(guestLanguageLabel(undefined)).toBe("英語");
    expect(guestLanguageLabel("xx" as never)).toBeNull();
  });
});

describe("予約の要約の言葉（#869）", () => {
  it("受け付けている予約は日付でこれから／過去、受け付けを終えた予約は「終了」（予約の画面の区分と同じ言葉）", () => {
    expect(bookingTimingLabel({ date: "2026-12-05" }, "2026-12-01")).toBe("これから");
    expect(bookingTimingLabel({ date: "2026-12-01" }, "2026-12-01")).toBe("これから");
    expect(bookingTimingLabel({ date: "2026-11-30" }, "2026-12-01")).toBe("過去");
    expect(bookingTimingLabel({ date: "2026-12-05", closed: true }, "2026-12-01")).toBe("終了");
  });
});
