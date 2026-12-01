/*
 * 登録画面 (/host/start, Epic #700, #708) のうち、画面に依存しない決まり: 掲載名の初期値、API のエラー code と画面の言葉。
 * ブラウザの部品とサーバーの API の両方が読むので、何も import しない（node:*・store・server-only は置かない）。
 */

export type RegistrationKind = "PERSON" | "BUSINESS";

/** 掲載名（日本語・英語）の長さの上限。store の上限（300）より小さく、画面と API で同じにする。 */
export const REGISTRATION_NAME_MAX = 100;
export const REGISTRATION_EMAIL_MAX = 254;

/**
 * 掲載名の入れ方: 個人のときだけ NIHO の表示名を初期値にし、会社・お店のときは空欄から。ホストが書き換えた値（`edited`）は、
 * 種別を切り替えても消さない。
 */
export function nameAfterKindChange(kind: RegistrationKind, nihoName: string | null, current: { readonly name: string; readonly edited: boolean }): string {
  if (current.edited) return current.name;
  return kind === "PERSON" ? nihoName ?? "" : "";
}

export type RegistrationErrorCode =
  | "INVALID_INPUT"
  | "PUBLIC_NAME_INVALID"
  | "PUBLIC_NAME_RESERVED"
  | "EMAIL_INVALID"
  | "TERMS_REQUIRED"
  /** The host terms were renewed after the screen was opened (#890): read them again. */
  | "TERMS_CHANGED"
  /** The account that registers is not the one the screen showed (it changed after the screen was opened, #890). */
  | "ACCOUNT_CHANGED"
  | "OWNER_LIMIT_REACHED"
  | "ACCOUNT_SUSPENDED"
  | "ALREADY_REGISTERED"
  | "REGISTRATION_EXPIRED"
  | "RATE_LIMITED"
  | "FORBIDDEN"
  | "UNAVAILABLE";

/** Which field of the form a code is about (the message goes under it); the others go above the button. */
export type RegistrationErrorField = "name" | "nameEn" | "email" | "terms";

export interface RegistrationErrorDetails {
  readonly field?: RegistrationErrorField;
  readonly limit?: number;
}

export function registrationErrorMessage(code: RegistrationErrorCode, details: RegistrationErrorDetails = {}): string {
  switch (code) {
    case "PUBLIC_NAME_INVALID": return `名前は 1〜${REGISTRATION_NAME_MAX} 文字で、前後に空白を入れずに入力してください。`;
    case "PUBLIC_NAME_RESERVED": return "この名前は使えません。NIHO や事務局を名乗る名前は載せられません。";
    case "EMAIL_INVALID": return "メールアドレスの形を確かめて、もう一度入力してください。";
    case "TERMS_REQUIRED": return "ホスト規約への同意が必要です。";
    case "TERMS_CHANGED": return "ホスト規約が新しくなりました。画面を読み込み直して、新しい規約を読み、もう一度同意してください。入力はこのタブに残っています。";
    case "ACCOUNT_CHANGED": return "ログインしているアカウントが変わりました。何も登録されていません。画面を読み込み直して、どのアカウントで登録するかを確かめてください。";
    case "OWNER_LIMIT_REACHED": return details.limit === undefined
      ? "このアカウントで登録できるホスト数の上限に達しています。"
      : `登録できるホストは、1 つの NIHO アカウントにつき ${details.limit} つまでです。`;
    case "ACCOUNT_SUSPENDED": return "このアカウントは停止されています。運営にお問い合わせください。";
    case "ALREADY_REGISTERED": return "この NIHO アカウントは、すでにホストに登録されています。ログインして続けてください。";
    case "REGISTRATION_EXPIRED": return "登録の手続きが時間切れになりました（30 分）。ログインし直すと、入力した内容がそのまま戻ります。何も登録されていません。";
    case "RATE_LIMITED": return "確認のメールを続けて送れません。少し時間をおいて、もう一度お試しください。入力はそのまま残っています。";
    case "FORBIDDEN": return "この画面から送られた操作ではないため、受け付けませんでした。画面を開き直してください。";
    case "INVALID_INPUT": return "入力を確かめて、もう一度お試しください。";
    case "UNAVAILABLE": return "いまは登録できません。時間をおいて、もう一度お試しください。入力はそのまま残っています。";
  }
}

