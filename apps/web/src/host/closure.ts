import type { ProviderClosureBlocker, ProviderClosureBlockerKind } from "@niho-experience/experience-store";
import { HOST_BOOKINGS_PATH, HOST_MESSAGES_PATH, HOST_SALES_PATH, withProvider } from "@/lib/host/routes";

/*
 * 閉じる前に片付けるもの (#942): the words and the way to each, for what `closureBlockers` found. No server code, so the account screen's
 * client parts can read it. Where only the NIHO office can settle a thing, the row says so and offers the contact instead of a screen.
 */

type BlockerCopy = Readonly<{
  label: string;
  /** Where the host settles it; null when it settles itself or only the office can. */
  path: string | null;
  /** Only the NIHO office can settle it: the row offers 「NIHOに問い合わせ」. */
  office?: boolean;
  /** It settles itself after a while (a hold lapses, a mail goes out). */
  waits?: boolean;
}>;

const COPY: Record<ProviderClosureBlockerKind, BlockerCopy> = {
  UPCOMING_BOOKINGS: { label: "これからの予約", path: HOST_BOOKINGS_PATH },
  HOLDS: { label: "支払いの途中の予約", path: null, waits: true },
  APPROVALS: { label: "承認待ちの申込", path: null, office: true },
  PAYMENT_REVIEWS: { label: "支払いの確認中の予約", path: null, office: true },
  CANCELLATION_REQUESTS: { label: "取消の依頼", path: HOST_BOOKINGS_PATH },
  REFUNDS: { label: "返金の途中", path: HOST_SALES_PATH },
  DISPUTES: { label: "異議申立て", path: null, office: true },
  PAYOUTS: { label: "精算の済んでいない売上", path: HOST_SALES_PATH },
  PARTNER_RESERVATIONS: { label: "パートナーサイトの予約", path: HOST_BOOKINGS_PATH },
  OFFICE: { label: "事務局が担当する回", path: null, office: true },
  MESSAGES: { label: "返事を待つメッセージ", path: HOST_MESSAGES_PATH },
  QUEUED: { label: "送信待ちのお知らせ", path: null, waits: true },
};

export interface ClosureBlockerRow {
  readonly kind: ProviderClosureBlockerKind;
  readonly label: string;
  readonly count: number;
  readonly href: string | null;
  readonly office: boolean;
  readonly waits: boolean;
}

export function closureBlockerRows(providerId: string, blockers: readonly ProviderClosureBlocker[]): readonly ClosureBlockerRow[] {
  return blockers.map(({ kind, count }) => {
    const copy = COPY[kind];
    return { kind, label: copy.label, count, href: copy.path ? withProvider(copy.path, providerId) : null, office: copy.office === true, waits: copy.waits === true };
  });
}

/** What the account screen knows about closing one host: the check, or that it could not be read (shown as "not yet"). */
export type HostClosureView =
  | { readonly status: "live"; readonly blockers: readonly ProviderClosureBlocker[] }
  | { readonly status: "error" };

