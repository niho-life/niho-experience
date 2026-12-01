import { describe, expect, it } from "vitest";
import { GUEST_PHONE_LIMITS } from "@niho-experience/api-client";
import { GUEST_BOOKING_LIMITS } from "@niho-experience/experience-store";
import {
  BOOKING_INPUT_LIMITS, BOOKING_PHONE_LIMITS, bookingFieldElementId, charactersLeftNote, fieldMessageForCheckoutError, fieldOfCheckoutError, normalizeBookingPhone, partyRuleNote, phoneProblem, validateBookingInput,
  type BookingInputState,
} from "./booking-input-limits";

describe("文字数の上限は、サーバーの定数と同じ（#884）", () => {
  it("氏名・メール・メモ・短い回答・長い回答", () => {
    expect(BOOKING_INPUT_LIMITS).toEqual({
      guestName: GUEST_BOOKING_LIMITS.guestNameMaxLength,
      guestEmail: GUEST_BOOKING_LIMITS.guestEmailMaxLength,
      note: GUEST_BOOKING_LIMITS.noteMaxLength,
      shortAnswer: GUEST_BOOKING_LIMITS.shortTextAnswerMaxLength,
      longAnswer: GUEST_BOOKING_LIMITS.longTextAnswerMaxLength,
    });
    expect(BOOKING_INPUT_LIMITS).toEqual({ guestName: 100, guestEmail: 254, note: 500, shortAnswer: 200, longAnswer: 1000 });
  });
});

describe("残りの文字数", () => {
  it("多いうちは出さず、残りが少なくなったら出し、上限で言う", () => {
    expect(charactersLeftNote(0, 500, "ja")).toBeNull();
    expect(charactersLeftNote(399, 500, "ja")).toBeNull();
    expect(charactersLeftNote(400, 500, "ja")).toBe("あと100文字");
    expect(charactersLeftNote(499, 500, "ja")).toBe("あと1文字");
    expect(charactersLeftNote(500, 500, "ja")).toBe("上限の500文字です");
    expect(charactersLeftNote(80, 100, "en")).toBe("20 characters left");
    expect(charactersLeftNote(99, 100, "en")).toBe("1 character left");
    expect(charactersLeftNote(100, 100, "en")).toBe("Limit reached (100 characters)");
  });
  it("上限が小さくても、最後の10文字からは出す（2割と10文字の多いほう）", () => {
    expect(charactersLeftNote(79, 100, "ja")).toBeNull();
    expect(charactersLeftNote(81, 100, "ja")).toBe("あと19文字");
    expect(charactersLeftNote(9, 20, "ja")).toBeNull();
    expect(charactersLeftNote(10, 20, "ja")).toBe("あと10文字");
    expect(charactersLeftNote(15, 20, "ja")).toBe("あと5文字");
  });
});

const ok: BookingInputState = {
  dateChosen: true, adults: 2, children: 0, minParty: 2, maxParty: 8, hasChildPrice: true, childNeedsAdult: true,
  name: "Sample Guest", email: "guest@example.com", note: "", answers: {}, questions: [], agreed: true,
};

