"use client";

import { useId, useRef, useState } from "react";
import { LEAVE_TEXT, sameHostName } from "@/host/closure";
import { HOST_ACCOUNT_PATH, withQuery } from "@/lib/host/routes";
import { DANGER_BUTTON } from "./HostBookingDialogs";
import { HostConfirmDialog } from "./HostConfirmDialog";
import { INPUT } from "./fields";
import { hostActionClass } from "./host-ui";

/**
 * ホストを閉じる (#942): the OWNER closes the host for good. The dialog says first what stops, what is erased and what stays, then that it
 * cannot be undone; the button waits until the host's name is typed. One command per opening of the dialog, so a second press of the same
 * confirmation is the same close (the server answers ALREADY_CLOSED). The server checks again that nothing is left; if a booking came in
 * meanwhile, nothing closes and the screen says to look again. A sign-in older than 30 minutes is sent to sign in again first.
 */
export function HostCloseButton({ providerId, providerName, ready }: { providerId: string; providerName: string; ready: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState("");
  const [commandId, setCommandId] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const stay = useRef<HTMLButtonElement>(null);
  const nameId = useId();
  const noteId = useId();
  const matches = sameHostName(typed, providerName);

  async function close() {
    setBusy(true);
    setProblem(null);
    try {
      const response = await fetch(`/host/api/provider-closure/${encodeURIComponent(providerId)}`, {
        method: "POST",
        cache: "no-store",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ commandId, confirmName: typed }),
      });
      if (response.ok) {
        window.location.assign(withQuery(HOST_ACCOUNT_PATH, { closed: "1" }));
        return;
      }
      const body: unknown = await response.json().catch(() => null);
      const error = typeof body === "object" && body !== null ? (body as { error?: unknown }).error : null;
      const href = typeof body === "object" && body !== null ? (body as { href?: unknown }).href : null;
      // The last sign-in is too old for this: sign in again, and come back here (the server says where; only a path of this site).
      if (response.status === 401 && error === "reauth" && typeof href === "string" && href.startsWith("/") && !href.startsWith("//")) {
        window.location.assign(href);
        return;
      }
      setProblem(error === "blocked" ? LEAVE_TEXT.closeBlocked : error === "name" ? LEAVE_TEXT.closeNameMismatch : LEAVE_TEXT.closeFailed);
    } catch {
      setProblem(LEAVE_TEXT.closeFailed);
    }
    setBusy(false);
  }

  return (
    <div className="grid justify-items-start gap-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <button
          type="button"
          disabled={!ready || busy}
          aria-describedby={ready ? undefined : noteId}
          onClick={() => { setTyped(""); setCommandId(crypto.randomUUID()); setOpen(true); }}
          className={hostActionClass("outline", { small: true, extra: ready ? "" : "cursor-not-allowed opacity-50" })}
        >
          {LEAVE_TEXT.close}
        </button>
        {ready ? null : <span id={noteId} className="text-meta text-muted">{LEAVE_TEXT.closeAfterClearing}</span>}
      </div>
      {problem ? <p role="alert" className="text-body text-danger">{problem}</p> : null}
      {open ? (
        <HostConfirmDialog
          title={LEAVE_TEXT.closeTitle(providerName)}
          description={LEAVE_TEXT.closeLead}
          focusRef={stay}
          stayRef={stay}
          confirm={<button type="submit" disabled={!matches} className={`${DANGER_BUTTON} disabled:cursor-not-allowed disabled:opacity-50`}>{LEAVE_TEXT.closeConfirm}</button>}
          onConfirm={() => { if (matches) void close(); }}
          onClose={() => setOpen(false)}
        >
          <dl className="mt-4 grid gap-3">
            <div><dt className="text-label">止まる</dt><dd className="mt-0.5 text-muted">{LEAVE_TEXT.closeStops}</dd></div>
            <div><dt className="text-label">消える</dt><dd className="mt-0.5 text-muted">{LEAVE_TEXT.closeErases}</dd></div>
            <div><dt className="text-label">残る</dt><dd className="mt-0.5 text-muted">{LEAVE_TEXT.closeKeeps}</dd></div>
          </dl>
          <p className="mt-4 text-ink">{LEAVE_TEXT.closeBody}</p>
          <label htmlFor={nameId} className="mt-4 block text-label">{LEAVE_TEXT.closeNameLabel(providerName)}</label>
          <input
            id={nameId}
            type="text"
            autoComplete="off"
            spellCheck={false}
            value={typed}
            onChange={(event) => setTyped(event.currentTarget.value)}
            className={`${INPUT} mt-2`}
          />
        </HostConfirmDialog>
      ) : null}
    </div>
  );
}
