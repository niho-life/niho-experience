"use client";

import { useSyncExternalStore } from "react";
import { doNotTrackEnabled } from "@/lib/analytics";
import { ANALYTICS_CHOICE_REQUEST_EVENT, type Ga4ConsentChoice } from "@/lib/ga4-consent";
import {
  getGa4ConsentChoiceSnapshot,
  subscribeToGa4ConsentChoice,
} from "@/lib/ga4-consent-client";

function subscribeToDoNotTrack(): () => void {
  return () => {};
}

function getDoNotTrackSnapshot(): boolean {
  return typeof navigator !== "undefined" && doNotTrackEnabled(navigator.doNotTrack);
}

function getServerDoNotTrackSnapshot(): boolean {
  return false;
}

function getServerConsentSnapshot(): null {
  return null;
}

export function AnalyticsPrivacyControl() {
  const doNotTrack = useSyncExternalStore(
    subscribeToDoNotTrack,
    getDoNotTrackSnapshot,
    getServerDoNotTrackSnapshot,
  );

  const choice = useSyncExternalStore(subscribeToGa4ConsentChoice, getGa4ConsentChoiceSnapshot, getServerConsentSnapshot);

  const enabled = choice !== "denied";
  const next: Ga4ConsentChoice = enabled ? "denied" : "granted";

  return (
    <span className="inline-flex flex-col gap-2">
      <span role="status">
        {doNotTrack
          ? "Do Not Track is on, so Google Analytics is off."
          : enabled
            ? "Google Analytics is on for selected public pages."
            : "Google Analytics is off."}
      </span>
      {!doNotTrack ? (
        <button
          type="button"
          aria-pressed={enabled}
          className="text-moss underline underline-offset-4 text-action"
          onClick={() => window.dispatchEvent(new CustomEvent(ANALYTICS_CHOICE_REQUEST_EVENT, { detail: next }))}
        >
          {enabled ? "Turn analytics off" : "Turn analytics on"}
        </button>
      ) : null}
    </span>
  );
}
