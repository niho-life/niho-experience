import type { ConnectedAccountProblem } from "@niho-experience/experience-payments";
import type { HostPayoutLoad } from "./payout";
import type { StatusLabel } from "./status";
import type { PaymentReadinessReason } from "./types";

/*
 * 設定 › 受取口座 with Experience host accounts (ADR 0003 slice 3, docs/host-accounts.md): the provider's registered Stripe
 * account as Stripe reports it, and the OWNER's consent to receive the provider's Experience sales in it. Plain data
 * and wording (no server code), shared by 設定, 売上 and the consent route.
 */

/** What the console learnt about the payout account with an Experience host account. */
export type ExperiencePayoutLoad =
  | { readonly status: "not-owner" }
  /** Admin/ops have not registered the provider's seller and account yet. */
  | { readonly status: "setup-required" }
  | { readonly status: "error" }
  /**
   * The provider has no Direct charge seller and registers its own payout account (Epic #700 stage 3a, #710, docs/host-payouts.md).
   * `unknown`: Stripe could not be read now and no earlier state is kept.
   */
  | { readonly status: "connect"; readonly payout: ConnectPayoutState | null; readonly direct: DirectPayoutSection | null }
  | {
    readonly status: "owner";
    readonly providerName: string;
    readonly accountLast4: string;
    /** `unknown`: Stripe could not be asked now. `unreachable`: Stripe does not show the account to this platform. */
    readonly stripe: "ready" | "not_ready" | "unreachable" | "unknown";
    readonly problems: readonly ConnectedAccountProblem[];
    /** `unknown` when it could not be read now (the forms are not shown then). */
    readonly consent:
      | { readonly state: "current"; readonly consentedAtUtc: string }
      | { readonly state: "outdated" | "none" | "unknown" };
    /** The version the OWNER agrees to now; empty while none is configured (the consent cannot be given then). */
    readonly consentVersion: string;
    /**
     * 代理受領の送金を受ける Express の受取口座 (3b): shown while the host has a row or has agreed to agent sales, even after it has its own
     * Stripe account (3c-1). Absent: nothing to show.
     */
    readonly payout?: ConnectPayoutState;
    /** The registered account is the host's OWN full-dashboard Stripe account (3c-1): 「Stripe で見る」 opens its dashboard. */
    readonly standard?: boolean;
    /**
     * With a current consent: what its withdrawal would stop (#868), so the confirmation can say what will happen: how many in all (`total`, counted
     * over every listing it stops) and the first few by name (`listings`, not all of them). `unknown`: it could not be read; the confirmation
     * then says that the listings sold in this account stop, without a number.
     */
    readonly withdrawal?: { readonly total: number; readonly listings: readonly { readonly id: string; readonly title: string }[] } | "unknown";
  };

/**
 * The host's own Stripe account's block in 設定 › 受取口座 (Epic #700 stage 3c-1, #726): its state, and, at READY, what the consent form
 * needs (the account's last 4, the version, the host's name) and whether the public seller disclosure (特定商取引法の表示) exists to sell under.
 */
export interface DirectPayoutSection {
  readonly state: ConnectPayoutState;
  readonly providerName: string;
  readonly accountLast4: string | null;
  readonly consentVersion: string;
  readonly disclosure: "ready" | "missing";
}

/** 設定 › 受取口座 for a host that registers its own account: `NOT_STARTED` before the first press, then what Stripe says. */
export type ConnectPayoutState = "NOT_STARTED" | "IN_PROGRESS" | "VERIFYING" | "ACTION_REQUIRED" | "REJECTED" | "READY" | "unknown";

/** The pill, the sentence and the button of each state (docs/host-payouts.md「状態」). `action`: the button posts to onboarding or opens Stripe's dashboard. */
export const CONNECT_PAYOUT_STATES: Readonly<Record<ConnectPayoutState, { readonly pill: StatusLabel; readonly line: string; readonly action: { readonly kind: "onboard" | "dashboard"; readonly label: string } | null }>> = {
  NOT_STARTED: { pill: { label: "未登録", tone: "wait" }, line: "売上を受け取る口座は、まだ登録されていません。", action: { kind: "onboard", label: "受取口座を登録する" } },
  IN_PROGRESS: { pill: { label: "入力の途中", tone: "wait" }, line: "Stripe での入力が、まだ終わっていません。", action: { kind: "onboard", label: "Stripe で続きを入力する" } },
  VERIFYING: { pill: { label: "確認中", tone: "wait" }, line: "Stripe で確認中です。", action: null },
  ACTION_REQUIRED: { pill: { label: "追加の情報が必要", tone: "wait" }, line: "Stripe で、追加の情報の入力が必要です。", action: { kind: "onboard", label: "Stripe で入力する" } },
  REJECTED: { pill: { label: "使えません", tone: "stop" }, line: "この口座は使えません。NIHOにお問い合わせください。", action: null },
  // 3b が入るまでは、売上を受け取れるとは書かない。銀行口座の末尾は出さない。
  READY: { pill: { label: "登録済み", tone: "ok" }, line: "売上を受け取れます。", action: { kind: "dashboard", label: "Stripe で見る" } },
  unknown: { pill: { label: "確認が必要", tone: "wait" }, line: "Stripe から口座の状態を読み込めませんでした。時間をおいて、ページを読み込み直してください。", action: null },
};