/** Leaving and closing, as the account screen shows them (#942). */
export const LEAVE_TEXT = {
  title: "やめたいとき",
  leave: "抜ける",
  leaveTitle: (name: string) => `${name}から抜けますか？`,
  leaveLead: "このホストのメンバーから外れます。",
  leaveBody: "取り消せません。もう一度入るには、オーナーの招待が要ります。",
  leaveStops: "このホストの画面・予約・メッセージ・通知",
  leaveHides: "このホストでの、あなたのプロフィール",
  leaveKeeps: "これまでの予約・メッセージ・記事の記録",
  leaveFailed: "抜けられませんでした。時間をおいて、もう一度お試しください。",
  ownerCannotLeave: "オーナーは抜けられません。閉じるか、事務局へご相談ください。",
  beforeClose: "閉じる前に",
  nothingLeft: "片付けるものはありません。",
  checkFailed: "確かめられませんでした。時間をおいて、もう一度開いてください。",
  waits: "しばらくすると片付きます",
  closeSummary: "閉じると、ページと受付を止め、紹介文・写真・メンバーを外します。予約と精算の記録は残ります。閉じたホストは元に戻せません。",
  close: "ホストを閉じる",
  closeAfterClearing: "上の一覧が片付くと、閉じられます。",
  closeTitle: (name: string) => `${name}を閉じますか？`,
  closeLead: "閉じると、次のようになります。",
  closeStops: "体験のページと予約の受付（パートナーサイトの枠も）、メンバーのプロフィールとこのホストの記事の公開、カレンダーの連携、通知",
  closeErases: "紹介文・写真・街の人の掲載、メンバーと招待、受取口座の利用の同意、販売者の表示の代表者・住所・電話・メール・外部URL",
  closeKeeps: "これまでの予約・売上・精算の記録。ホスト画面からは見られなくなります。売上の記録が必要なら、閉じる前に保存してください。販売者の表示は、過去の予約のお客さまのために写しを残します。閉じたあとに届いた返金や異議申立ては、事務局が扱います。",
  closeBody: "取り消せません。閉じたホストは元に戻せず、もう一度始めるときは新しく登録します。",
  closeNameLabel: (name: string) => `確かめのため、ホストの名前「${name}」を入力してください。`,
  closeConfirm: "閉じる",
  closeBlocked: "片付けるものが残っていました。画面を開き直して、一覧を確かめてください。",
  closeNameMismatch: "ホストの名前が違います。",
  closeFailed: "閉じられませんでした。時間をおいて、もう一度お試しください。",
  closed: "ホストを閉じました。",
} as const;

/** アカウントを消す (#942, the third part), as the account screen and its dialog say it. */
export const DELETE_TEXT = {
  title: "アカウント",
  lead: "アカウントを消すと、NIHO アカウントでこのホスト画面に入れなくなり、名前・メールアドレスなどの連絡先を消します。",
  ownerFirst: (names: string) => `先に、オーナーのホスト（${names}）を閉じてください。閉じると、アカウントを消せます。`,
  button: "アカウントを消す",
  dialogTitle: "アカウントを消しますか？",
  dialogLead: "消すと、次のようになります。",
  stops: "ログイン（NIHO アカウントで入れなくなります）、通知、あなたが書いた記事の公開",
  erases: "メールアドレス、通知とプッシュの宛先、すべてのホストでのあなたのプロフィール（名前・紹介・写真）、記事の著者の欄（名前・肩書き・紹介）、ほかのホストのメンバー",
  keeps: "予約・売上・精算・同意の記録と、公開した版の記録。販売者の表示の写し、予約の記録の販売者名、記事の公開版、あなたあてのメッセージの記録には、そのときの名前・連絡先が残ります。NIHO アカウントの識別番号は、監査のための記録にだけ残ります。そのほかの記録は、アカウントの番号だけで残ります。",
  body: "取り消せません。同じ NIHO アカウントでまた登録すると、新しいアカウントになります。",
  phrase: "アカウントを消す",
  confirmLabel: "確かめのため「アカウントを消す」と入力してください。",
  confirm: "消す",
  blocked: "オーナーのホストが残っていました。画面を開き直して、確かめてください。",
  failed: "消せませんでした。時間をおいて、もう一度お試しください。",
  office: "アカウントを消すときは、事務局へ連絡してください。",
} as const;

/**
 * The typed name matches the host's when they read the same: width and composed forms folded (NFKC), spaces at either end and runs of
 * spaces ignored. The server checks again with this very function; the button waits for it on the screen.
 */
export function sameHostName(typed: string, name: string): boolean {
  const fold = (value: string) => value.normalize("NFKC").trim().replace(/\s+/g, " ");
  return fold(name).length > 0 && fold(typed) === fold(name);
}