describe("足りない欄（ブラウザーの吹き出しに頼らない）", () => {
  it("全部そろっていれば、何も返さない", () => {
    expect(validateBookingInput(ok, "ja")).toEqual([]);
    expect(validateBookingInput(ok, "en")).toEqual([]);
  });

  it("上から順に返す（日にち→人数→お名前→メール→質問→メモ→同意）。最初の欄へ focus できる", () => {
    const problems = validateBookingInput({
      ...ok, dateChosen: false, name: " ", email: "", agreed: false, note: "x".repeat(501),
      questions: [{ id: "diet", required: true, inputType: "SINGLE_SELECT" }], answers: {},
    }, "ja");
    expect(problems.map((problem) => problem.field)).toEqual(["date", "name", "email", "question:diet", "note", "consent"]);
  });

  it("日にちが決まったあとの人数を、理由つきで言う（最低・最大・子どもだけ・子どもの料金なし）", () => {
    const party = (patch: Partial<BookingInputState>, locale: "en" | "ja" = "ja") => validateBookingInput({ ...ok, ...patch }, locale).find((problem) => problem.field === "party")?.message;
    expect(party({ adults: 1 })).toBe("2人以上でご予約ください");
    expect(party({ adults: 9 })).toBe("この日は8人までです。人数を減らしてください");
    expect(party({ adults: 0, children: 2 })).toBe("子どもだけでは参加できません。大人を1人以上にしてください");
    expect(party({ adults: 2, children: 1, hasChildPrice: false })).toContain("子どもの料金がありません");
    expect(party({ adults: 1 }, "en")).toBe("Book for at least 2 guests");
    expect(party({ adults: 0, children: 2 }, "en")).toBe("Children can’t come on their own. Add at least one adult");
    expect(party({ adults: 2.5 })).toBe("人数を確認してください");
    expect(party({ dateChosen: false })).toBeUndefined();
  });

  it("メールは、サーバーと同じ形で確かめる", () => {
    const email = (value: string) => validateBookingInput({ ...ok, email: value }, "en").some((problem) => problem.field === "email");
    expect(email("guest@example.com")).toBe(false);
    expect(email("guest@gmail")).toBe(true);
    expect(email("guest example.com")).toBe(true);
    expect(email("@example.com")).toBe(true);
    expect(email(`${"a".repeat(250)}@b.co`)).toBe(true);
  });

  it("必須でない質問は空でよく、長すぎる回答（短い200・長い1000）だけ断る", () => {
    const question = (inputType: "SHORT_TEXT" | "LONG_TEXT", length: number) => validateBookingInput({
      ...ok, questions: [{ id: "q", required: false, inputType }], answers: { q: "a".repeat(length) },
    }, "ja").find((problem) => problem.field === "question:q")?.message;
    expect(question("SHORT_TEXT", 0)).toBeUndefined();
    expect(question("SHORT_TEXT", 200)).toBeUndefined();
    expect(question("SHORT_TEXT", 201)).toBe("回答は200文字までです");
    expect(question("LONG_TEXT", 1000)).toBeUndefined();
    expect(question("LONG_TEXT", 1001)).toBe("回答は1000文字までです");
  });

  it("日英とも、その言語の文だけを出す", () => {
    const messages = (locale: "en" | "ja") => validateBookingInput({ ...ok, dateChosen: false, name: "", email: "x", agreed: false }, locale).map((problem) => problem.message);
    for (const message of messages("en")) expect(message).not.toMatch(/[぀-ヿ一-鿿]/);
    for (const message of messages("ja")) expect(message).toMatch(/[぀-ヿ一-鿿]/);
  });
});

describe("人数の1行（いつも出す）", () => {
  it("人数の範囲と、子どもは大人といっしょ、を言う", () => {
    expect(partyRuleNote(2, 8, true, true, "ja")).toBe("2〜8人で予約できます。子どもは、大人1人以上といっしょに。");
    expect(partyRuleNote(1, 6, false, false, "ja")).toBe("1〜6人で予約できます。");
    expect(partyRuleNote(4, 4, false, false, "ja")).toBe("4人で予約できます。");
    expect(partyRuleNote(2, 8, true, true, "en")).toBe("Book for 2–8 guests. Children need at least one adult.");
    expect(partyRuleNote(1, 1, false, false, "en")).toBe("Book for 1 guest.");
  });
});