/**
 * The host's own Stripe account (独立 10%): one sentence and one button per state. At READY the button is the consent form (the panel
 * draws it) or, with no seller disclosure yet, the link to 販売者表示.
 */
export const DIRECT_PAYOUT_STATES: Readonly<Record<ConnectPayoutState, { readonly pill: StatusLabel; readonly line: string; readonly action: { readonly kind: "onboard"; readonly label: string } | null }>> = {
  NOT_STARTED: { pill: { label: "未登録", tone: "wait" }, line: "自分の Stripe アカウントを作って、代金を直接受け取って販売します。", action: { kind: "onboard", label: "自分の Stripe アカウントで販売する" } },
  IN_PROGRESS: { pill: { label: "入力の途中", tone: "wait" }, line: CONNECT_PAYOUT_STATES.IN_PROGRESS.line, action: { kind: "onboard", label: "Stripe で続きを入力する" } },
  VERIFYING: { pill: CONNECT_PAYOUT_STATES.VERIFYING.pill, line: CONNECT_PAYOUT_STATES.VERIFYING.line, action: null },
  ACTION_REQUIRED: { pill: CONNECT_PAYOUT_STATES.ACTION_REQUIRED.pill, line: CONNECT_PAYOUT_STATES.ACTION_REQUIRED.line, action: { kind: "onboard", label: "Stripe で入力する" } },
  REJECTED: { pill: CONNECT_PAYOUT_STATES.REJECTED.pill, line: CONNECT_PAYOUT_STATES.REJECTED.line, action: null },
  READY: { pill: { label: "同意が必要", tone: "wait" }, line: "Stripe の準備ができました。同意すると、この口座で販売できます。", action: null },
  unknown: { pill: CONNECT_PAYOUT_STATES.unknown.pill, line: CONNECT_PAYOUT_STATES.unknown.line, action: null },
};

/** Stripe's reasons in plain words, in the order they are listed. */
export const PAYOUT_ACCOUNT_PROBLEM_TEXT: Readonly<Record<ConnectedAccountProblem, string>> = {
  DETAILS_NOT_SUBMITTED: "Stripe への登録情報（販売者情報・本人確認・振込先の銀行口座）に、まだ入力されていないものがあります。",
  CHARGES_DISABLED: "Stripe で、決済の受け付けが止まっています。",
  PAYOUTS_DISABLED: "Stripe で、銀行口座への入金が止まっています。",
  NOT_JAPAN: "口座の国が日本ではありません。この販売で使えるのは日本の口座だけです。",
  NOT_JPY: "口座の通貨が日本円ではありません。この販売で使えるのは日本円の口座だけです。",
};

export const PAYOUT_ACCOUNT_TEXT = {
  ready: "売上を受け取る準備ができています。",
  unreachable: "Stripe でこの口座を確認できません（この販売の仕組みにつながっていない口座です）。NIHOにお問い合わせください。",
  unknown: "Stripe から口座の状態を読み込めませんでした。時間をおいて、ページを読み込み直してください。",
  setupRequired: "受取口座がまだ登録されていません。NIHOが、ホストと受取口座を確認して登録します。お問い合わせください。",
  ownerOnly: "受取口座はオーナーが確認できます",
  unreadable: "受取口座を読み込めませんでした。時間をおいて、ページを読み込み直してください。",
  consentCurrent: "この口座で売上を受け取ることに同意しています。",
  consentNone: "この口座で売上を受け取ることへの同意が、まだありません。同意すると、この口座で予約を受け付けられます。体験のページの公開に、受取口座は要りません。",
  consentOutdated: "同意の内容が変わりました。新しい内容を確認して、もう一度同意してください。それまで、予約の受付の開始と再開はできません。",
  consentUnavailable: "同意の受付は準備中です。",
  recentSignIn: "同意と取り消しには、30 分以内のログインが必要です。古いときは、ログインし直してから戻ります。",
  recentSignInConnect: "登録には、30 分以内のログインが必要です。古いときは、ログインし直してから戻ります。",
  directDisclosureFirst: "同意の前に、特定商取引法に基づく表記（販売者表示）を保存してください。",
  withdrawWarning: "取り消すと、この口座で売上を受け取る公開中の体験は止まり、新しい公開と販売はできなくなります。サポート 15%（NIHO が代金を受け取る）の体験は止まりません。すでに入った予約はそのままです。",
} as const;

