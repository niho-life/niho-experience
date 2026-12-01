/*
 * 予約入力の文字数・人数・必須の確認と、サーバーが返した「どの欄がだめか」の読み取り (#884)。
 *
 * 文字数はサーバー（GUEST_BOOKING_LIMITS）の値に合わせる。ブラウザーの `required` の吹き出しには頼らない
 * （英語の画面に日本語が出る・ヘッダーが項目名を隠す）ので、足りない欄を自分で数え、欄の下に理由を出して最初の欄へ focus する。
 * 文言は日英とも、その言語の読者向けに書く（訳ではない）。
 */

/** 氏名100・メール254・メモ500・短い回答200・長い回答1000。`booking-input-limits.test.ts` が、サーバーの値と同じことを確かめる。 */
export const BOOKING_INPUT_LIMITS = { guestName: 100, guestEmail: 254, note: 500, shortAnswer: 200, longAnswer: 1000 } as const;

/**
 * 当日用の電話番号（任意）: 24字まで・数字が7〜15桁（サーバーと同じ。`GUEST_BOOKING_LIMITS`・api-client の `GUEST_PHONE_LIMITS`）。
 * この画面は、国番号つきで入れてもらう（サーバーは国番号なしも受けるが、海外の旅行者の番号は国番号が無いと使えない）。
 */
export const BOOKING_PHONE_LIMITS = { maxLength: 24, minDigits: 7, maxDigits: 15 } as const;

type Locale = "en" | "ja";

/** 前後の空白を落とし、続く空白を1つにする（サーバーの正規化と同じ。整形はしない）。 */
export const normalizeBookingPhone = (value: string): string => value.trim().replace(/\s+/g, " ");

/** The words under the phone field, or null when it is empty (it is optional) or right. */
export function phoneProblem(value: string, locale: Locale): string | null {
  const text = normalizeBookingPhone(value);
  if (text.length === 0) return null;
  const ja = locale === "ja";
  if (!text.startsWith("+")) return ja ? "国番号から入れてください（例：+81 90 1234 5678）" : "Start with the country code (for example +81 90 1234 5678)";
  const digits = text.replace(/[^0-9]/g, "").length;
  if (text.length > BOOKING_PHONE_LIMITS.maxLength || !/^\+[0-9 ().-]+$/.test(text) || digits < BOOKING_PHONE_LIMITS.minDigits || digits > BOOKING_PHONE_LIMITS.maxDigits) {
    return ja ? "電話番号の形を確認してください（例：+81 90 1234 5678）" : "Check the phone number (for example +81 90 1234 5678)";
  }
  return null;
}

/** 残りが少なくなってから出す。上限の2割（最低10文字）より少なくなったとき。 */
export function charactersLeftNote(length: number, max: number, locale: Locale): string | null {
  const left = max - length;
  if (left > Math.max(10, Math.ceil(max * 0.2))) return null;
  if (left <= 0) return locale === "ja" ? `上限の${max}文字です` : `Limit reached (${max} characters)`;
  return locale === "ja" ? `あと${left}文字` : `${left} ${left === 1 ? "character" : "characters"} left`;
}

/** The control a message belongs to: the form puts the message under it and moves the focus to the first one. */
export type BookingFieldId = "date" | "party" | "name" | "email" | "phone" | "note" | "consent" | `question:${string}`;

export interface BookingFieldProblem {
  readonly field: BookingFieldId;
  readonly message: string;
}

export interface BookingQuestionShape {
  readonly id: string;
  readonly required: boolean;
  readonly inputType: "SHORT_TEXT" | "LONG_TEXT" | "SINGLE_SELECT" | "MULTI_SELECT";
}

export interface BookingInputState {
  readonly dateChosen: boolean;
  readonly adults: number;
  readonly children: number;
  readonly minParty: number;
  /** The most seats this date takes: the offer's maximum party, or the seats left, whichever is fewer. */
  readonly maxParty: number;
  readonly hasChildPrice: boolean;
  readonly childNeedsAdult: boolean;
  readonly name: string;
  readonly email: string;
  /** Optional: empty is fine. */
  readonly phone?: string;
  readonly note: string;
  readonly answers: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly questions: readonly BookingQuestionShape[];
  readonly agreed: boolean;
}

