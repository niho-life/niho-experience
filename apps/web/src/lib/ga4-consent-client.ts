"use client";

import {
  ANALYTICS_CHOICE_CHANGE_EVENT,
  GA4_CONSENT_STORAGE_KEY,
  createGa4ConsentChoiceStore,
  type Ga4ConsentChoice,
} from "@/lib/ga4-consent";

const choiceStore = createGa4ConsentChoiceStore({
  getItem: (key) => window.localStorage.getItem(key),
  setItem: (key, value) => window.localStorage.setItem(key, value),
});

export function getGa4ConsentChoiceSnapshot(): Ga4ConsentChoice | null {
  return choiceStore.read();
}

export function saveGa4ConsentChoice(choice: Ga4ConsentChoice): void {
  choiceStore.save(choice);
  window.dispatchEvent(new CustomEvent(ANALYTICS_CHOICE_CHANGE_EVENT, { detail: choice }));
}

export function subscribeToGa4ConsentChoice(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === GA4_CONSENT_STORAGE_KEY || event.key === null) choiceStore.syncFromStorage();
    onChange();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(ANALYTICS_CHOICE_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(ANALYTICS_CHOICE_CHANGE_EVENT, onChange);
  };
}
