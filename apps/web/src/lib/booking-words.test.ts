import { describe, expect, it } from "vitest";
import { cancellationTermsWords } from "./booking-words";
import { cancellationTermsWordsJa } from "./booking-words-ja";

/** The terms in words (#885): where the closing sentence about asking is pointed — the email's page, the page's button, or nowhere (`plain`). */
const terms = (basisPoints: number, window: number | null = 1_440) => ({
  cancellationPolicy: "NONE" as const, cancellationWindowMinutesBeforeStart: window, cancellationRefundBasisPoints: basisPoints,
  startUtc: "2026-12-20T01:00:00.000Z", timeZone: "Asia/Tokyo",
});
const BEFORE = new Date("2026-12-10T00:00:00.000Z");
const AFTER = new Date("2026-12-19T12:00:00.000Z");

describe("the cancellation terms in words, by where they are said", () => {
  it("email and page close on where to ask; plain points at nothing", () => {
    expect(cancellationTermsWords(terms(5_000), BEFORE, "email")).toContain("After that, you can ask to cancel from your booking page.");
    expect(cancellationTermsWords(terms(5_000), BEFORE, "page")).toContain("After that, you can ask to cancel below.");
    const plain = cancellationTermsWords(terms(5_000), BEFORE, "plain");
    expect(plain).toBe("You can cancel for a 50% refund until Sat 19 Dec, 10:00 AM Japan time (1 day before the start).");
    expect(cancellationTermsWords(terms(0), BEFORE, "plain")).toBe("You may cancel without a refund until Sat 19 Dec, 10:00 AM Japan time (1 day before the start).");
    expect(cancellationTermsWordsJa(terms(5_000), BEFORE, "plain")).toBe("12月19日(土) 10:00（日本時間）（開始の1日前）までのキャンセルは50%を返金します。");
    expect(cancellationTermsWordsJa(terms(5_000), BEFORE, "page")).toContain("それ以降は、下のボタンからキャンセルを依頼できます。");
  });

  it("after the deadline, plain says it ended and no more", () => {
    expect(cancellationTermsWords(terms(10_000), AFTER, "plain")).toBe("Free cancellation ended 1 day before the start.");
    expect(cancellationTermsWords(terms(10_000), AFTER, "page")).toContain("You can still ask to cancel below.");
    expect(cancellationTermsWordsJa(terms(10_000), AFTER, "plain")).toBe("無料キャンセルの受付は、開始の1日前に終了しました。");
    expect(cancellationTermsWordsJa(terms(10_000), AFTER, "email")).toContain("予約ページから依頼できます");
  });

  it("without terms there is nothing to say, and 'unavailable' points nowhere when plain", () => {
    expect(cancellationTermsWords({ ...terms(10_000), cancellationPolicy: null }, BEFORE, "plain")).toBeNull();
    expect(cancellationTermsWords({ ...terms(10_000), startUtc: "not a date" }, BEFORE, "plain")).toBe("This booking's cancellation refund terms are unavailable.");
    expect(cancellationTermsWordsJa({ ...terms(10_000), startUtc: "not a date" }, BEFORE, "plain")).toBe("このご予約の取消・返金の条件を表示できません。");
  });
});
