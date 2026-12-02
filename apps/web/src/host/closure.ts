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
  closeSoon: "準備中です。",
  account: "アカウントを消すときは、事務局へ連絡してください。",
} as const;
