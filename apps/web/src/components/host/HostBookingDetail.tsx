"use client";

import Link from "next/link";
import { useId, useState, type ReactNode } from "react";
import {
  bookingActions,
  bookingRequestRows,
  bookingStateRows,
  bookingStatusLabel,
  bookingWhen,
  respondByLabel,
  shortDateTime,
  siteFeeBreakdown,
  type BookingCancellation,
  type BookingRow,
  type SiteFeeBreakdown,
} from "@/host/bookings";
import { monthDayJa, yen } from "@/host/format";
import {
  asksToContact,
  SITE_BOOKING_PAYMENT_REVIEW_TEXT,
  SITE_BOOKING_REQUESTED_TEXT,
  SITE_BOOKING_SUPPORT_HANDLES_TEXT,
  SITE_BOOKING_SUPPORT_TEXT,
  SITE_CONTACT_ASK,
  siteCancellationLines,
} from "@/host/site-bookings";
import { ASSIGNMENT_ROLE } from "@/host/assignments";
import { translationOffered } from "@/host/translate";
import type { HostBooking } from "@/host/types";
import { BookingCancelDialog, BookingDecisionDialog } from "./HostBookingDialogs";
import { SiteBookingCancelDialog, SiteCancelResultUnknown, type SiteCancelChoice } from "./HostSiteCancelDialogs";
import { guestWords } from "@/host/session";
import { hostActionClass } from "./host-ui";
import { HostContactLink } from "./HostContactLink";
import { HostIcon } from "./HostIcon";
import { HostBookingSupportPanel } from "./HostBookingSupportPanel";
import { HostTranslatePanel } from "./HostTranslatePanel";
import { StatusPill } from "./ui";
import { FeeSummaryPanel } from "@/components/FeeSummaryPanel";
import { BookingChange } from "@/components/BookingChange";

/** One part of the booking (申込内容, 状態, 時系列) under a hairline. */
function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="mt-8 border-t border-line pt-6">
      <h3 id={id} className="text-heading mb-2 font-sans text-ink">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** Label + value, a line between the rows (host-airy-v1 `BookingDetail`). */
function Rows({ rows }: { rows: readonly BookingRow[] }) {
  return (
    <dl>
      {rows.map((row) => (
        <div key={row.label} className="text-body grid grid-cols-[88px_minmax(0,1fr)] items-baseline gap-3 border-b border-line py-3 last:border-b-0">
          <dt className="text-meta text-muted">{row.label}</dt>
          {"answers" in row ? (
            <dd className="min-w-0">
              <ul className="flex flex-col gap-1.5">
                {row.answers.map((answer, index) => (
                  <li key={index} className="[overflow-wrap:anywhere]">
                    <span className="text-meta block text-muted">{answer.question}</span>
                    <span className="block">{answer.answer}</span>
                  </li>
                ))}
              </ul>
            </dd>
          ) : (
            <dd className={`min-w-0 [overflow-wrap:anywhere] ${row.multiline ? "whitespace-pre-wrap" : ""}`}>{row.value}</dd>
          )}
        </div>
      ))}
    </dl>
  );
}

/**
 * 申込時のメモと回答 (#838): what the guest wrote when booking, at the top of the booking, in full and in their words. 食べものや
 * アレルギーは、ここにしか書かれない (host-airy-v1 README 4), so nothing folds it and 申込内容 below does not repeat it.
 */
function GuestWords({ booking }: { booking: HostBooking }) {
  const id = useId();
  const { note, answers } = guestWords(booking);
  if (!note && answers.length === 0) return null;
  return (
    <section aria-labelledby={id} className="mt-6 rounded-2xl bg-warn-pale px-5 py-4">
      <h3 id={id} className="text-heading text-warn">{answers.length ? "申込時のメモと回答" : "申込時のメモ"}</h3>
      <div lang={booking.language} className="text-body mt-2 grid gap-3 text-ink">
        {note ? <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{note}</p> : null}
        {answers.map((answer, index) => (
          <p key={index} className="[overflow-wrap:anywhere]">
            <span className="text-meta block text-warn">{answer.question}</span>
            <span className="block whitespace-pre-wrap">{answer.answer}</span>
          </p>
        ))}
      </div>
    </section>
  );
}

const WAIT_LINE = "text-label mb-3 text-warn";
/** The irreversible entries (取消・返金): a danger outline, opened to a dialog that asks first. */
const DANGER_ENTRY = "text-action inline-flex h-11 shrink-0 items-center justify-center whitespace-nowrap rounded-full border border-danger bg-canvas px-5 text-danger transition-colors hover:bg-danger-pale disabled:opacity-55";

