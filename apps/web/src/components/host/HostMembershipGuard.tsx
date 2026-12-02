"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { hostPageHasUnsavedInput } from "./HostAppWindow";
import { HostNotice } from "./HostNotice";
import { HostSignInAgainLink } from "./HostSignInAgainLink";
import { createHostAccessMonitor, hostAccessNotice, HOST_ACCESS_RELOAD_MS, HOST_ACCESS_TEXT, type HostAccessNotice, type HostAccessState } from "./host-access-monitor";
import { hostActionClass } from "./host-ui";

const subscribeOnline = (notify: () => void) => {
  window.addEventListener("online", notify);
  window.addEventListener("offline", notify);
  return () => {
    window.removeEventListener("online", notify);
    window.removeEventListener("offline", notify);
  };
};
const browserOffline = () => navigator.onLine === false;
const serverOffline = () => false;

/**
 * Keeps the host console in step with the signed-in host's access (#954; the checks are in `host-access-monitor`). The page and
 * what is typed on it always stay: the server checks access on every read and every save. Only a clear answer acts — a change opens
 * the page again (asking first when something is not saved), an ended login offers to sign in again in another tab. While the answer
 * is unknown (slow, offline, a failed request) the page carries on, and says so only after a minute.
 */
export function HostMembershipGuard({ initialFingerprint, children }: { readonly initialFingerprint: string; readonly children: React.ReactNode }) {
  const [state, setState] = useState<HostAccessState>({ kind: "ok" });
  const offline = useSyncExternalStore(subscribeOnline, browserOffline, serverOffline);

  useEffect(() => {
    const monitor = createHostAccessMonitor({ baseline: initialFingerprint, onChange: setState });
    const onVisibility = () => { if (document.visibilityState === "visible") void monitor.wake(); else monitor.sleep(); };
    const onWake = () => void monitor.wake();
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) void monitor.wake(); };
    const onOffline = () => monitor.sleep();
    monitor.start();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onWake);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("online", onWake);
    window.addEventListener("offline", onOffline);
    return () => {
      monitor.stop();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onWake);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("online", onWake);
      window.removeEventListener("offline", onOffline);
    };
  }, [initialFingerprint]);

  // The children keep their place in every state, so nothing typed is lost.
  return (
    <>
      {children}
      <AccessNotice notice={hostAccessNotice(state, offline)} />
    </>
  );
}

const FLOAT = "fixed inset-x-4 bottom-24 z-40 mx-auto w-fit max-w-2xl md:bottom-8";
const BAND = "rounded-2xl shadow-[var(--shadow-card)]";

function AccessNotice({ notice }: { notice: HostAccessNotice }) {
  if (notice === null) return null;
  if (notice === "checking") {
    return (
      <div data-host-access-notice={notice} className={FLOAT}>
        <div className={`${BAND} border border-line bg-canvas px-5 py-3`}><HostNotice tone="quiet">{HOST_ACCESS_TEXT.checking}</HostNotice></div>
      </div>
    );
  }
  return (
    <div data-host-access-notice={notice} className={FLOAT}>
      <div className={BAND}>
        {notice === "changed" ? <ReloadNotice />
          : notice === "signed-out" ? <Band text={HOST_ACCESS_TEXT.signedOut} action={
            <HostSignInAgainLink newTab className={hostActionClass("outline", { small: true })}>{HOST_ACCESS_TEXT.signIn}<span className="sr-only">{HOST_ACCESS_TEXT.signInApart}</span></HostSignInAgainLink>
          } />
          : <Band text={HOST_ACCESS_TEXT.offline} />}
      </div>
    </div>
  );
}

/**
 * HostReload's layout: on a phone the action wraps under the sentence instead of squeezing it.
 * A narrow band breaks the line between the sentences, not inside one.
 */
function Band({ text, action }: { text: string; action?: React.ReactNode }) {
  return (
    <HostNotice tone="warn">
      <span className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <span className="min-w-[14rem] flex-1">{text.split(/(?<=。)/).map((sentence) => <span key={sentence} className="inline-block">{sentence}</span>)}</span>
        {action}
      </span>
    </HostNotice>
  );
}

const reload = () => window.location.reload();

/**
 * Access changed: open the page again with what the host may see now. By itself after a few seconds; at once with the button.
 * When something is not saved, it waits for the button, and the leave guard's confirmation asks before the page goes.
 */
function ReloadNotice() {
  const [unsaved, setUnsaved] = useState(hostPageHasUnsavedInput);
  useEffect(() => {
    if (unsaved) return;
    const timer = window.setTimeout(() => {
      // Typing may have started during the wait.
      if (hostPageHasUnsavedInput()) setUnsaved(true);
      else reload();
    }, HOST_ACCESS_RELOAD_MS);
    return () => window.clearTimeout(timer);
  }, [unsaved]);
  return (
    <Band text={unsaved ? HOST_ACCESS_TEXT.changedUnsaved : HOST_ACCESS_TEXT.changed} action={
      <button type="button" onClick={reload} className={hostActionClass("outline", { small: true })}>{unsaved ? HOST_ACCESS_TEXT.reload : HOST_ACCESS_TEXT.reloadNow}</button>
    } />
  );
}
