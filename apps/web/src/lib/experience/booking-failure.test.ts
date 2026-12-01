import { describe, expect, it } from "vitest";
import type { CheckoutErrorCode } from "@niho-experience/api-client";
import { checkoutProblem, waitLabel, type CheckoutFailure, type FailureContext } from "./booking-failure";

const NOW = Date.UTC(2026, 11, 4, 9, 0, 0);
const base = (locale: "en" | "ja", extra: Partial<FailureContext> = {}): FailureContext => ({ locale, mode: "pay", now: NOW, ...extra });
const rejected = (code: CheckoutErrorCode, extra: Partial<Extract<CheckoutFailure, { kind: "rejected" }>> = {}): CheckoutFailure => ({ kind: "rejected", code, ...extra });

const ALL_CODES: CheckoutErrorCode[] = [
  "VALIDATION_ERROR", "INPUT_INVALID", "CONSENT_OUTDATED", "OCCURRENCE_INVALID", "ANSWERS_INVALID", "UNAVAILABLE", "FULL", "HOLD_LIMIT",
  "REQUEST_MISMATCH", "QUESTIONS_CHANGED", "PRICE_CHANGED", "RATE_LIMITED", "CHECKOUT_UNAVAILABLE",
];
const NOT_CHARGED = { ja: "お支払いは発生していません", en: "You haven’t been charged" } as const;
const JAPANESE = /[぀-ヿ一-鿿]/;