/** At most this many names are written out in the confirmation of a withdrawal; the rest are counted. */
export const PAYOUT_WITHDRAWAL_NAMES_SHOWN = 8;

/**
 * The confirmation of 「同意を取り消す」 (#868): what the withdrawal stops, by count and name, before the button does anything. The button says
 * how many it stops. `unknown` (the listings could not be read) still says that the listings sold in this account stop.
 */
export function payoutWithdrawalConfirmation(withdrawal: NonNullable<Extract<ExperiencePayoutLoad, { status: "owner" }>["withdrawal"]>): {
  readonly title: string;
  readonly summary: string;
  readonly names: readonly string[];
  readonly more: number;
  readonly confirmLabel: string;
} {
  const title = "同意を取り消しますか？";
  if (withdrawal === "unknown") {
    return { title, summary: "この口座で売っている公開中の体験が止まります（体験の数と名前は読み込めませんでした）。", names: [], more: 0, confirmLabel: "同意を取り消して体験を止める" };
  }
  // The number is the total the withdrawal stops, never the number of names that came with it.
  const count = withdrawal.total;
  if (count === 0) {
    return { title, summary: "いま止まる体験はありません。同意を取り消すと、新しい公開と販売はできなくなります。", names: [], more: 0, confirmLabel: "同意を取り消す" };
  }
  const names = withdrawal.listings.slice(0, PAYOUT_WITHDRAWAL_NAMES_SHOWN).map((listing) => listing.title.trim() || "題名のない体験");
  return {
    title,
    summary: `この口座で売っている公開中の体験 ${count} 件が止まります。`,
    names,
    more: Math.max(0, count - names.length),
    confirmLabel: `同意を取り消して ${count} 件を止める`,
  };
}

/**
 * The consent the OWNER gives, at the configured version (EXPERIENCE_PAYOUT_ACCOUNT_CONSENT_VERSION). Draft wording in
 * docs/host-accounts.md, waiting for the owner's approval; a change of this text needs a new version.
 */
export function payoutAccountConsentText(input: { readonly providerName: string; readonly accountLast4: string }): string {
  const name = input.providerName.trim() || "このホスト";
  return `${name}が NIHO Travel で販売する体験の売上は、Stripe の口座（末尾 ${input.accountLast4}）で受け取ります。`
    + "売上からは、販売条件に示す Stripe の決済手数料と NIHO の手数料が差し引かれます。"
    + "この同意を取り消すと、公開中の体験は止まり、新しい公開と販売はできなくなります。";
}

/** The pill beside 受取口座. */
export function experiencePayoutStatus(load: ExperiencePayoutLoad): StatusLabel | null {
  if (load.status === "connect") return load.payout !== null ? CONNECT_PAYOUT_STATES[load.payout].pill : load.direct ? DIRECT_PAYOUT_STATES[load.direct.state].pill : { label: "未登録", tone: "wait" };
  if (load.status === "setup-required") return { label: "未登録", tone: "wait" };
  if (load.status !== "owner") return null;
  if (load.stripe !== "ready") return { label: "確認が必要", tone: "wait" };
  return load.consent.state === "current" ? { label: "準備済み", tone: "ok" } : { label: "同意が必要", tone: "wait" };
}

/** What Stripe says of the account, one sentence each. */
export function experiencePayoutLines(load: Extract<ExperiencePayoutLoad, { status: "owner" }>): readonly string[] {
  if (load.stripe === "ready") return [PAYOUT_ACCOUNT_TEXT.ready];
  if (load.stripe === "unreachable") return [PAYOUT_ACCOUNT_TEXT.unreachable];
  if (load.stripe === "unknown") return [PAYOUT_ACCOUNT_TEXT.unknown];
  return (Object.keys(PAYOUT_ACCOUNT_PROBLEM_TEXT) as ConnectedAccountProblem[])
    .filter((problem) => load.problems.includes(problem))
    .map((problem) => PAYOUT_ACCOUNT_PROBLEM_TEXT[problem]);
}

