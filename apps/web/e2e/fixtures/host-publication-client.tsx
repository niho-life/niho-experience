import React from "react";
import "../../src/app/globals.css";
import { createRoot } from "react-dom/client";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { HostPublicationWorkspace } from "../../src/components/host/HostPublicationWorkspace";

Object.assign(globalThis, { React });
const router = { back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, prefetch() {} };

// `host` mounts the host's list ("list") or its list with the 体験を作成 dialog open ("create", as /host/experiences/new does); "admin-list" and "admin" mount the Admin's 代理登録 list and a product of it.
window.mountHostPublication = (adminDraftCreate, host, owner = true, embedEnabled = true) => createRoot(document.getElementById("root")!).render(
  <AppRouterContext.Provider value={router}>
    <HostPublicationWorkspace apiBase="/synthetic/products"
      owner={!adminDraftCreate && owner}
      publicSiteOrigin="https://experience.example"
      embedEnabled={embedEnabled}
      {...(adminDraftCreate ? { create: true, mode: "admin-draft" } : host === "create" ? { create: true } : host === "list" ? {} : host === "admin-list" ? { mode: "admin-draft" } : host === "admin" ? { productId: "synthetic-product", mode: "admin-draft" } : host === "members" ? { productId: "synthetic-product", membersProviderId: "synthetic-provider" } : { productId: "synthetic-product" })} />
  </AppRouterContext.Provider>,
);
