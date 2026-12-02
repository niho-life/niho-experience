"use client";

import { useId, useRef, useState } from "react";
import { DELETE_TEXT, sameHostName } from "@/host/closure";
import { DANGER_BUTTON } from "./HostBookingDialogs";
import { HostConfirmDialog } from "./HostConfirmDialog";
import { INPUT } from "./fields";
import { hostActionClass } from "./host-ui";

const sitePath = (value: unknown): value is string => typeof value === "string" && value.startsWith("/") && !value.startsWith("//");

/**
 * アカウントを消す (#942): the person deletes their own host account. As closing a host: the dialog says first what stops, what is erased and
 * what stays, then that it cannot be undone; the button waits until 「アカウントを消す」 is typed; one command per opening of the dialog; a
 * sign-in older than 30 minutes is sent to sign in again first. `ownerOf`: the open hosts the person is still the OWNER of (close them
 * first; the button cannot be pressed). Afterwards this browser is signed out and the host introduction opens.
 */
export function HostDeleteAccountButton({ ownerOf }: { ownerOf: readonly string[] }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState("");
  const [commandId, setCommandId] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const stay = useRef<HTMLButtonElement>(null);
  const fieldId = useId();
  const noteId = useId();
  const ready = ownerOf.length === 0;
  const matches = sameHostName(typed, DELETE_TEXT.phrase);

  async function remove() {
    setBusy(true);
    setProblem(null);
    try {
      const response = await fetch("/host/api/account-deletion", {
        method: "POST",
        cache: "no-store",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ commandId, confirm: typed }),
      });
      const body: unknown = await response.json().catch(() => null);
      const field = (key: string) => (typeof body === "object" && body !== null ? (body as Record<string, unknown>)[key] : null);
      if (response.ok && sitePath(field("next"))) {
        window.location.assign(field("next") as string);
        return;
      }
      if (response.status === 401 && field("error") === "reauth" && sitePath(field("href"))) {
        window.location.assign(field("href") as string);
        return;
      }
      // No session any more: most likely an earlier press deleted the account and its answer was lost. Nothing is left to do here.
      if (response.status === 401 && field("error") === "unauthenticated" && sitePath(field("next"))) {
        window.location.assign(field("next") as string);
        return;
      }
      setProblem(field("error") === "owner" ? DELETE_TEXT.blocked : DELETE_TEXT.failed);
    } catch {
      setProblem(DELETE_TEXT.failed);
    }
    setBusy(false);
  }

  return (
    <div className="grid justify-items-start gap-2">
      <p className="text-body text-muted">{DELETE_TEXT.lead}</p>
      {ready ? null : <p id={noteId} className="text-body">{DELETE_TEXT.ownerFirst(ownerOf.join("、"))}</p>}
      <button
        type="button"
        disabled={!ready || busy}
        aria-describedby={ready ? undefined : noteId}
        onClick={() => { setTyped(""); setCommandId(crypto.randomUUID()); setOpen(true); }}
        className={hostActionClass("outline", { small: true, extra: ready ? "" : "cursor-not-allowed opacity-50" })}
      >
        {DELETE_TEXT.button}
      </button>
      {problem ? <p role="alert" className="text-body text-danger">{problem}</p> : null}
      {open ? (
        <HostConfirmDialog
          title={DELETE_TEXT.dialogTitle}
          description={DELETE_TEXT.dialogLead}
          focusRef={stay}
          stayRef={stay}
          confirm={<button type="submit" disabled={!matches} className={`${DANGER_BUTTON} disabled:cursor-not-allowed disabled:opacity-50`}>{DELETE_TEXT.confirm}</button>}
          onConfirm={() => { if (matches) void remove(); }}
          onClose={() => setOpen(false)}
        >
          <dl className="mt-4 grid gap-3">
            <div><dt className="text-label">止まる</dt><dd className="mt-0.5 text-muted">{DELETE_TEXT.stops}</dd></div>
            <div><dt className="text-label">消える</dt><dd className="mt-0.5 text-muted">{DELETE_TEXT.erases}</dd></div>
            <div><dt className="text-label">残る</dt><dd className="mt-0.5 text-muted">{DELETE_TEXT.keeps}</dd></div>
          </dl>
          <p className="mt-4 text-ink">{DELETE_TEXT.body}</p>
          <label htmlFor={fieldId} className="mt-4 block text-label">{DELETE_TEXT.confirmLabel}</label>
          <input
            id={fieldId}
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