/** The same shape the server accepts (guest-bookings.ts). */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const ANY_CONTROL = /[\u0000-\u001F\u007F]/;

export const questionLimit = (inputType: BookingQuestionShape["inputType"]): number => inputType === "SHORT_TEXT" ? BOOKING_INPUT_LIMITS.shortAnswer : BOOKING_INPUT_LIMITS.longAnswer;

/** 人数の1行。いつも欄の下に出す（押せない理由を、押してから知らせない）。 */
export function partyRuleNote(minParty: number, maxParty: number, hasChildPrice: boolean, childNeedsAdult: boolean, locale: Locale): string {
  if (locale === "ja") {
    const range = minParty === maxParty ? `${minParty}人` : `${minParty}〜${maxParty}人`;
    return `${range}で予約できます。${hasChildPrice && childNeedsAdult ? "子どもは、大人1人以上といっしょに。" : ""}`.trim();
  }
  const range = minParty === maxParty ? `${minParty} ${minParty === 1 ? "guest" : "guests"}` : `${minParty}–${maxParty} guests`;
  return `Book for ${range}.${hasChildPrice && childNeedsAdult ? " Children need at least one adult." : ""}`;
}

function partyProblem(state: BookingInputState, locale: Locale): string | null {
  const { adults, children, minParty, maxParty } = state;
  const ja = locale === "ja";
  if (!Number.isInteger(adults) || !Number.isInteger(children) || adults < 0 || children < 0) return ja ? "人数を確認してください" : "Check the number of guests";
  if (children > 0 && !state.hasChildPrice) return ja ? "この体験は、子どもの料金がありません。大人の人数にしてください" : "This experience has no child price. Count everyone as adults";
  if (children > 0 && state.childNeedsAdult && adults === 0) return ja ? "子どもだけでは参加できません。大人を1人以上にしてください" : "Children can’t come on their own. Add at least one adult";
  const party = adults + children;
  if (party < minParty) return ja ? `${minParty}人以上でご予約ください` : `Book for at least ${minParty} ${minParty === 1 ? "guest" : "guests"}`;
  if (party > maxParty) return ja ? `この日は${maxParty}人までです。人数を減らしてください` : `This date takes up to ${maxParty} ${maxParty === 1 ? "guest" : "guests"}. Reduce the number of guests`;
  return null;
}

/**
 * 足りない・直す欄を、画面の上から順に返す（最初の欄へ focus する）。
 * 日にち → 人数 → お名前 → メール → 電話 → 質問 → メモ → 同意。
 */