/** The guest's mail server refused the address (#375): the booking's emails are not sent, so the host is told to reach the guest another way. */
export const GUEST_EMAIL_UNDELIVERABLE_NOTE =
  `予約者のメールアドレスにメールが届かない状態です。この予約者へのメールは送られていません。必要な連絡は、予約者の電話番号（ある場合）など別の方法で行うか、${SITE_CONTACT_ASK}。`;

/** Label and amount, the fee panel's rows (FeeSummaryPanel's look). */
function AmountRows({ rows }: { rows: readonly (readonly [label: string, value: string])[] }) {
  return (
    <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1.5">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="min-w-0 text-ink">{label}</dt>
          <dd className="text-meta text-right tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * 料金・精算状況 of a booking made on this site (#285): read from the experience DB's snapshot, so nothing is
 * fetched or left to confirm. What it was at booking, then (once refunded) what the refunds changed.
 */
function SiteFeePanel({ fee }: { fee: SiteFeeBreakdown }) {
  const headingId = useId();
  const refunded = fee.refundedYen > 0 || fee.refundPendingYen > 0;
  const after: [string, string][] = [];
  if (fee.refundedYen > 0) after.push(["予約者への返金（完了）", yen(fee.refundedYen)]);
  if (fee.refundPendingYen > 0) after.push(["予約者への返金（処理中）", yen(fee.refundPendingYen)]);
  if (fee.refundedYen > 0) {
    after.push([`NIHO の手数料の返還${fee.feeEstimated ? "（概算）" : ""}`, yen(fee.feeReturnedYen)]);
    after.push(["返金後の受取額", yen(fee.netPayoutYen)]);
  }
  return (
    <section aria-labelledby={headingId} className="text-body mt-8 border-t border-line pt-6">
      <h3 id={headingId} className="text-heading mb-2 font-sans text-ink">
        料金・精算状況
      </h3>
      <div className="rounded-2xl bg-sand p-4">
        <p className="mb-2 flex flex-wrap items-center gap-x-2">
          <strong>受付時 サポート{fee.supportEnabled ? "ON" : "OFF"}</strong>
          <span>{fee.percent}%（決済費用込み）</span>
        </p>
        <AmountRows rows={[["予約者の支払い", fee.totalYen === 0 ? "無料" : yen(fee.totalYen)], ["NIHO の手数料", yen(fee.feeYen)], ["受取額", yen(fee.payoutYen)]]} />
        <p className="mt-2 text-meta text-muted">通訳・お手伝いの人件費は含みません。必要な場合はホストから担当者へ直接支払います。</p>
      </div>
      {refunded ? (
        <div className="mt-3">
          <AmountRows rows={after} />
          {fee.refundPendingYen > 0 ? <p className="mt-2 text-meta text-muted">処理中の返金が終わると、手数料の返還と受取額が変わります。</p> : null}
          {fee.feeEstimated ? <p className="mt-2 text-meta text-muted">一部返金の手数料の返還は、Stripe の計算と ¥1 ずれることがあります。</p> : null}
        </div>
      ) : null}
    </section>
  );
}

/** メッセージ: the booking's thread (#106), with its last message, or the way to start one. */
export interface BookingConversationLink {
  /** /host/messages?thread=… (or ?booking=… to start one). */
  href: string;
  /** The last message in one line and when it was written; null before anyone wrote. */
  last: { text: string; at: string } | null;
  /** This site's booking (#285 slice 6b): its last message is not read here, so nothing says whether anyone wrote. */
  lastUnknown?: boolean;
}

/** メッセージ: the way into the booking's thread, at the top (the thread itself is read and written in メッセージ). */
function ConversationSection({ conversation, leaf }: { conversation: BookingConversationLink; leaf: boolean }) {
  const id = useId();
  const { last } = conversation;
  const link = hostActionClass(leaf ? "primary" : "outline");
  return (
    <section aria-labelledby={id} className="mt-6">
      <h3 id={id} className="text-heading sr-only">メッセージ</h3>
      {conversation.lastUnknown ? (
        <Link href={conversation.href} className={`${link} w-full`}>メッセージを開く</Link>
      ) : (
        <>
          {last ? (
            <p className="text-body mb-3 flex items-baseline gap-2.5">
              <span className="min-w-0 flex-1 truncate">{last.text}</span>
              <time dateTime={`${last.at}+09:00`} className="text-meta shrink-0 tabular-nums text-muted">
                {shortDateTime(last.at)}
              </time>
            </p>
          ) : (
            <p className="text-body mb-3 text-muted">まだやりとりはありません。</p>
          )}
          <Link href={conversation.href} className={`${link} w-full`}>{last ? "やりとりを開く" : "メッセージを送る"}</Link>
        </>
      )}
    </section>
  );
}

export interface HostBookingDetailProps {
  booking: HostBooking;
  experienceTitle: string;
  today: string;
  /** The name's id: the page moves focus there after an action. */
  headingId: string;
  /** What the last action did (role=status); empty until then. */
  notice: string;
  /** The action did not happen (a cancellation the store did not carry out): the notice is a caution (role=alert), not a success. */
  noticeWarn?: boolean;
  /** The booking's thread, or the way to start one; null when the guest cannot be written to (お断り・期限切れ). */
  conversation: BookingConversationLink | null;
  providerId: string;
  supportPreview: boolean;
  supportHistoryEnabled: boolean;
  feeSummaryEnabled: boolean;
  /** 通訳を始める (#181): whether the translate BFF is open (the mock always is). */
  translateEnabled: boolean;
  translateRequiresOpenConsole?: boolean;
  /** Dedicated Host OWNER change BFF for exact INDEPENDENT_10 bookings. */
  bookingChangeEndpoint?: string;
  /** この回's address, for the line that says where the guest's phone for the day is (#885). Absent where there is no such screen for the booking. */
  sessionLink?: string;
  /** 担当 (#535): who is on this booking's occurrence and its history; absent when it has none (not a NIHO-managed request, or the flag is off). */
  assignment?: ReactNode;
  onApprove: () => void;
  onDecline: () => void;
  onCancel: (cancellation: BookingCancellation) => void;
  /** A booking made on this site (#285 slice 7): 取り消して全額を返金する, sent by the page. Absent where it cannot be sent (mock mode). */
  onSiteCancel?: (choice: SiteCancelChoice) => void;
  /** While the page sends it, and what failed. */
  siteCancel?: { busy: boolean; error: string | null };
  /** The cancellation was sent and its result is not known (#865): it is not offered again; the host reads the state first. */
  siteCancelUnknown?: boolean;
}

/**
 * One booking (mock v2 `bookingDetail`): the guest and the state, 申込内容, 状態, what the
 * host can do now, メッセージ (the way into its thread) and 時系列. 承認・お断り・取消 are
 * asked in a dialog first. A booking made on this site (`booking.site`, #285 slices 8 and 7) can
 * be cancelled (paid bookings are refunded in full; anything else through NIHO support); a cancelled one says who
 * cancelled, why and where its refund is, and its 料金・精算状況 comes from the experience DB
 * (SiteFeePanel). NIHO's support and fee panels, which know NIHO's bookings only, are left out.
 */
export function HostBookingDetail({ booking, experienceTitle, today, headingId, notice, noticeWarn = false, conversation, sessionLink, providerId, supportPreview, supportHistoryEnabled, feeSummaryEnabled, translateEnabled, translateRequiresOpenConsole, bookingChangeEndpoint, assignment, onApprove, onDecline, onCancel, onSiteCancel, siteCancel, siteCancelUnknown = false }: HostBookingDetailProps) {
  const [asking, setAsking] = useState<"approve" | "decline" | "cancel" | "siteCancel" | null>(null);
  const actions = bookingActions(booking.status);
  const siteTerms = booking.site;
  const site = Boolean(siteTerms);
  const nihoSupportBooking = siteTerms?.salesKind === "NIHO_SUPPORT_15";
  const independentlySoldBooking = siteTerms?.salesKind === "INDEPENDENT_10";
  const siteFee = siteFeeBreakdown(booking);
  // 通訳を始める: a confirmed booking of an English-speaking guest whose day has not passed (#181).
  const translate = translateEnabled && translationOffered({ confirmed: booking.status === "confirmed", language: booking.language, date: booking.date }, today);

  let next: ReactNode = null;
  if (site) {
    const cancellation = booking.site?.cancellation;
    const note = "text-meta text-muted";
    next = (
      <>
        {nihoSupportBooking ? (
          <p className="text-body rounded-2xl bg-sand p-4 text-muted">
            この予約のメッセージ、日付変更、取消・返金は NIHO サポートが対応します。予約者への連絡や変更が必要な場合は、{SITE_CONTACT_ASK}。 <HostContactLink bookingId={booking.id} />
          </p>
        ) : null}
        {booking.status === "payment_review" ? (
          <>
            <p className={WAIT_LINE}>{SITE_BOOKING_PAYMENT_REVIEW_TEXT}</p>
            <p className={note}>{SITE_BOOKING_SUPPORT_HANDLES_TEXT} <HostContactLink bookingId={booking.id} /></p>
          </>
        ) : null}
        {booking.status === "confirmed" && cancellation?.requested ? (
          <>
            <p className={WAIT_LINE}>{SITE_BOOKING_REQUESTED_TEXT}</p>
            <p className={`${note} mb-3`}>{SITE_BOOKING_SUPPORT_HANDLES_TEXT} <HostContactLink bookingId={booking.id} /></p>
          </>
        ) : null}
        {siteCancellationLines(booking).map((line) => <p key={line} className={note}>{line}</p>)}
        {cancellation?.note ? <p className={`${note} [overflow-wrap:anywhere]`}>メモ：{cancellation.note}</p> : null}
        {!nihoSupportBooking && booking.status === "confirmed" && onSiteCancel ? (
          siteCancelUnknown ? (
            // Sent, result not known: the same cancellation is not offered again until the state is read (#865).
            <SiteCancelResultUnknown />
          ) : (
            <>
              {siteCancel?.error ? <p role="alert" className="text-body mb-2 text-danger">{siteCancel.error}</p> : null}
              <button type="button" disabled={siteCancel?.busy} aria-busy={siteCancel?.busy || undefined} onClick={() => setAsking("siteCancel")} className={DANGER_ENTRY}>
                {siteCancel?.busy ? "取り消しています…" : booking.amountYen === 0 ? "無料予約を取り消す" : "取り消して全額を返金する"}
              </button>
              <p className={`${note} mt-2`}>{SITE_BOOKING_SUPPORT_TEXT} <HostContactLink bookingId={booking.id} /></p>
            </>
          )
        ) : null}
      </>
    );
  } else if (actions.approve) {
    next = (
      <>
        {booking.respondBy ? <p className={WAIT_LINE}>承認期限 {respondByLabel(booking.respondBy, today)}</p> : null}
        <div className="flex flex-wrap gap-3">
          <button type="button" onClick={() => setAsking("approve")} className={hostActionClass("primary")}>
            承認する
          </button>
          <button type="button" onClick={() => setAsking("decline")} className={hostActionClass("outline")}>
            お断りする
          </button>
        </div>
      </>
    );
  } else if (actions.cancel) {
    next = (
      <>
        {booking.status === "refund_needed" ? <p className={WAIT_LINE}>予約者が取消を依頼しています</p> : null}
        <button type="button" onClick={() => setAsking("cancel")} className={DANGER_ENTRY}>
          取り消して返金する
        </button>
      </>
    );
  } else if (booking.status === "cancelled" && booking.cancelledAt) {
    next = (
      <p className="text-body text-muted">
        {monthDayJa(booking.cancelledAt.slice(0, 10))}に取消 · {booking.refundedYen > 0 ? `${yen(booking.refundedYen)} を返金済み` : "返金なし"}
      </p>
    );
  }
  // 申込メモ and 回答 are the words card above: 申込内容 does not repeat them.
  const requestRows = bookingRequestRows(booking, experienceTitle).filter((row) => row.label !== "申込メモ" && row.label !== "回答");

  return (
    // The guest's name is the panel's title (the column's and the sheet's); this section carries it as its own name, and takes focus after an action.
    <section aria-label={booking.guest} id={headingId} tabIndex={-1} className="focus:outline-none">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <StatusPill status={bookingStatusLabel(booking, today)} />
        <p className="text-meta min-w-0 text-muted [overflow-wrap:anywhere]">{bookingWhen(booking)}</p>
      </div>
      {notice && noticeWarn ? (
        // It did not happen: a caution with the reason and what to do next, never the green check of a success (#865).
        <p role="alert" className="text-body mt-5 rounded-2xl bg-warn-pale px-4 py-3 text-warn [overflow-wrap:anywhere]">{notice}{asksToContact(notice) ? <> <HostContactLink bookingId={booking.id} /></> : null}</p>
      ) : (
        <p role="status" className={notice ? "text-body mt-5 flex items-start gap-2 rounded-2xl bg-leaf-pale px-4 py-3 text-moss" : "sr-only"}>
          {notice ? (
            <>
              <HostIcon name="check" className="mt-0.5 size-4" />
              {notice}
            </>
          ) : null}
        </p>
      )}

      {siteTerms?.guestEmailUndeliverable ? (
        <p role="note" className="text-body mt-5 rounded-2xl border border-line-strong px-4 py-3 text-warn">
          {GUEST_EMAIL_UNDELIVERABLE_NOTE} <HostContactLink bookingId={booking.id} />
        </p>
      ) : null}

      {conversation && !nihoSupportBooking ? <ConversationSection conversation={conversation} leaf={!actions.approve} /> : null}
      <GuestWords booking={booking} />
      {translateEnabled && site ? <HostTranslatePanel key={booking.id} providerId={providerId} bookingId={booking.id} canStart={translate} requiresOpenConsole={translateRequiresOpenConsole} className="mt-6" /> : null}

      <DetailSection title="申込内容">
        <Rows rows={requestRows} />
        {/* 当日用の電話 (#885): the number a guest gave for the day, if they gave one, is shown with the session only (the rule is unchanged); this says where. */}
        {site && sessionLink && !nihoSupportBooking && booking.status === "confirmed" ? (
          <p className="text-meta mt-3 text-muted">当日、会えないときに使う電話番号は、予約者が入れたときだけ、この回の画面に出ます。 <Link href={sessionLink} className={hostActionClass("link", { small: true })}>この回を見る</Link></p>
        ) : null}
      </DetailSection>
      <DetailSection title="状態">
        <Rows rows={bookingStateRows(booking)} />
      </DetailSection>
      {next ? <div className="mt-8 border-t border-line pt-6">{next}</div> : null}
      {assignment ? <DetailSection title={ASSIGNMENT_ROLE}>{assignment}</DetailSection> : null}
      {siteTerms?.supportHistory?.length ? <DetailSection title="NIHOサポートの対応履歴">
        <ol aria-label="NIHOサポートの対応履歴">
          {siteTerms.supportHistory.map((event, index) => <li key={`${event.at}-${index}`} className="text-meta flex gap-3 py-1">
            <time dateTime={`${event.at}+09:00`} className="w-[92px] shrink-0 text-muted tabular-nums">{shortDateTime(event.at)}</time>
            <span className="min-w-0 [overflow-wrap:anywhere]">{event.text}</span>
          </li>)}
        </ol>
      </DetailSection> : null}
      {booking.status === "confirmed" && independentlySoldBooking && bookingChangeEndpoint ? (
        <DetailSection title="日付の変更">
          <p className="text-body text-muted">同じ体験の空きがある日へ、人数と料金を変えずに変更します。</p>
          <BookingChange
            publicBookingId={booking.id}
            timeZone={siteTerms?.timeZone ?? "Asia/Tokyo"}
            locale="ja"
            transport={{ endpoint: bookingChangeEndpoint, operator: true }}
            hostWords={{ guest: booking.guest, mailUndeliverable: Boolean(siteTerms?.guestEmailUndeliverable) }}
          />
        </DetailSection>
      ) : null}
      {site ? (
        siteFee ? <SiteFeePanel fee={siteFee} /> : null
      ) : (
        <>
          <HostBookingSupportPanel providerId={providerId} bookingId={booking.id} preview={supportPreview} historyEnabled={supportHistoryEnabled} />
          <FeeSummaryPanel key={`host-fee-${booking.id}`} audience="host" bookingId={booking.id} actorKey={providerId} enabled={feeSummaryEnabled} />
        </>
      )}
      <DetailSection title="時系列">
        <ol>
          {booking.timeline.map((event, index) => (
            <li key={index} className="text-meta flex gap-3 py-1">
              <time dateTime={`${event.at}+09:00`} className="w-[92px] shrink-0 text-muted tabular-nums">
                {shortDateTime(event.at)}
              </time>
              <span className="min-w-0 [overflow-wrap:anywhere]">{event.text}</span>
            </li>
          ))}
        </ol>
      </DetailSection>

      {asking === "approve" || asking === "decline" ? (
        <BookingDecisionDialog kind={asking} booking={booking} onConfirm={asking === "approve" ? onApprove : onDecline} onClose={() => setAsking(null)} />
      ) : null}
      {asking === "cancel" ? <BookingCancelDialog booking={booking} onConfirm={onCancel} onClose={() => setAsking(null)} /> : null}
      {asking === "siteCancel" && onSiteCancel ? (
        <SiteBookingCancelDialog guest={booking.guest} bookingId={booking.id} when={bookingWhen(booking)} amountYen={booking.amountYen} onConfirm={onSiteCancel} onClose={() => setAsking(null)} />
      ) : null}
    </section>
  );
}
