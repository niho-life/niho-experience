import { describe, expect, it } from "vitest";
import { readRefusal, refusalText, VERSION_CONFLICT_TEXT } from "./calendar-refusal";

const json = (body: unknown, status = 409) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const other = { localDate: "2026-12-05", localStartTime: "18:00", durationMinutes: 120, sameRule: false };

describe("calendar-refusal (#866)", () => {
  it("reads the reason beside `error`, and nothing from what is not a refusal body", async () => {
    expect(await readRefusal(json({ error: "conflict", reason: "OVERLAP", with: other }))).toEqual({ reason: "OVERLAP", with: other });
    expect(await readRefusal(json({ error: "conflict", reason: "HAS_RESERVATIONS", scope: "OCCURRENCE" }))).toEqual({ reason: "HAS_RESERVATIONS", scope: "OCCURRENCE" });
    expect(await readRefusal(json({ error: "conflict" }))).toEqual({});
    expect(await readRefusal(json({ error: "conflict", reason: "OVERLAP", with: { localDate: 5 } }))).toEqual({ reason: "OVERLAP" });
    expect(await readRefusal(new Response("", { status: 503 }))).toBeNull();
    expect(await readRefusal(json([1, 2]))).toBeNull();
  });

  it("names the overlapping occurrence and what to change, by what was being done", () => {
    expect(refusalText("createRule", 409, { reason: "OVERLAP", with: other })).toEqual({ message: "12月5日(土) 18:00–20:00 の開催と重なっています。時刻か日付を変えてください。", reread: false });
    expect(refusalText("rescheduleOccurrence", 409, { reason: "OVERLAP", with: other }).message).toBe("12月5日(土) 18:00–20:00 の開催と重なっています。日時を変えてください。");
    expect(refusalText("setSalesState", 409, { reason: "OVERLAP", with: other }).message).toContain("重なっているため、受付を再開できません");
    expect(refusalText("createRule", 409, { reason: "OVERLAP", with: { ...other, sameRule: true } }).message).toContain("この繰り返しの開催どうしが重なっています");
  });

  it("says a booking is why a time cannot change, for the repeat or for the one occurrence", () => {
    expect(refusalText("rescheduleOccurrence", 409, { reason: "HAS_RESERVATIONS", scope: "OCCURRENCE" })).toEqual({ message: "予約があるため、この回の日時は変えられません。", reread: false });
    expect(refusalText("removeRuleEnd", 409, { reason: "HAS_RESERVATIONS", scope: "RULE" }).message).toBe("予約があるため、この繰り返しは変えられません。");
  });

  it("keeps the old sentence, and the read again, for a version that moved on or a conflict with no reason", () => {
    expect(refusalText("createRule", 409, { reason: "VERSION" })).toEqual({ message: VERSION_CONFLICT_TEXT, reread: true });
    expect(refusalText("createRule", 409, null)).toEqual({ message: "別の変更が保存されました。入力は残っています。", reread: true });
    expect(refusalText("createRule", 409, {})).toEqual({ message: VERSION_CONFLICT_TEXT, reread: true });
  });

  it("names a start that has begun, and keeps the old words for any other 400 or 403", () => {
    expect(refusalText("createRule", 400, { reason: "PAST_START" }).message).toBe("この日時は過ぎています。いまより後の日時にしてください。");
    expect(refusalText("createRule", 400, null)).toEqual({ message: "入力を確認してください。", reread: false });
    expect(refusalText("createRule", 403, null).message).toBe("このカレンダーは変更できません。");
  });

  it("names the first day with a booking or a hold when ending a repeat on a day is refused", async () => {
    expect(await readRefusal(json({ error: "conflict", reason: "HAS_RESERVATIONS", scope: "AFTER_END", firstLocalDate: "2026-12-20" }))).toEqual({ reason: "HAS_RESERVATIONS", scope: "AFTER_END", firstLocalDate: "2026-12-20" });
    expect(refusalText("setRuleEnd", 409, { reason: "HAS_RESERVATIONS", scope: "AFTER_END", firstLocalDate: "2026-12-20" })).toEqual({
      message: "12月20日(日) に予約があるため、この日で終わりにできません。予約のある日より後を終了日にしてください。", reread: false,
    });
    expect(refusalText("setRuleEnd", 409, { reason: "HAS_RESERVATIONS", scope: "AFTER_END" }).message).toContain("確認が要る予約があるため");
  });
});