export function validateBookingInput(state: BookingInputState, locale: Locale): BookingFieldProblem[] {
  const ja = locale === "ja";
  const problems: BookingFieldProblem[] = [];
  if (!state.dateChosen) problems.push({ field: "date", message: ja ? "日にちを選んでください" : "Choose a date" });
  else {
    const party = partyProblem(state, locale);
    if (party) problems.push({ field: "party", message: party });
  }
  const name = state.name.replace(/\s+/g, " ").trim();
  if (name.length === 0) problems.push({ field: "name", message: ja ? "お名前を入力してください" : "Enter your name" });
  else if (name.length > BOOKING_INPUT_LIMITS.guestName || ANY_CONTROL.test(name)) problems.push({ field: "name", message: ja ? `お名前は${BOOKING_INPUT_LIMITS.guestName}文字までです` : `Your name can be up to ${BOOKING_INPUT_LIMITS.guestName} characters` });
  const email = state.email.trim();
  if (email.length === 0) problems.push({ field: "email", message: ja ? "メールアドレスを入力してください" : "Enter your email address" });
  else if (email.length < 3 || email.length > BOOKING_INPUT_LIMITS.guestEmail || !EMAIL.test(email) || ANY_CONTROL.test(email)) {
    problems.push({ field: "email", message: ja ? "メールアドレスの形を確認してください（例：name@example.com）" : "Check your email address (for example name@example.com)" });
  }
  const phone = phoneProblem(state.phone ?? "", locale);
  if (phone) problems.push({ field: "phone", message: phone });
  for (const question of state.questions) {
    const answer = state.answers[question.id];
    const text = typeof answer === "string" ? answer : "";
    const answered = Array.isArray(answer) ? answer.length > 0 : text.trim().length > 0;
    const limit = questionLimit(question.inputType);
    if (question.required && !answered) problems.push({ field: `question:${question.id}`, message: ja ? "この質問に答えてください" : "Please answer this question" });
    else if ((question.inputType === "SHORT_TEXT" || question.inputType === "LONG_TEXT") && (text.trim().length > limit || CONTROL.test(text))) {
      problems.push({ field: `question:${question.id}`, message: ja ? `回答は${limit}文字までです` : `Answers can be up to ${limit} characters` });
    }
  }
  if (state.note.length > BOOKING_INPUT_LIMITS.note || CONTROL.test(state.note)) problems.push({ field: "note", message: ja ? `メモは${BOOKING_INPUT_LIMITS.note}文字までです` : `The note can be up to ${BOOKING_INPUT_LIMITS.note} characters` });
  if (!state.agreed) problems.push({ field: "consent", message: ja ? "上の条件に同意すると、お進みいただけます" : "Tick the box to agree before you continue" });
  return problems;
}

/** The refusal of the server, as far as it names a field: `INPUT_INVALID` (a field) and `ANSWERS_INVALID` (a question). */
export interface CheckoutFieldError {
  readonly code: string;
  readonly field?: string | null;
  readonly questionId?: string | null;
}

/** The control a server refusal is about, or null when it is about none the guest can fix by editing one (the page then says it once). */
export function fieldOfCheckoutError(error: CheckoutFieldError, questionIds: readonly string[] = []): BookingFieldId | null {
  if (error.code === "ANSWERS_INVALID") return error.questionId && questionIds.includes(error.questionId) ? `question:${error.questionId}` : null;
  if (error.code !== "INPUT_INVALID") return null;
  switch (error.field) {
    case "guestName": return "name";
    case "guestEmail": return "email";
    case "guestPhone": return "phone";
    case "note": return "note";
    case "adultCount": case "childCount": return "party";
    case "occurrenceDate": case "offerId": return "date";
    case "conditionsConsent": return "consent";
    default: return null;
  }
}

/** What the guest reads under the control a refusal named. The limits are said, because they are what usually went wrong. */
export function fieldMessageForCheckoutError(field: BookingFieldId, locale: Locale, questionMax?: number): string {
  const ja = locale === "ja";
  if (field === "name") return ja ? `お名前を確認してください（${BOOKING_INPUT_LIMITS.guestName}文字まで、1行で）` : `Check your name (up to ${BOOKING_INPUT_LIMITS.guestName} characters, on one line)`;
  if (field === "email") return ja ? "メールアドレスを確認してください（例：name@example.com）" : "Check your email address (for example name@example.com)";
  if (field === "phone") return ja ? "電話番号を確認してください（例：+81 90 1234 5678）" : "Check the phone number (for example +81 90 1234 5678)";
  if (field === "note") return ja ? `メモを確認してください（${BOOKING_INPUT_LIMITS.note}文字まで）` : `Check the note (up to ${BOOKING_INPUT_LIMITS.note} characters)`;
  if (field === "party") return ja ? "人数を確認してください" : "Check the number of guests";
  if (field === "date") return ja ? "日にちを選び直してください" : "Choose the date again";
  if (field === "consent") return ja ? "同意にチェックを入れてください" : "Tick the box to agree";
  return ja ? `この質問の回答を確認してください${questionMax ? `（${questionMax}文字まで）` : ""}` : `Check your answer to this question${questionMax ? ` (up to ${questionMax} characters)` : ""}`;
}

/** The element id of a control, so the form can put the message beside it and move the focus. */
export const bookingFieldElementId = (prefix: string, field: BookingFieldId): string => `${prefix}-${field.replace(":", "-")}`;
