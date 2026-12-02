"use client";

import { useRef, useState } from "react";
import { LEAVE_TEXT } from "@/host/closure";
import { HOST_ACCOUNT_PATH } from "@/lib/host/routes";
import { HostConfirmDialog } from "./HostConfirmDialog";
import { consoleButtonClass, hostActionClass } from "./host-ui";

/**
 * 抜ける (#942): a member other than the OWNER leaves this host. The dialog says first what stops, what stops showing and what stays, and
 * last that it cannot be undone. Nothing is sent until its own button is pressed; a second press is harmless (the server answers ALREADY_LEFT).
 * Afterwards the account screen opens without this host, whose screens are closed to the person now.
 */
export function HostLeaveButton({ providerId, providerName }: { providerId: string; providerName: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const stay = useRef<HTMLButtonElement>(null);

  async function leave() {
    setBusy(true);
    setProblem(null);
    try {
      const response = await fetch(`/host/api/team/${encodeURIComponent(providerId)}/leave`, { method: "POST", cache: "no-store", credentials: "same-origin" });
      if (response.ok) {
        window.location.assign(HOST_ACCOUNT_PATH);
        return;
      }
      const body: unknown = await response.json().catch(() => null);
      const owner = typeof body === "object" && body !== null && (body as { error?: unknown }).error === "owner";
      setProblem(owner ? LEAVE_TEXT.ownerCannotLeave : LEAVE_TEXT.leaveFailed);
    } catch {
      setProblem(LEAVE_TEXT.leaveFailed);
    }
    setBusy(false);
  }

  return (
    <div className="grid justify-items-start gap-2">
      <button type="button" disabled={busy} onClick={() => setOpen(true)} className={hostActionClass("outline", { small: true })}>
        {LEAVE_TEXT.leave}
      </button>
      {problem ? <p role="alert" className="text-body text-danger">{problem}</p> : null}
      {open ? (
        <HostConfirmDialog
          title={LEAVE_TEXT.leaveTitle(providerName)}
          description={LEAVE_TEXT.leaveLead}
          focusRef={stay}
          stayRef={stay}
          confirm={<button type="submit" className={consoleButtonClass("primary")}>{LEAVE_TEXT.leave}</button>}
          onConfirm={() => void leave()}
          onClose={() => setOpen(false)}
        >
          <dl className="mt-4 grid gap-3">
            <div><dt className="text-label">止まる</dt><dd className="mt-0.5 text-muted">{LEAVE_TEXT.leaveStops}</dd></div>
            <div><dt className="text-label">見えなくなる</dt><dd className="mt-0.5 text-muted">{LEAVE_TEXT.leaveHides}</dd></div>
            <div><dt className="text-label">残る</dt><dd className="mt-0.5 text-muted">{LEAVE_TEXT.leaveKeeps}</dd></div>
          </dl>
          <p className="mt-4 text-ink">{LEAVE_TEXT.leaveBody}</p>
        </HostConfirmDialog>
      ) : null}
    </div>
  );
}