describe("サーバーが返した「どの欄がだめか」", () => {
  it("INPUT_INVALID は、field の名前でその欄を指す", () => {
    const field = (name: string) => fieldOfCheckoutError({ code: "INPUT_INVALID", field: name });
    expect(field("guestName")).toBe("name");
    expect(field("guestEmail")).toBe("email");
    expect(field("note")).toBe("note");
    expect(field("adultCount")).toBe("party");
    expect(field("childCount")).toBe("party");
    expect(field("occurrenceDate")).toBe("date");
    expect(field("conditionsConsent")).toBe("consent");
    expect(field("clientRequestKey")).toBeNull();
    expect(fieldOfCheckoutError({ code: "INPUT_INVALID", field: null })).toBeNull();
  });

  it("ANSWERS_INVALID は、questionId の質問を指す。いまの質問に無い id は指さない", () => {
    expect(fieldOfCheckoutError({ code: "ANSWERS_INVALID", field: "text", questionId: "diet" }, ["diet", "story"])).toBe("question:diet");
    expect(fieldOfCheckoutError({ code: "ANSWERS_INVALID", field: "questionId", questionId: "gone" }, ["diet"])).toBeNull();
    expect(fieldOfCheckoutError({ code: "ANSWERS_INVALID", field: "answers", questionId: null }, ["diet"])).toBeNull();
  });

  it("ほかのコードは欄を指さない", () => {
    for (const code of ["FULL", "PRICE_CHANGED", "RATE_LIMITED", "UNAVAILABLE", "CHECKOUT_UNAVAILABLE"]) expect(fieldOfCheckoutError({ code, field: "guestName" })).toBeNull();
  });

  it("欄の下の文は、その欄の限度を言う", () => {
    expect(fieldMessageForCheckoutError("name", "ja")).toContain("100文字");
    expect(fieldMessageForCheckoutError("note", "en")).toContain("500 characters");
    expect(fieldMessageForCheckoutError("question:diet", "ja", 200)).toContain("200文字");
    expect(fieldMessageForCheckoutError("email", "en")).not.toMatch(/[぀-ヿ一-鿿]/);
  });

  it("欄の id は、体験が違っても欄ごとに決まり、質問の id の記号は _ や - のまま使える", () => {
    expect(bookingFieldElementId("book", "name")).toBe("book-name");
    expect(bookingFieldElementId("book", "question:diet")).toBe("book-question-diet");
  });
});

describe("当日用の電話番号（任意）（#884）", () => {
  it("上限はサーバーと api-client の定数と同じ", () => {
    expect(BOOKING_PHONE_LIMITS).toEqual({ maxLength: GUEST_BOOKING_LIMITS.phoneMaxLength, minDigits: GUEST_BOOKING_LIMITS.phoneMinDigits, maxDigits: GUEST_BOOKING_LIMITS.phoneMaxDigits });
    expect(BOOKING_PHONE_LIMITS).toEqual(GUEST_PHONE_LIMITS);
  });

  it("空は、任意なので、そのまま通る。正規化は空白だけ", () => {
    expect(phoneProblem("", "ja")).toBeNull();
    expect(phoneProblem("   ", "en")).toBeNull();
    expect(normalizeBookingPhone("  +81   90 1234  5678 ")).toBe("+81 90 1234 5678");
  });

  it("国番号つきの番号は通り、国番号がなければ、国番号から、と言う", () => {
    for (const phone of ["+81 90 1234 5678", "+1 (555) 010-0123", "+44.20.7946.0958", "+8190"]) {
      // "+8190" は桁が足りない。ほかは通る。
      if (phone === "+8190") expect(phoneProblem(phone, "ja")).toContain("形を確認");
      else expect(phoneProblem(phone, "en"), phone).toBeNull();
    }
    expect(phoneProblem("090-1234-5678", "ja")).toBe("国番号から入れてください（例：+81 90 1234 5678）");
    expect(phoneProblem("090-1234-5678", "en")).toBe("Start with the country code (for example +81 90 1234 5678)");
  });

  it("桁・長さ・文字の決まりを守らないものは、形を確認してもらう", () => {
    for (const phone of ["+81 90 1234 5678 9012 3456", "+1234567890123456", "+81 90 abcd 5678", "+81 90 1234 5678 ext 2", "+81+90 1234 5678"]) {
      expect(phoneProblem(phone, "ja"), phone).toBe("電話番号の形を確認してください（例：+81 90 1234 5678）");
    }
  });

  it("欄の順は、メールのあと。サーバーが guestPhone を断ったら、その欄を指す", () => {
    const problems = validateBookingInput({ ...ok, phone: "09012345678" }, "ja");
    expect(problems.map((problem) => problem.field)).toEqual(["phone"]);
    expect(fieldOfCheckoutError({ code: "INPUT_INVALID", field: "guestPhone" })).toBe("phone");
    expect(fieldMessageForCheckoutError("phone", "en")).toContain("phone number");
    expect(validateBookingInput({ ...ok, phone: "" }, "ja")).toEqual([]);
  });
});
