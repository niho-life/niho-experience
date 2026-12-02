import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createHostAccessMonitor, hostAccessAnswer, hostAccessNotice, HOST_ACCESS_CHECK_MS, HOST_ACCESS_NOTICE_AFTER_MS, HOST_ACCESS_TEXT, HOST_ACCESS_TIMEOUT_MS,
  type HostAccessState,
} from "./host-access-monitor";

/*
 * 開いたままのホスト画面の、アクセス権の確かめ方（#954）。はっきりした答え（変わった・401）のときだけ止め、
 * 分からないとき（遅い・通信の失敗・5xx）は閉じずに、間を空けて確かめ直す。裏のタブ・オフラインでは確かめない。合成の値だけ。
 */
const BASELINE = "a".repeat(64);
const OTHER = "b".repeat(64);
const json = (fingerprint: string) => new Response(JSON.stringify({ contractVersion: 1, fingerprint }), { status: 200, headers: { "content-type": "application/json" } });
const status = (code: number) => new Response(JSON.stringify({ error: "synthetic" }), { status: code, headers: { "content-type": "application/json" } });

type Reply = Response | "throw" | "hang";

/** A monitor whose answers are queued, with the page's view and the network switchable. */
function harness(replies: Reply[] = []) {
  const queue = [...replies];
  const states: HostAccessState[] = [];
  const page = { visible: true, online: true };
  const fetchAccess = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    expect(init?.cache).toBe("no-store");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    const reply = queue.shift() ?? json(BASELINE);
    if (reply === "throw") throw new TypeError("Failed to fetch");
    if (reply === "hang") return new Promise<Response>(() => undefined);
    return reply;
  });
  const monitor = createHostAccessMonitor({
    baseline: BASELINE, onChange: (state) => states.push(state), fetchAccess: fetchAccess as unknown as typeof fetch,
    visible: () => page.visible, online: () => page.online,
  });
  return { monitor, states, page, fetchAccess, queue, last: () => states.at(-1) ?? { kind: "ok" } };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("what one answer says (#954)", () => {
  it("is clear only for the same or another fingerprint, 401 and 403; anything else is not known yet", () => {
    const body = (fingerprint: string) => ({ contractVersion: 1, fingerprint });
    expect(hostAccessAnswer(200, body(BASELINE), BASELINE)).toBe("same");
    expect(hostAccessAnswer(200, body(OTHER), BASELINE)).toBe("changed");
    expect(hostAccessAnswer(403, null, BASELINE)).toBe("changed");
    expect(hostAccessAnswer(401, null, BASELINE)).toBe("signed-out");
    for (const code of [404, 408, 429, 500, 502, 503, 504]) expect(hostAccessAnswer(code, null, BASELINE), String(code)).toBe("unknown");
    // A 200 that is not the contract's shape says nothing about access.
    for (const value of [null, {}, { fingerprint: BASELINE }, { contractVersion: 2, fingerprint: BASELINE }, { contractVersion: 1, fingerprint: "short" }, { ...body(BASELINE), extra: 1 }]) {
      expect(hostAccessAnswer(200, value, BASELINE), JSON.stringify(value)).toBe("unknown");
    }
  });
});

