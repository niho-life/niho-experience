"use client";

import { createContext, useContext } from "react";

const SelectedProvider = createContext<string | null>(null);

/** The host the console shows (#964): the layout's choice, from the cookie this browser keeps. Never in the page's URL. */
export const HostSelectedProvider = SelectedProvider.Provider;

/**
 * The host the console's frame (header, dock, menus) shows. Null outside the console (the `/write` header names its own host).
 * Links to the console's pages do not carry it; a host API call names the host its screen shows (the page passes it down).
 */
export function useProviderId(): string | null {
  return useContext(SelectedProvider);
}
