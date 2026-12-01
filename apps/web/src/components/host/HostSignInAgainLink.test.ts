/* eslint-disable react/no-children-prop -- createElement(Component, props) is typed with required children */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HOST_SETTINGS_PATH, hostAccountSettingsPath, hostPayoutSettingsPath, HOST_LOGIN_PATH } from "@/lib/host/routes";
import { HostSignInAgainLink, hostSignInAgainPath } from "./HostSignInAgainLink";

/** 戻り先は、ログインの入口がそのまま許可の関数に通す。通った値だけが戻り先になる。 */
const returnToOf = (href: string) => new URL(href, "https://host.invalid").searchParams.get("returnTo");

describe("hostSignInAgainPath（ログインし直したあとの戻り先）", () => {
  it("戻ってよい画面（設定 › ログイン情報・受取口座）は、ログイン後にその画面へ戻る", () => {
    const account = hostSignInAgainPath(hostAccountSettingsPath("hst_1"));
    expect(account.startsWith(`${HOST_LOGIN_PATH}?`)).toBe(true);
    expect(returnToOf(account)).toBe(hostAccountSettingsPath("hst_1"));

    const payout = hostSignInAgainPath(hostPayoutSettingsPath("hst_1"));
    expect(returnToOf(payout)).toBe(hostPayoutSettingsPath("hst_1"));
    expect(returnToOf(payout)).toContain("#settings-payout");
    // ハッシュは戻り先の値の中にあり、ログインの入口の URL を壊さない。
    expect(payout).not.toContain("#");
  });

  it("providerId の無い許可の画面も戻れる", () => {
    expect(returnToOf(hostSignInAgainPath(`${HOST_SETTINGS_PATH}?section=account`))).toBe(hostAccountSettingsPath(null));
  });

  it("許可されない画面（売上・レビュー・予約・メッセージなど）は、戻り先を付けずこれまでどおり", () => {
    for (const here of ["/host/sales?month=2026-10", "/host/reviews", "/host/bookings?booking=1", "/host/messages?thread=a", "/host/calendar", "/host/home", `${HOST_SETTINGS_PATH}?providerId=hst_1`]) {
      expect(hostSignInAgainPath(here), here).toBe(HOST_LOGIN_PATH);
    }
  });

  it("別のサイト・不正な値・未定は、戻り先に付けない（外へ飛ばされない）", () => {
    for (const here of ["https://evil.example/host/settings?section=account", "//evil.example/host/sales", "/host/settings?section=account\\evil", "javascript:alert(1)", "", null, undefined]) {
      expect(hostSignInAgainPath(here), String(here)).toBe(HOST_LOGIN_PATH);
    }
    expect(hostSignInAgainPath(`/host/settings?section=account&providerId=${"a".repeat(200)}`)).toBe(HOST_LOGIN_PATH);
    expect(hostSignInAgainPath(`${HOST_SETTINGS_PATH}?section=account&next=https://evil.example`)).toBe(HOST_LOGIN_PATH);
  });
});

describe("HostSignInAgainLink", () => {
  it("サーバーと最初の描画は、戻り先の無い「ログインし直す」リンクになる（画面の場所はブラウザーで決める）", () => {
    const html = renderToStaticMarkup(createElement(HostSignInAgainLink, { className: "x", children: "ログインし直す" }));
    expect(html).toMatch(/<a [^>]*href="\/host\/auth\/login"[^>]*>ログインし直す<\/a>/);
  });
});
