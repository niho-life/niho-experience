"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { HOST_LOGIN_PATH, hostReturnPathOrNull, withQuery } from "@/lib/host/routes";
import { HostLoginLink } from "./HostAppWindow";

/**
 * 「ログインし直す」の行き先（#864）。いま開いている画面（`here` = パス + 検索 + ハッシュ）が、ログイン後に戻ってよい画面
 * （`hostReturnPathOrNull` の許可: 設定 › ログイン情報・受取口座、/write、オペレーターの招待）なら、ログイン後にその画面へ戻る。
 * それ以外の画面（売上・レビュー・予約・メッセージ ほか）は、許可の範囲を広げずに、これまでどおり `/host/auth/login`（ログイン後はホーム）。
 * 許可されない値（別のサイト・`//`・知らないパス）は、戻り先に付けない。
 */
export function hostSignInAgainPath(here: string | null | undefined): string {
  const returnTo = hostReturnPathOrNull(here);
  return returnTo ? withQuery(HOST_LOGIN_PATH, { returnTo }) : HOST_LOGIN_PATH;
}

const subscribeNever = () => () => {};
const currentLocation = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;
/** The server and the first render do not know the address: they link to the plain login, which is also what a page that may not be returned to gets. */
const unknownLocation = () => null;

/** 「ログインし直す」のリンク。インストールしたアプリの印（`HostLoginLink`）と、戻り先（`hostSignInAgainPath`）を付ける。 */
export function HostSignInAgainLink({ className, newTab = false, children }: { className?: string; newTab?: boolean; children: ReactNode }) {
  const here = useSyncExternalStore(subscribeNever, currentLocation, unknownLocation);
  return <HostLoginLink href={hostSignInAgainPath(here)} className={className} newTab={newTab}>{children}</HostLoginLink>;
}
