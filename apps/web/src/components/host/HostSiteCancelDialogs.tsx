"use client";

import { useId, useRef, useState } from "react";
import { yen } from "@/host/format";
import { SITE_CANCEL_NOTE_MAX, SITE_CANCEL_REASONS, SITE_CANCEL_RESULT_UNKNOWN_TEXT, SITE_SESSION_CANCEL_REASONS } from "@/host/site-bookings";
import type { CancellationReason } from "@niho-experience/experience-store";
import { DISABLED, FIELD_LABEL } from "./editor-parts";
import { TEXTAREA } from "./fields";
import { CHOICE, CHOICE_INPUT, DANGER_BUTTON, GROUP_LABEL } from "./HostBookingDialogs";
import { HostConfirmDialog } from "./HostConfirmDialog";
import { hostActionClass } from "./host-ui";

/*
 * 取消 of the bookings made on this site (#285 slice 7): the host refunds paid bookings in full (the host's decision).
 * Free bookings have no payment to return. The dialog asks only why (a fixed reason the guest's email words in English)
 * and an optional note of the host's own, which the guest never sees. Anything but a full refund goes through NIHO
 * support. The dialog closes first and hands the choice to the page, which sends it and says what happened.
 */

/**
 * 取消 sent, result not known (#865): the answer was lost, or the booking could not be read back, so it may have gone through
 * with its refund. Shown in place of the cancel entry, so the same cancellation is not asked again before the state is read.
 * 読み直す loads the screen again (the page reads the booking or session from the store).
 */
export function SiteCancelResultUnknown() {
  return (
    // HostNotice's `stop` look (announced at once), but the button goes under the words on a phone: beside them they would be squeezed into a narrow column.
    <div role="alert" data-host-notice="stop" className="text-body flex items-center justify-between gap-x-4 gap-y-3 rounded-2xl bg-danger-pale px-5 py-4 text-danger max-md:flex-col max-md:items-stretch">
      <span className="min-w-0 [overflow-wrap:anywhere]">{SITE_CANCEL_RESULT_UNKNOWN_TEXT}</span>
      <button type="button" onClick={() => window.location.reload()} className={hostActionClass("outline", { small: true, extra: "shrink-0" })}>読み直す</button>
    </div>
  );
}

export interface SiteCancelChoice {
  reason: CancellationReason;
  note: string;
}

function CancelFields({ reasons, reason, setReason, note, setNote, first }: {
  reasons: readonly { value: CancellationReason; label: string }[];
  reason: CancellationReason | null;
  setReason: (reason: CancellationReason) => void;
  note: string;
  setNote: (note: string) => void;
  first: React.RefObject<HTMLInputElement | null>;
}) {
  const baseId = useId();
  return (
    <>
      <fieldset className="mt-4 min-w-0">
        <legend className={GROUP_LABEL}>取消理由</legend>
        <div className="flex flex-wrap gap-2">
          {reasons.map((item, index) => (
            <label key={item.value} className={["text-label", (`${CHOICE} inline-flex h-9 items-center rounded-full px-3.5  `)].filter(Boolean).join(" ")}>
              <input
                ref={index === 0 ? first : undefined}
                type="radio"
                name={`${baseId}-reason`}
                value={item.value}
                checked={reason === item.value}
                onChange={() => setReason(item.value)}
                className={`${CHOICE_INPUT} rounded-full`}
              />
              {item.label}
            </label>
          ))}
        </div>
        <p className="mt-1.5 text-meta text-muted">予約者へのメールには、選んだ理由を決まった英語で書きます。</p>
      </fieldset>
      <div className="mt-4 flex flex-col gap-1.5">
        <label htmlFor={`${baseId}-note`} className={FIELD_LABEL}>
          メモ（任意・予約者には届きません）
        </label>
        <textarea id={`${baseId}-note`} maxLength={SITE_CANCEL_NOTE_MAX} rows={3} value={note} onChange={(event) => setNote(event.currentTarget.value)} className={TEXTAREA} />
      </div>
    </>
  );
}

