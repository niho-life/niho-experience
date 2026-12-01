"use client";

import { useEffect } from "react";
import { isStandaloneDisplay } from "@/lib/host/display";
import { HOST_HOME_PATH, HOST_INTRO_PATH, HOST_LOGIN_PATH, HOST_REGISTER_LOGIN_PATH, withQuery } from "@/lib/host/routes";
import { HostLoginLink, useStandaloneDisplay } from "./HostAppWindow";
import { hostButtonClass, HOST_HEADING } from "./host-ui";
import { AccountAvatar } from "./ui";

/**
 * /host/launch opens the account chooser in a browser when NIHO can request `select_account`; the manifest's
 * `?source=pwa` entry keeps the installed app's existing start behavior (#177). `nihoLogin` is the NIHO account login
 * (Epic #591): the host signs in with NIHO, and the session is Experience's own.
 */
export function HostLaunchScreen({
  hasSession,
  accountName = null,
  accountIconUrl = null,
  accountSwitchEnabled = false,
  pwaStart = false,
  emailLogin = false,
  nihoLogin = false,
  introPath = HOST_INTRO_PATH,
  selfRegistration = false,
}: {
  hasSession: boolean;
  accountName?: string | null;
  accountIconUrl?: string | null;
  accountSwitchEnabled?: boolean;
  pwaStart?: boolean;
  emailLogin?: boolean;
  nihoLogin?: boolean;
  /** The host introduction to link to (#889): the Japanese page when the Japanese site is open. */
  introPath?: string;
  /** 自分でホスト登録を開いている（flag）。「はじめての方」に登録の入口を出す（#890 7）。 */
  selfRegistration?: boolean;
}) {
  const standalone = useStandaloneDisplay();

  useEffect(() => {
    // The manifest's start URL keeps the app's existing in-window behavior (#177).
    if (hasSession && pwaStart && !isStandaloneDisplay()) window.location.replace(HOST_HOME_PATH);
  }, [hasSession, pwaStart]);

  if (hasSession && pwaStart && !standalone) {
    return (
      <main id="main" className="mx-auto w-full max-w-xl px-4 py-16">
        <p role="status" className="text-muted">ホストの画面を開いています…</p>
      </main>
    );
  }

  if (hasSession && accountSwitchEnabled) {
    const account = { displayName: accountName ?? "", iconUrl: accountIconUrl };
    return (
      <main id="main" className="mx-auto w-full max-w-xl px-4 py-16">
        {/* eslint-disable-next-line @next/next/no-img-element -- a fixed 192px icon from public/ */}
        <img src="/host-app/icon-192.png" alt="" width={64} height={64} className="size-16 rounded-2xl" />
        <h1 className={["text-title", (`${HOST_HEADING} mt-6 `)].filter(Boolean).join(" ")}>NIHO Travel ホスト</h1>
        <p className="mt-3 text-muted">ログインするアカウントを選んでください。</p>
        <section aria-label="現在ログイン中のアカウント" className="mt-6 flex items-center gap-3 rounded-2xl border border-line bg-canvas p-4">
          <AccountAvatar account={account} className="size-12 text-body" />
          <span className="text-label min-w-0 break-words ">{accountName || "NIHO アカウント"}</span>
        </section>
        <div className="mt-6 flex flex-wrap items-center gap-x-3 gap-y-4">
          <a href={HOST_HOME_PATH} className={hostButtonClass("primary")}>このアカウントで続ける</a>
          <HostLoginLink href={withQuery(HOST_LOGIN_PATH, { switch: "1" })} className={hostButtonClass("secondary")}>
            別の NIHO アカウントを選ぶ
          </HostLoginLink>
        </div>
        <a href={introPath} className="mt-6 inline-block text-action-sm  text-muted underline underline-offset-4 hover:text-ink">
          体験の提供について
        </a>
      </main>
    );
  }

  return (
    <main id="main" className="mx-auto w-full max-w-xl px-4 py-16">
      {/* eslint-disable-next-line @next/next/no-img-element -- a fixed 192px icon from public/ */}
      <img src="/host-app/icon-192.png" alt="" width={64} height={64} className="size-16 rounded-2xl" />
      <h1 className={["text-title", (`${HOST_HEADING} mt-6 `)].filter(Boolean).join(" ")}>NIHO Travel ホスト</h1>
      <p className="mt-3 text-muted">{emailLogin || nihoLogin ? "この端末でログインすると" : "この端末で NIHO にログインすると"}、体験の予約やメッセージをここで確かめられます。</p>
      {/* Plain links: login is a route handler, and /host belongs to the traveler site's root. */}
      <div className="mt-8 flex flex-wrap items-center gap-x-3 gap-y-4">
        <HostLoginLink href={HOST_LOGIN_PATH} className={hostButtonClass("primary")}>
          {nihoLogin ? "NIHO アカウントでログイン" : emailLogin ? "メールでログイン" : "NIHO でログイン"}
        </HostLoginLink>
        {accountSwitchEnabled ? (
          <HostLoginLink href={withQuery(HOST_LOGIN_PATH, { switch: "1" })} className={hostButtonClass("secondary")}>
            別の NIHO アカウントを選ぶ
          </HostLoginLink>
        ) : null}
        <a href={introPath} className="text-action-sm  text-muted underline underline-offset-4 hover:text-ink">
          体験の提供について
        </a>
      </div>
      {/* ログインと登録の違いが、開いてすぐ分かる（#890 7）：登録済みの人はログイン、はじめての方は登録。主ボタンはログインの1つだけ。 */}
      {selfRegistration ? (
        <section aria-label="はじめての方" className="mt-10 border-t border-line pt-6">
          <p className="text-label">はじめての方</p>
          <HostLoginLink href={HOST_REGISTER_LOGIN_PATH} className={hostButtonClass("secondary", "mt-3")}>ホストとして登録する</HostLoginLink>
        </section>
      ) : null}
    </main>
  );
}
