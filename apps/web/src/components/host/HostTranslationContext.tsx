"use client";

import { createContext, useContext, type ReactNode } from "react";

/**
 * Whether English translation can be offered on the host screens (#912). The server decides (`translationAvailable()`) and the console layout passes it
 * here once, so no screen has to be handed a prop. Outside the console (tests, previews) the screens stay as they were: available.
 */
const HostTranslationContext = createContext(true);

export function HostTranslationProvider({ available, children }: { available: boolean; children: ReactNode }) {
  return <HostTranslationContext.Provider value={available}>{children}</HostTranslationContext.Provider>;
}

export const useHostTranslationAvailable = () => useContext(HostTranslationContext);