describe("失敗の文（#884）", () => {
  const failures: [string, CheckoutFailure][] = [
    ...ALL_CODES.map((code): [string, CheckoutFailure] => [code, rejected(code)]),
    ["network_error", { kind: "network_error" }], ["unexpected_response", { kind: "unexpected_response" }], ["404", { kind: "not_found" }],
  ];

  it.each(failures)("%s: どの失敗にも「お支払いは発生していません」があり、日英とも、その言語だけで書く", (_name, failure) => {
    for (const mode of ["pay", "free", "approval"] as const) {
      const ja = checkoutProblem(failure, base("ja", { mode })).text;
      const en = checkoutProblem(failure, base("en", { mode })).text;
      expect(ja, `${mode} ja`).toContain(NOT_CHARGED.ja);
      expect(en, `${mode} en`).toContain(NOT_CHARGED.en);
      expect(JAPANESE.test(en), `${mode} en has no Japanese`).toBe(false);
      // 文と文のあいだに空白がある（英語）。
      expect(en, `${mode} en spacing`).not.toMatch(/[.!?][A-Z]/);
      expect(JAPANESE.test(ja), `${mode} ja has Japanese`).toBe(true);
      // 作り手の言葉（コード名・英語の説明）を旅行者に見せない。
      for (const text of [ja, en]) expect(text).not.toMatch(/HOLD_LIMIT|RATE_LIMITED|UNAVAILABLE|CHECKOUT|INPUT_INVALID|PRICE_CHANGED|FULL\b|reload|再読み込み/);
    }
  });

  it("コードごとに違う文で、「再読み込みして」とは言わない", () => {
    const texts = ALL_CODES.filter((code) => !["VALIDATION_ERROR", "INPUT_INVALID", "ANSWERS_INVALID"].includes(code)).map((code) => checkoutProblem(rejected(code), base("ja")).text);
    expect(new Set(texts).size).toBe(texts.length);
    for (const text of texts) expect(text).not.toMatch(/再読み込み|ページを読み込み/);
  });

  it("UNAVAILABLE は、「受付を止めている」とは言わず、新しい手続きにして日程を読み直す。404 は「受付が終わった」", () => {
    const ja = checkoutProblem(rejected("UNAVAILABLE"), base("ja"));
    expect(ja.text).toContain("この手続きは、いまは受け付けられませんでした");
    expect(ja.text).not.toContain("止め");
    expect(ja).toMatchObject({ next: "reread-dates", forgetSaved: true });
    const en = checkoutProblem(rejected("UNAVAILABLE"), base("en"));
    expect(en.text).toContain("We couldn’t take this booking just now");
    expect(en.text).not.toMatch(/paused|isn’t taking bookings/);
    expect(en.next).toBe("reread-dates");
    expect(checkoutProblem({ kind: "not_found" }, base("ja")).text).toContain("予約受付は、終わりました");
    expect(checkoutProblem({ kind: "not_found" }, base("en")).text).toContain("has ended");
  });

  it("支払いに戻って「受付できない」と返ったら、席の確保が終わったと言うが、「お支払いは発生していません」とは言わず、払っていれば確認メールが届くと言う", () => {
    // 仮押さえの期限の直後で webhook がまだ届いていないとき・払ったあとにホストが取り消したときも、サーバーは UNAVAILABLE を返す。
    const ja = checkoutProblem(rejected("UNAVAILABLE"), base("ja", { resuming: true }));
    expect(ja.text).toContain("席の確保が終わりました。");
    expect(ja.text).toContain("お支払いが済んでいる場合は、確認メールをお送りします。");
    expect(ja.text).not.toContain("お支払いは発生していません");
    expect(ja.next).toBe("reread-dates");
    expect(ja.forgetSaved).toBe(true);
    const en = checkoutProblem(rejected("UNAVAILABLE"), base("en", { resuming: true }));
    expect(en.text).toContain("If you have already paid, we’ll email your confirmation.");
    expect(en.text).not.toMatch(/haven’t been charged/);
    expect(en.text).not.toMatch(/[\u3040-\u30ff\u4e00-\u9fff]/);
    // 再開でないときは、これまでどおり（何も作っていない新しい申込）。
    expect(checkoutProblem(rejected("UNAVAILABLE"), base("ja")).text).toContain("お支払いは発生していません");
  });

  it("HOLD_LIMIT は、前の手続きの席が残っていることと、いつ空くかを言う", () => {
    const withOwn = checkoutProblem(rejected("HOLD_LIMIT"), base("ja", { ownHoldUntil: NOW + 12 * 60_000 })).text;
    expect(withOwn).toContain("前の手続きの席が、まだ残っています");
    expect(withOwn).toContain("18:12ごろ");
    expect(checkoutProblem(rejected("HOLD_LIMIT"), base("ja")).text).toContain("最長35分で");
    expect(checkoutProblem(rejected("HOLD_LIMIT"), base("en", { ownHoldUntil: NOW + 12 * 60_000 })).text).toContain("around 6:12 PM Japan time");
    // もう過ぎた時刻は言わない。
    expect(checkoutProblem(rejected("HOLD_LIMIT"), base("ja", { ownHoldUntil: NOW - 1000 })).text).toContain("最長35分で");
  });

  it("RATE_LIMITED は、何分後か（retryAfterSeconds）を言う", () => {
    expect(checkoutProblem(rejected("RATE_LIMITED", { retryAfterSeconds: 540 }), base("ja")).text).toContain("約9分後（18:09ごろ）に");
    expect(checkoutProblem(rejected("RATE_LIMITED", { retryAfterSeconds: 30 }), base("ja")).text).toContain("約1分後（18:00ごろ）に");
    expect(checkoutProblem(rejected("RATE_LIMITED", { retryAfterSeconds: 61 }), base("en")).text).toContain("in about 2 minutes (around 6:01 PM Japan time)");
    expect(checkoutProblem(rejected("RATE_LIMITED", { retryAfterSeconds: null }), base("ja")).text).toContain("少し時間をおいてから");
    expect(waitLabel(0, "ja", NOW)).toBe("少し時間をおいてから");
    expect(waitLabel(Number.NaN, "en", NOW)).toBe("in a little while");
  });

  it("FULL は、残りの席の数を言う（0なら埋まった）", () => {
    expect(checkoutProblem(rejected("FULL", { seatsLeft: 2 }), base("ja")).text).toContain("残りが2席になりました");
    expect(checkoutProblem(rejected("FULL", { seatsLeft: 1 }), base("en")).text).toContain("Only 1 place is left");
    expect(checkoutProblem(rejected("FULL", { seatsLeft: 0 }), base("ja")).text).toContain("埋まりました");
    expect(checkoutProblem(rejected("FULL", { seatsLeft: null }), base("en")).text).toContain("That date is full");
    expect(checkoutProblem(rejected("FULL", { seatsLeft: 2 }), base("ja")).next).toBe("reread-dates");
  });

  it("OCCURRENCE_INVALID は、理由（締め切り・開催なし）を言う", () => {
    expect(checkoutProblem(rejected("OCCURRENCE_INVALID", { occurrenceReason: "CUTOFF" }), base("ja")).text).toContain("締め切りました");
    expect(checkoutProblem(rejected("OCCURRENCE_INVALID", { occurrenceReason: "NOT_SCHEDULED" }), base("en")).text).toContain("no longer running");
    expect(checkoutProblem(rejected("OCCURRENCE_INVALID", { occurrenceReason: null }), base("ja")).text).toContain("予約できなくなりました");
  });

  it("料金・質問・規約が変わったら、読み直す動きにし、いまの合計を言う", () => {
    const price = checkoutProblem(rejected("PRICE_CHANGED", { currentTotalYen: 9000 }), base("ja"));
    expect(price.text).toContain("いまの合計は¥9,000です");
    expect(price.next).toBe("reread-terms");
    expect(checkoutProblem(rejected("PRICE_CHANGED", { currentTotalYen: 9000 }), base("en")).text).toContain("The total is now ¥9,000");
    expect(checkoutProblem(rejected("QUESTIONS_CHANGED"), base("ja")).next).toBe("reread-terms");
    expect(checkoutProblem(rejected("CONSENT_OUTDATED"), base("ja")).text).toContain("もう一度同意");
  });

  it("通信の失敗と決済につながらない失敗は、入力を保ち、同じ内容で送り直せると言う。席が残りうるので記録は消さない", () => {
    for (const failure of [{ kind: "network_error" }, { kind: "unexpected_response" }, rejected("CHECKOUT_UNAVAILABLE")] as CheckoutFailure[]) {
      const problem = checkoutProblem(failure, base("ja"));
      expect(problem.text).toContain("入力した内容はそのまま");
      expect(problem.next).toBe("keep");
      expect(problem.forgetSaved).toBe(false);
    }
    expect(checkoutProblem(rejected("CHECKOUT_UNAVAILABLE"), base("ja", { mode: "pay" })).text).toContain("お支払いのページにつながりませんでした");
    expect(checkoutProblem(rejected("CHECKOUT_UNAVAILABLE"), base("ja", { mode: "approval" })).text).toContain("リクエストを送れませんでした");
    expect(checkoutProblem(rejected("CHECKOUT_UNAVAILABLE"), base("ja", { mode: "free" })).text).toContain("予約を確定できませんでした");
  });

  it("席を取っていない失敗は、保存した予約を消す。席が残りうる失敗は消さない", () => {
    for (const code of ["FULL", "HOLD_LIMIT", "OCCURRENCE_INVALID", "PRICE_CHANGED", "QUESTIONS_CHANGED", "CONSENT_OUTDATED", "UNAVAILABLE"] as const) {
      expect(checkoutProblem(rejected(code), base("ja")).forgetSaved, code).toBe(true);
    }
    for (const code of ["RATE_LIMITED", "CHECKOUT_UNAVAILABLE"] as const) expect(checkoutProblem(rejected(code), base("ja")).forgetSaved, code).toBe(false);
    // この key は別の内容には使えない: 記録も消し、入力は残して新しい手続きにする。
    expect(checkoutProblem(rejected("REQUEST_MISMATCH"), base("ja"))).toMatchObject({ forgetSaved: true, next: "start-over" });
  });
});