describe("the access monitor (#954)", () => {
  it("checks every minute while in view, one request at a time, and stays quiet while the access is the same", async () => {
    const { monitor, fetchAccess, states } = harness();
    monitor.start();
    // The page was just drawn with this access: no check at once.
    expect(fetchAccess).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(HOST_ACCESS_CHECK_MS - 1);
    expect(fetchAccess).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchAccess).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(HOST_ACCESS_CHECK_MS * 3);
    expect(fetchAccess).toHaveBeenCalledTimes(4);
    // Coming back in view twice at once (focus and visibilitychange together) asks once.
    await Promise.all([monitor.wake(), monitor.wake()]);
    expect(fetchAccess).toHaveBeenCalledTimes(5);
    expect(states).toEqual([]);
    monitor.stop();
  });

  it("never closes on a failure, a 5xx or a timeout: it checks again at 5, 15, 30 and 60 seconds, and says so only after a minute", async () => {
    const { monitor, fetchAccess, last, queue } = harness(["throw", status(503), "hang", status(500), "throw", "throw"]);
    monitor.start();
    await monitor.wake();
    expect(fetchAccess).toHaveBeenCalledTimes(1);
    expect(last()).toEqual({ kind: "unsure", long: false });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchAccess).toHaveBeenCalledTimes(2);
    // The third request never answers (and ignores its signal): it ends as unknown after the timeout, and the checks go on.
    await vi.advanceTimersByTimeAsync(15_000);
    expect(fetchAccess).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(HOST_ACCESS_TIMEOUT_MS);
    expect(last()).toEqual({ kind: "unsure", long: false });
    // A minute after the first failure, still unknown: the page says it is checking. It is still not closed.
    await vi.advanceTimersByTimeAsync(HOST_ACCESS_NOTICE_AFTER_MS - 5_000 - 15_000 - HOST_ACCESS_TIMEOUT_MS);
    expect(last()).toEqual({ kind: "unsure", long: true });
    expect(hostAccessNotice(last(), false)).toBe("checking");
    // Then 30 s after the timed-out check (at 65 s), 60 s, and every 60 s.
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchAccess).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(60_000 - 1);
    expect(fetchAccess).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchAccess).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchAccess).toHaveBeenCalledTimes(6);
    expect(queue).toEqual([]);
    expect(last()).toEqual({ kind: "unsure", long: true });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchAccess).toHaveBeenCalledTimes(7);
    // The answer comes back the same: the band goes, and the usual minute resumes.
    expect(last()).toEqual({ kind: "ok" });
    expect(hostAccessNotice(last(), false)).toBeNull();
    monitor.stop();
  });

  it("goes back to quiet when a check answers before the minute: a short failure is never shown", async () => {
    const { monitor, states } = harness(["throw", status(502)]);
    monitor.start();
    await monitor.wake();
    await vi.advanceTimersByTimeAsync(5_000 + 15_000);
    expect(states).toEqual([{ kind: "unsure", long: false }, { kind: "ok" }]);
    await vi.advanceTimersByTimeAsync(HOST_ACCESS_NOTICE_AFTER_MS);
    expect(states.every((state) => !(state.kind === "unsure" && state.long))).toBe(true);
    monitor.stop();
  });

  it("stops at a changed fingerprint or a 403, and checks no more", async () => {
    for (const reply of [json(OTHER), status(403)]) {
      const { monitor, fetchAccess, last } = harness([reply]);
      monitor.start();
      await monitor.wake();
      expect(last()).toEqual({ kind: "changed" });
      expect(hostAccessNotice(last(), true)).toBe("changed");
      await vi.advanceTimersByTimeAsync(HOST_ACCESS_CHECK_MS * 5);
      await monitor.wake();
      expect(fetchAccess).toHaveBeenCalledTimes(1);
      monitor.stop();
    }
  });

  it("offers to sign in again at a 401, keeps that through an unknown answer, and lets it go once the login works", async () => {
    const { monitor, last, fetchAccess } = harness([status(401), "throw"]);
    monitor.start();
    await monitor.wake();
    expect(last()).toEqual({ kind: "signed-out" });
    // Even offline, the login is what needs doing.
    expect(hostAccessNotice(last(), true)).toBe("signed-out");
    // A failed check does not take the clear answer back.
    await monitor.wake();
    expect(last()).toEqual({ kind: "signed-out" });
    // Back from the login tab (focus): checked at once, and the band goes.
    await monitor.wake();
    expect(fetchAccess).toHaveBeenCalledTimes(3);
    expect(last()).toEqual({ kind: "ok" });
    monitor.stop();
  });

  it("does not check out of view or offline, and checks at once on coming back", async () => {
    const { monitor, fetchAccess, page } = harness();
    monitor.start();
    page.visible = false;
    monitor.sleep();
    await vi.advanceTimersByTimeAsync(HOST_ACCESS_CHECK_MS * 10);
    expect(fetchAccess).not.toHaveBeenCalled();
    await monitor.wake();
    expect(fetchAccess).not.toHaveBeenCalled();
    page.visible = true;
    await monitor.wake();
    expect(fetchAccess).toHaveBeenCalledTimes(1);
    // Offline: no checks, and none woken by focus; back online, one at once.
    page.online = false;
    monitor.sleep();
    await vi.advanceTimersByTimeAsync(HOST_ACCESS_CHECK_MS * 3);
    await monitor.wake();
    expect(fetchAccess).toHaveBeenCalledTimes(1);
    page.online = true;
    await monitor.wake();
    expect(fetchAccess).toHaveBeenCalledTimes(2);
    monitor.stop();
  });

  it("counts the minute before the band only in view", async () => {
    const { monitor, last, page } = harness(["throw", "throw", "throw", "throw", "throw"]);
    monitor.start();
    await monitor.wake();
    await vi.advanceTimersByTimeAsync(HOST_ACCESS_NOTICE_AFTER_MS);
    expect(last()).toEqual({ kind: "unsure", long: true });
    // Out of view, the band is taken back; coming back it is not shown at once, only after another minute of not knowing.
    page.visible = false;
    monitor.sleep();
    expect(last()).toEqual({ kind: "unsure", long: false });
    page.visible = true;
    await monitor.wake();
    expect(last()).toEqual({ kind: "unsure", long: false });
    monitor.stop();
  });

  it("drops an answer that arrives after it was stopped, and never applies it to a later monitor", async () => {
    let release!: (response: Response) => void;
    const oldStates: HostAccessState[] = [];
    const old = createHostAccessMonitor({
      baseline: BASELINE, onChange: (state) => oldStates.push(state), visible: () => true, online: () => true,
      fetchAccess: vi.fn(() => new Promise<Response>((resolve) => { release = resolve; })) as unknown as typeof fetch,
    });
    const pending = old.wake();
    old.stop();
    const { monitor, states } = harness([json(BASELINE)]);
    await monitor.wake();
    release(json(OTHER));
    await pending;
    expect(oldStates).toEqual([]);
    expect(states).toEqual([]);
    monitor.stop();
  });
});