/** The API's error codes this screen knows; anything else reads as UNAVAILABLE. */
export function registrationErrorCodeOrNull(value: unknown): RegistrationErrorCode | null {
  const known: readonly string[] = ["INVALID_INPUT", "PUBLIC_NAME_INVALID", "PUBLIC_NAME_RESERVED", "EMAIL_INVALID", "TERMS_REQUIRED", "TERMS_CHANGED", "ACCOUNT_CHANGED", "OWNER_LIMIT_REACHED", "ACCOUNT_SUSPENDED", "ALREADY_REGISTERED", "REGISTRATION_EXPIRED", "RATE_LIMITED", "FORBIDDEN", "UNAVAILABLE"];
  return typeof value === "string" && known.includes(value) ? (value as RegistrationErrorCode) : null;
}

/**
 * 足りないものを、欄の下に名指しで言う（#890）。押せないボタンに「あと何が要るか」を隠さない：押したときに、足りない欄だけにこの文を出し、最初の欄へ移る。
 */
export type RegistrationMissingField = "name" | "email" | "terms";

export const REGISTRATION_MISSING_TEXT: Record<RegistrationMissingField, string> = {
  name: "掲載名を入れてください。",
  email: "連絡用メールアドレスを入れてください。",
  terms: "ホスト規約とプライバシーポリシーへの同意が必要です。",
};

/** 足りない欄を、画面の上から順に。 */
export function missingRegistrationFields(input: { readonly name: string; readonly email: string; readonly agreed: boolean }): RegistrationMissingField[] {
  const missing: RegistrationMissingField[] = [];
  if (input.name.trim() === "") missing.push("name");
  if (input.email.trim() === "") missing.push("email");
  if (!input.agreed) missing.push("terms");
  return missing;
}

/**
 * 入力を、このタブにだけ残す（sessionStorage。URL・ログ・計測・ほかのタブには出さない）。登録の手続きは 30 分で切れるので、切れたあとにログインし直して
 * 戻ったとき、書いたものを書き直さなくてよいようにする。残すのは種別・掲載名・英語の掲載名・連絡用メールだけで、規約への同意は残さない（戻ったら、
 * あらためて同意する）。登録できたら消す。
 */
export const REGISTRATION_DRAFT_KEY = "niho-host-registration-draft";

export interface RegistrationDraft {
  readonly kind: RegistrationKind;
  readonly name: string;
  readonly nameEn: string;
  readonly email: string;
  /** 誰の入力か：画面に出している NIHO アカウントの名前。別のアカウントで続けた人に、前の人の入力を見せない。 */
  readonly account: string;
}

export function serializeRegistrationDraft(draft: RegistrationDraft): string | null {
  if (draft.name.trim() === "" && draft.nameEn.trim() === "" && draft.email.trim() === "") return null;
  return JSON.stringify({ v: 1, k: draft.kind, n: draft.name, e: draft.nameEn, m: draft.email, a: draft.account });
}

/** 残してあった入力。形・長さが違うもの（ほかの版が書いたもの、壊れたもの）と、別のアカウントのものは使わない。 */
export function parseRegistrationDraft(raw: string | null, account: string): RegistrationDraft | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    const { v, k, n, e, m, a } = value as Record<string, unknown>;
    if (v !== 1 || (k !== "PERSON" && k !== "BUSINESS") || typeof n !== "string" || typeof e !== "string" || typeof m !== "string" || typeof a !== "string") return null;
    if (n.length > REGISTRATION_NAME_MAX || e.length > REGISTRATION_NAME_MAX || m.length > REGISTRATION_EMAIL_MAX || a !== account) return null;
    return { kind: k, name: n, nameEn: e, email: m, account: a };
  } catch {
    return null;
  }
}
