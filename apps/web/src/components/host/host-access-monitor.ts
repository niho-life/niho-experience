/*
 * ホスト画面を開いたままのあいだ、アクセス権が変わっていないかを確かめる（#954）。本当の守りは、サーバーが毎回の操作・読み込みで
 * 権限を確かめていること。ここは画面の表示を追いつかせるためのもの。だから、はっきりした答えのときだけ止め、分からないときは閉じない。
 *
 * - 同じ（200、同じ fingerprint）: そのまま。表示中は60秒ごとに確かめる。
 * - 変わった（200、別の fingerprint、または 403）: 最新の状態で開き直す。ここで確かめるのをやめる。
 * - ログインが切れた（401）: 画面は残して、ログインの案内。戻ってきたとき（focus など）と60秒ごとに確かめ直し、通れば消す。
 * - 分からない（15秒の時間切れ・通信の失敗・5xx など）: 閉じない。5秒・15秒・30秒・60秒と間を空けて確かめ直す。1分続いたら小さな帯。
 * - 裏のタブ・オフラインのあいだは確かめない。戻ったとき・オンラインに戻ったときに、すぐ確かめる。
 */

export const HOST_ACCESS_CHECK_MS = 60_000;
export const HOST_ACCESS_TIMEOUT_MS = 15_000;
export const HOST_ACCESS_RETRY_MS: readonly number[] = [5_000, 15_000, 30_000, 60_000];
/** How long the answer may stay unknown, in view, before the page says it is checking. */
export const HOST_ACCESS_NOTICE_AFTER_MS = 60_000;
/** After a change, the page opens again by itself after this long (unless something is not saved). */
export const HOST_ACCESS_RELOAD_MS = 5_000;

const ACCESS_PATH = "/host/api/team/access";
const SHA256 = /^[0-9a-f]{64}$/;

export type HostAccessAnswer = "same" | "changed" | "signed-out" | "unknown";
export type HostAccessState =
  | { readonly kind: "ok" }
  /** No clear answer yet; `long` once that has lasted a minute in view. */
  | { readonly kind: "unsure"; readonly long: boolean }
  | { readonly kind: "signed-out" }
  | { readonly kind: "changed" };

function responseFingerprint(value: unknown): string | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) && Object.keys(value).length === 2
    && (value as Record<string, unknown>).contractVersion === 1
    && typeof (value as Record<string, unknown>).fingerprint === "string"
    && SHA256.test((value as Record<string, unknown>).fingerprint as string)
    ? (value as { fingerprint: string }).fingerprint : null;
}

/** What one answer of `/host/api/team/access` says. Only 200, 401 and 403 are clear; anything else is not known yet. */
export function hostAccessAnswer(status: number, body: unknown, baseline: string): HostAccessAnswer {
  if (status === 401) return "signed-out";
  if (status === 403) return "changed";
  if (status !== 200) return "unknown";
  const fingerprint = responseFingerprint(body);
  if (fingerprint === null) return "unknown";
  return fingerprint === baseline ? "same" : "changed";
}

export interface HostAccessMonitor {
  /** Begin. The first check comes after the usual interval: the page was just drawn with this access. */
  start(): void;
  /** Back in view, focused, or online again: check now (unless out of view or offline). */
  wake(): Promise<void>;
  /** Out of view or offline: no checks, and the minute before the checking band starts again. */
  sleep(): void;
  stop(): void;
}

const pageVisible = () => typeof document === "undefined" || document.visibilityState === "visible";
const browserOnline = () => typeof navigator === "undefined" || navigator.onLine !== false;