describe("the bands (#954)", () => {
  it("puts a clear answer first, then offline, then a check that has lasted a minute; nothing otherwise", () => {
    expect(hostAccessNotice({ kind: "ok" }, false)).toBeNull();
    expect(hostAccessNotice({ kind: "unsure", long: false }, false)).toBeNull();
    expect(hostAccessNotice({ kind: "unsure", long: true }, false)).toBe("checking");
    expect(hostAccessNotice({ kind: "ok" }, true)).toBe("offline");
    expect(hostAccessNotice({ kind: "unsure", long: true }, true)).toBe("offline");
    expect(hostAccessNotice({ kind: "signed-out" }, false)).toBe("signed-out");
    expect(hostAccessNotice({ kind: "changed" }, false)).toBe("changed");
  });

  it("says what happened and what comes next, without 「安全のため画面を閉じました」", () => {
    expect(HOST_ACCESS_TEXT.checking).toBe("接続を確認しています");
    expect(HOST_ACCESS_TEXT.offline).toBe("オフラインです");
    expect(HOST_ACCESS_TEXT.signedOut).toBe("ログインの有効期限が切れました。入力はそのままです。");
    expect(HOST_ACCESS_TEXT.signIn).toBe("もう一度ログイン");
    expect(HOST_ACCESS_TEXT.changed).toBe("ホストや役割が変わりました。開き直します。");
    expect(HOST_ACCESS_TEXT.changedUnsaved).toBe("ホストや役割が変わりました。入力は保存されていません。");
    for (const text of Object.values(HOST_ACCESS_TEXT)) {
      expect(text).not.toMatch(/安全のため|閉じました|アクセス権/);
    }
  });
});
