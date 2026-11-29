import React from "react";
import { createRoot } from "react-dom/client";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { HostProviderMediaForm } from "../../src/components/host/HostProviderMediaForm";

Object.assign(globalThis, { React });
const router = { back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, prefetch() {} };

window.mountHostProviderMedia = (providerId, providerKind = "BUSINESS") => createRoot(document.getElementById("root")!).render(
  <AppRouterContext.Provider value={router}>
    <HostProviderMediaForm providerId={providerId} providerKind={providerKind} editable />
  </AppRouterContext.Provider>,
);
