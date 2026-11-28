"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { doNotTrackEnabled } from "@/lib/analytics";
import {
  ANALYTICS_CHOICE_CHANGE_EVENT,
  ANALYTICS_CHOICE_REQUEST_EVENT,
  GA4_CONSENT_STORAGE_KEY,
  parseStoredGa4Consent,
  type Ga4ConsentChoice,
} from "@/lib/ga4-consent";

function subscribeToDoNotTrack(): () => void {
  return () => {};
}

function getDoNotTrackSnapshot(): boolean {
  return typeof navigator !== "undefined" && doNotTrackEnabled(navigator.doNotTrack);
}

function getServerDoNotTrackSnapshot(): boolean {
  return false;
}

export function AnalyticsPrivacyControl() {
  const [choice, setChoice] = useState<Ga4ConsentChoice | null>(null);
  const doNotTrack = useSyncExternalStore(
    subscribeToDoNotTrack,
    getDoNotTrackSnapshot,
    getServerDoNotTrackSnapshot,
  );

  useEffect(() => {
    const sync = () => {
      try {
        setChoice(parseStoredGa4Consent(window.localStorage.getItem(GA4_CONSENT_STORAGE_KEY)));
      } catch {
        setChoice(null);
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === GA4_CONSENT_STORAGE_KEY || event.key === null) sync();
    };
    const onChoiceChange = (event: Event) => {
      const next = (event as CustomEvent<unknown>).detail;
      if (next === "granted" || next === "denied") setChoice(next);
    };

    sync();
    window.addEventListener("storage", onStorage);
    window.addEventListener(ANALYTICS_CHOICE_CHANGE_EVENT, onChoiceChange);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(ANALYTICS_CHOICE_CHANGE_EVENT, onChoiceChange);
    };
  }, []);

  const enabled = choice !== "denied";
  const next: Ga4ConsentChoice = enabled ? "denied" : "granted";

  return (
    <div className="space-y-2">
      <p role="status">
        {doNotTrack
          ? "Do Not Track is on, so Google Analytics is off."
          : enabled
            ? "Google Analytics is on for selected public pages."
            : "Google Analytics is off."}
      </p>
      {!doNotTrack ? (
        <button
          type="button"
          aria-pressed={enabled}
          className="font-bold text-moss underline underline-offset-4"
          onClick={() => window.dispatchEvent(new CustomEvent(ANALYTICS_CHOICE_REQUEST_EVENT, { detail: next }))}
        >
          {enabled ? "Turn analytics off" : "Turn analytics on"}
        </button>
      ) : null}
    </div>
  );
}