/** One booking: 取り消して全額を返金する. */
export function SiteBookingCancelDialog({ guest, when, amountYen, onConfirm, onClose }: {
  guest: string;
  when: string;
  amountYen: number;
  onConfirm: (choice: SiteCancelChoice) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState<CancellationReason | null>(null);
  const [note, setNote] = useState("");
  const first = useRef<HTMLInputElement>(null);
  const hintId = useId();
  return (
    <HostConfirmDialog
      title="予約を取り消しますか？"
      description={amountYen === 0
        ? `${guest}さんの無料予約（${when}）を取り消します。支払いは発生していません。この操作は元に戻せません。`
        : `${guest}さんの予約（${when}）を取り消し、${yen(amountYen)} を全額返金します。この操作は元に戻せません。`}
      focusRef={first}
      hint={reason ? null : <p id={hintId} className="basis-full text-meta text-muted">取消理由を選ぶと取り消せます</p>}
      confirm={
        <button type="submit" disabled={!reason} aria-describedby={reason ? undefined : hintId} className={`${DANGER_BUTTON} ${DISABLED}`}>
          {amountYen === 0 ? "無料予約を取り消す" : `${yen(amountYen)} を返金して取り消す`}
        </button>
      }
      onConfirm={() => {
        if (reason) onConfirm({ reason, note });
      }}
      onClose={onClose}
    >
      <p className="mt-3 text-body text-muted">{amountYen === 0 ? "予約者には取消のお知らせがメールで届きます。" : "予約者には取消と返金のお知らせがメールで届きます。一部だけの返金は NIHO サポートへご連絡ください。"}</p>
      <CancelFields reasons={SITE_CANCEL_REASONS} reason={reason} setReason={setReason} note={note} setNote={setNote} first={first} />
    </HostConfirmDialog>
  );
}

/** A whole session: この回を中止する. */
export function SiteSessionCancelDialog({ when, bookings, refundYen, otaStay = [], onConfirm, onClose }: {
  when: string;
  /** Confirmed bookings made here that will be cancelled. */
  bookings: number;
  refundYen: number;
  /** What stays booked on reservation sites (siteOtaStayLines): this cancels the bookings made here only. */
  otaStay?: readonly string[];
  onConfirm: (choice: SiteCancelChoice) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState<CancellationReason | null>(null);
  const [note, setNote] = useState("");
  const first = useRef<HTMLInputElement>(null);
  const hintId = useId();
  return (
    <HostConfirmDialog
      title="この回を中止しますか？"
      description={`${when}の回を中止し、確定している ${bookings} 件の予約を取り消して、${refundYen === 0 ? "支払い済みの金額はありません" : `合計 ${yen(refundYen)} を全額返金します`}。この回は新しい予約を受け付けなくなります。この操作は元に戻せません。`}
      focusRef={first}
      hint={reason ? null : <p id={hintId} className="basis-full text-meta text-muted">中止の理由を選ぶと中止できます</p>}
      confirm={
        <button type="submit" disabled={!reason} aria-describedby={reason ? undefined : hintId} className={`${DANGER_BUTTON} ${DISABLED}`}>
          {bookings} 件を取り消して中止する
        </button>
      }
      onConfirm={() => {
        if (reason) onConfirm({ reason, note });
      }}
      onClose={onClose}
    >
      <p className="mt-3 text-body text-muted">{refundYen === 0 ? "予約者には取消のお知らせがメールで届きます。" : "予約者には取消と返金のお知らせがメールで届きます。"} 確認待ちの支払いは NIHO サポートが対応します。</p>
      {otaStay.length ? (
        <ul aria-label="予約サイトの予約" className="mt-3 rounded-xl bg-warn-pale px-3 py-2 text-body text-warn">
          {otaStay.map((line) => <li key={line}>{line}</li>)}
        </ul>
      ) : null}
      <CancelFields reasons={SITE_SESSION_CANCEL_REASONS} reason={reason} setReason={setReason} note={note} setNote={setNote} first={first} />
    </HostConfirmDialog>
  );
}