/** One check at a time. A check that never answers ends as unknown after the timeout, even when fetch ignores its signal. */
export function createHostAccessMonitor({ baseline, onChange, fetchAccess = (input, init) => fetch(input, init), visible = pageVisible, online = browserOnline }: {
  baseline: string;
  onChange: (state: HostAccessState) => void;
  fetchAccess?: typeof fetch;
  visible?: () => boolean;
  online?: () => boolean;
}): HostAccessMonitor {
  let state: HostAccessState = { kind: "ok" };
  let stopped = false;
  let failures = 0;
  let sequence = 0;
  let inFlight: Promise<void> | null = null;
  let controller: AbortController | null = null;
  let nextCheck: ReturnType<typeof setTimeout> | undefined;
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;

  const set = (next: HostAccessState) => {
    if (stopped) return;
    if (next.kind === state.kind && (next.kind !== "unsure" || (state.kind === "unsure" && state.long === next.long))) return;
    state = next;
    onChange(next);
  };
  const clearNext = () => { globalThis.clearTimeout(nextCheck); nextCheck = undefined; };
  const clearNotice = () => { globalThis.clearTimeout(noticeTimer); noticeTimer = undefined; };

  const schedule = () => {
    clearNext();
    if (stopped || state.kind === "changed" || inFlight || !visible() || !online()) return;
    const delay = failures > 0 ? HOST_ACCESS_RETRY_MS[Math.min(failures, HOST_ACCESS_RETRY_MS.length) - 1]! : HOST_ACCESS_CHECK_MS;
    nextCheck = globalThis.setTimeout(() => { nextCheck = undefined; void check(); }, delay);
  };

  const apply = (answer: HostAccessAnswer) => {
    if (answer === "changed") {
      clearNext();
      clearNotice();
      set({ kind: "changed" });
      return;
    }
    if (answer === "unknown") {
      failures += 1;
      // A clear answer stays until another clear one: a failed check after 「ログインの有効期限」 does not take it back.
      if (state.kind === "ok") set({ kind: "unsure", long: false });
      if (state.kind === "unsure" && !state.long && noticeTimer === undefined && visible()) {
        noticeTimer = globalThis.setTimeout(() => {
          noticeTimer = undefined;
          if (state.kind === "unsure") set({ kind: "unsure", long: true });
        }, HOST_ACCESS_NOTICE_AFTER_MS);
      }
    } else {
      failures = 0;
      clearNotice();
      set(answer === "same" ? { kind: "ok" } : { kind: "signed-out" });
    }
    schedule();
  };

  const check = (): Promise<void> => {
    if (stopped || state.kind === "changed") return Promise.resolve();
    if (inFlight) return inFlight;
    clearNext();
    const current = ++sequence;
    const request = new AbortController();
    controller = request;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    inFlight = (async () => {
      let answer: HostAccessAnswer;
      try {
        answer = await Promise.race([
          (async () => {
            const response = await fetchAccess(ACCESS_PATH, { cache: "no-store", signal: request.signal });
            return hostAccessAnswer(response.status, response.status === 200 ? await response.json() : null, baseline);
          })(),
          new Promise<HostAccessAnswer>((resolve) => { timeout = globalThis.setTimeout(() => resolve("unknown"), HOST_ACCESS_TIMEOUT_MS); }),
        ]);
      } catch {
        answer = "unknown";
      }
      globalThis.clearTimeout(timeout);
      request.abort();
      // Stopped (the page left, or a new monitor took over): a late answer is dropped.
      if (current !== sequence) return;
      inFlight = null;
      controller = null;
      apply(answer);
    })();
    return inFlight;
  };

  return {
    start: schedule,
    wake() {
      if (stopped || !visible() || !online()) return Promise.resolve();
      return check();
    },
    sleep() {
      clearNext();
      clearNotice();
      if (state.kind === "unsure" && state.long) set({ kind: "unsure", long: false });
    },
    stop() {
      stopped = true;
      sequence += 1;
      controller?.abort();
      controller = null;
      inFlight = null;
      clearNext();
      clearNotice();
    },
  };
}

/** The words (#954): what happened, then what comes next. Short, and nothing that alarms. */
export const HOST_ACCESS_TEXT = {
  checking: "接続を確認しています",
  offline: "オフラインです",
  signedOut: "ログインの有効期限が切れました。入力はそのままです。",
  signIn: "もう一度ログイン",
  /** Read only by screen readers, after 「もう一度ログイン」. */
  signInApart: "（別のタブで開きます）",
  changed: "ホストや役割が変わりました。開き直します。",
  changedUnsaved: "ホストや役割が変わりました。入力は保存されていません。",
  reloadNow: "すぐ開き直す",
  reload: "開き直す",
} as const;

export type HostAccessNotice = "changed" | "signed-out" | "offline" | "checking" | null;

/** Which band the page shows, if any. A clear answer comes first; then offline; then a check that has gone on for a minute. */
export function hostAccessNotice(state: HostAccessState, offline: boolean): HostAccessNotice {
  if (state.kind === "changed") return "changed";
  if (state.kind === "signed-out") return "signed-out";
  if (offline) return "offline";
  return state.kind === "unsure" && state.long ? "checking" : null;
}
