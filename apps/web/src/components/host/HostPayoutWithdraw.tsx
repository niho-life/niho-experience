"use client";

import { useRef, useState } from "react";
import { PAYOUT_ACCOUNT_TEXT, payoutWithdrawalConfirmation, type ExperiencePayoutLoad } from "@/host/payout-account";
import { HOST_PAYOUT_CONSENT_PATH } from "@/lib/host/routes";
import { hostActionClass } from "./host-ui";
import { DANGER_BUTTON } from "./HostBookingDialogs";
import { HostConfirmDialog } from "./HostConfirmDialog";

/**
 * 「同意を取り消す」 (#868): a small word-link, and a confirmation that names the listings the withdrawal stops before anything is sent. The
 * button of the confirmation says how many it stops, and is the danger button (it stops what is on sale), not the leaf one. The form posts to the same consent route as before (its destination and the sign-in
 * within 30 minutes are unchanged); the long explanation and that sign-in note live in the confirmation. Focus starts on やめる.
 */
export function HostPayoutWithdraw({ providerId, accountLast4, withdrawal }: {
  providerId: string;
  accountLast4: string;
  withdrawal: NonNullable<Extract<ExperiencePayoutLoad, { status: "owner" }>["withdrawal"]>;
}) {
  const [asking, setAsking] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const stay = useRef<HTMLButtonElement>(null);
  const text = payoutWithdrawalConfirmation(withdrawal);
  return (
    <>
      <form ref={form} method="post" action={HOST_PAYOUT_CONSENT_PATH} data-niho-navigation-form>
        <input type="hidden" name="providerId" value={providerId} />
        <input type="hidden" name="action" value="withdraw" />
        <input type="hidden" name="accountLast4" value={accountLast4} />
        <button type="button" onClick={() => setAsking(true)} className={hostActionClass("link", { small: true })}>同意を取り消す</button>
      </form>
      {asking ? (
        <HostConfirmDialog
          title={text.title}
          description={text.summary}
          focusRef={stay}
          stayRef={stay}
          confirm={<button type="submit" className={DANGER_BUTTON}>{text.confirmLabel}</button>}
          onConfirm={() => form.current?.requestSubmit()}
          onClose={() => setAsking(false)}
        >
          {text.names.length > 0 ? (
            <ul aria-label="止まる体験" className="mt-3 grid gap-1 rounded-xl bg-sand p-3 text-body">
              {text.names.map((name, index) => <li key={`${index}:${name}`} className="[overflow-wrap:anywhere]">{name}</li>)}
              {text.more > 0 ? <li className="text-muted">ほか {text.more} 件</li> : null}
            </ul>
          ) : null}
          <p className="mt-3 text-body text-muted">{PAYOUT_ACCOUNT_TEXT.withdrawWarning}</p>
          <p className="mt-2 text-meta text-muted">{PAYOUT_ACCOUNT_TEXT.recentSignIn}</p>
        </HostConfirmDialog>
      ) : null}
    </>
  );
}