/** Stripe's answer as the older readiness reasons, for 売上's note and 設定's review row. */
function reasonOf(load: Extract<ExperiencePayoutLoad, { status: "owner" }>): PaymentReadinessReason | null {
  if (load.stripe === "ready") return "READY";
  if (load.stripe === "unknown") return null;
  if (load.stripe === "unreachable") return "RESTRICTED";
  if (load.problems.includes("DETAILS_NOT_SUBMITTED")) return "VERIFICATION_REQUIRED";
  if (load.problems.includes("CHARGES_DISABLED")) return "CHARGES_DISABLED";
  if (load.problems.includes("PAYOUTS_DISABLED")) return "PAYOUTS_DISABLED";
  return "RESTRICTED";
}

/** The same account as the console's other payout panels and notes read it (売上's note, 設定's review row). */
export function hostPayoutLoadOf(load: ExperiencePayoutLoad): HostPayoutLoad {
  if (load.status === "not-owner") return { status: "not-owner" };
  // A host that registers its own account has no Direct charge seller yet: the other panels read it as not connected, as before.
  if (load.status === "setup-required" || load.status === "connect") return { status: "owner", payout: { reason: "NOT_CONNECTED", sharedFrom: null, candidates: [], reuseConsent: null } };
  if (load.status === "error") return { status: "error" };
  const reason = reasonOf(load);
  return reason === null ? { status: "error" } : { status: "owner", payout: { reason, sharedFrom: null, candidates: [], reuseConsent: null } };
}

/** `?payout=` after the consent form: what happened, said near the form. */
export const PAYOUT_CONSENT_OUTCOMES = {
  consented: { tone: "success", message: "同意を記録しました。" },
  withdrawn: { tone: "success", message: "同意を取り消しました。公開中だった体験は止めました。" },
  unchecked: { tone: "error", message: "同意の内容を確認して、チェックを入れてから押してください。" },
  changed: { tone: "error", message: "受取口座または同意の内容が変わりました。表示し直した内容を確認してください。" },
  forbidden: { tone: "error", message: "この操作は、ホストのオーナーだけができます。" },
  unavailable: { tone: "error", message: "記録できませんでした。時間をおいて、もう一度お試しください。" },
  // 受取口座の登録 (#710)
  connectForbidden: { tone: "error", message: "受取口座の登録は、ホストのオーナーだけができます。" },
  connectSeller: { tone: "error", message: "このホストの口座は、NIHOが登録しています。" },
  connectUnavailable: { tone: "error", message: "Stripe につながりませんでした。時間をおいて、もう一度お試しください。" },
  connectReview: { tone: "error", message: "口座の作成の途中で止まっています。NIHOにお問い合わせください。" },
  connectNotStarted: { tone: "error", message: "受取口座の登録を、もう一度はじめからお試しください。" },
  // 自分の Stripe アカウント (#726)
  directRegistered: { tone: "success", message: "同意を記録しました。この口座で販売できます。" },
  directForbidden: { tone: "error", message: "自分の Stripe アカウントの登録は、ホストのオーナーだけができます。" },
  directSeller: { tone: "error", message: "このホストには、すでに販売者の登録があります。" },
  directUnavailable: { tone: "error", message: "Stripe につながりませんでした。時間をおいて、もう一度お試しください。" },
  directReview: { tone: "error", message: "アカウントの作成の途中で止まっています。NIHOにお問い合わせください。" },
  directNotStarted: { tone: "error", message: "登録を、もう一度はじめからお試しください。" },
  directNotReady: { tone: "error", message: "Stripe の準備が、まだ終わっていません。終わってから、もう一度お試しください。" },
  directDisclosure: { tone: "error", message: "先に、特定商取引法に基づく表記（販売者表示）を保存してください。" },
  directProfile: { tone: "error", message: "ホストの公開名を先に設定してください。" },
  directChanged: { tone: "error", message: "口座または同意の内容が変わりました。表示し直した内容を確認してください。" },
  directUnchecked: { tone: "error", message: "同意の内容を確認して、チェックを入れてから押してください。" },
} as const satisfies Record<string, { tone: "success" | "error"; message: string }>;

export type PayoutConsentOutcome = keyof typeof PAYOUT_CONSENT_OUTCOMES;

export function payoutConsentOutcomeOrNull(value: unknown): PayoutConsentOutcome | null {
  return typeof value === "string" && Object.hasOwn(PAYOUT_CONSENT_OUTCOMES, value) ? value as PayoutConsentOutcome : null;
}
