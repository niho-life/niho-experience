import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The sign-in's error page with the NIHO account login on: 「別の方法でやり直す」 asks NIHO for its account choice (#632,
 * `prompt=select_account` through `switch=1`) once NIHO takes it, since NIHO passes a host it knows straight back.
 */
const state = vi.hoisted(() => ({
  config: { hostConsoleEnabled: true, hostAccountsEnabled: true, hostNihoLoginEnabled: true, nihoLoginPromptEnabled: false },
  session: null as object | null,
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: state.config }));
vi.mock("@/lib/host/server", () => ({ requireHostConsole: () => undefined, readHostSession: async () => state.session }));
vi.mock("@/components/host/HostEntrance", () => ({ HostEntranceHeader: () => null }));
vi.mock("@/components/host/HostAppWindow", () => ({ HostLoginLink: ({ href, children, className }: { href: string; children: unknown; className?: string }) => ({ type: "a", props: { href, children, className }, key: null, $$typeof: Symbol.for("react.transitional.element") }) }));

import HostLoginErrorPage from "./page";

async function render(query: Record<string, string>): Promise<string> {
  return renderToStaticMarkup(await HostLoginErrorPage({ searchParams: Promise.resolve(query) }));
}

beforeEach(() => {
  Object.assign(state.config, { hostConsoleEnabled: true, hostAccountsEnabled: true, hostNihoLoginEnabled: true, nihoLoginPromptEnabled: false });
  state.session = null;
});

describe("the sign-in's error page", () => {
  it("sends 「別の方法でやり直す」 to NIHO's account choice only while the flag is on", async () => {
    expect(await render({ reason: "unregistered" })).toContain('href="/host/auth/login"');
    state.config.nihoLoginPromptEnabled = true;
    const html = await render({ reason: "unregistered" });
    expect(html).toContain("別の方法でやり直す");
    expect(html).toContain('href="/host/auth/login?switch=1"');
  });

  it("an ordinary sign-in with an unregistered account is told so: the way back first, 「ホストとして登録する」 only as the person's own choice (#890 H)", async () => {
    const without = await render({ reason: "unregistered" });
    expect(without).not.toContain("登録する");
    expect(without).toContain("いつもと別の方法（LINE・Google・メールなど）で入っていませんか");
    expect(without).toContain("NIHOに問い合わせ");
    Object.assign(state.config, { hostSelfRegistrationEnabled: true });
    const html = await render({ reason: "unregistered" });
    expect(html).toContain('href="/host/auth/login?intent=register"');
    expect(html).toContain("はじめてなので、登録する</a>");
    // 主ボタンは1つ（別の方法でやり直す）。登録は2番目の枠線のボタン。
    expect(html.match(/bg-leaf text-ink/g)).toHaveLength(1);
    expect(html.indexOf("別の方法でやり直す")).toBeLessThan(html.indexOf("はじめてなので、登録する"));
    delete (state.config as Record<string, unknown>).hostSelfRegistrationEnabled;
  });

  it("a sign-in that was for registration and failed on the way offers 「登録を続ける」 and says the account is already made (#890 4)", async () => {
    Object.assign(state.config, { hostSelfRegistrationEnabled: true });
    for (const reason of ["expired", "denied", "state", "rejected", "unavailable", "unverified"]) {
      const html = await render({ reason, intent: "register" });
      expect(html, reason).toContain("登録を続ける</a>");
      expect(html, reason).toContain('href="/host/auth/login?intent=register"');
      expect(html, reason).toContain("NIHO アカウントはもうできています。もう一度進んでください。");
      expect(html, reason).toContain("NIHOに問い合わせ");
    }
    // 停止は続けられない。ふつうのログインの失敗も、登録の言葉にしない。
    expect(await render({ reason: "suspended", intent: "register" })).not.toContain("登録を続ける");
    expect(await render({ reason: "expired" })).not.toContain("登録を続ける");
    // flag が無ければ、intent は何も意味しない。
    delete (state.config as Record<string, unknown>).hostSelfRegistrationEnabled;
    expect(await render({ reason: "expired", intent: "register" })).not.toContain("登録を続ける");
  });

  it("with a session in this browser, 「ホストとして登録する」 and 「登録を続ける」 always go through NIHO (switch=1), so the host is never made for the account already signed in (#890)", async () => {
    Object.assign(state.config, { hostSelfRegistrationEnabled: true });
    // No session: the plain registration sign-in.
    expect(await render({ reason: "unregistered" })).toContain('href="/host/auth/login?intent=register"');
    expect(await render({ reason: "expired", intent: "register" })).toContain('href="/host/auth/login?intent=register"');
    // A session: switch=1 (the login route takes a signed-in host straight to the registration otherwise).
    state.session = { hostAccountId: "hst_a" };
    const unregistered = await render({ reason: "unregistered" });
    expect(unregistered).toContain('href="/host/auth/login?intent=register&amp;switch=1"');
    expect(unregistered).not.toContain('href="/host/auth/login?intent=register"');
    const continuing = await render({ reason: "expired", intent: "register" });
    expect(continuing).toContain('href="/host/auth/login?intent=register&amp;switch=1"');
    expect(continuing).not.toContain('href="/host/auth/login?intent=register"');
    delete (state.config as Record<string, unknown>).hostSelfRegistrationEnabled;
  });

  it("the plain failure page always has someone to ask (#890 6)", async () => {
    expect(await render({ reason: "unavailable" })).toContain("NIHOに問い合わせ");
  });

  it("asks for the account choice on an invitation whose NIHO account is bound elsewhere, and nowhere else", async () => {
    state.config.nihoLoginPromptEnabled = true;
    expect(await render({ reason: "invite-in-use" })).toContain('href="/host/auth/login?invite=1&amp;switch=1"');
    expect(await render({ reason: "invite-unavailable" })).toContain('href="/host/auth/login?invite=1"');
    expect(await render({ reason: "unavailable" })).toContain('href="/host/auth/login"');
  });

  it("the team invitation 「別の NIHO アカウントでやり直す」 asks for the account choice too, only while the flag is on (#890 5)", async () => {
    expect(await render({ reason: "team-invite-mismatch" })).toContain('href="/host/auth/login?teaminvite=1"');
    state.config.nihoLoginPromptEnabled = true;
    expect(await render({ reason: "team-invite-mismatch" })).toContain('href="/host/auth/login?teaminvite=1&amp;switch=1"');
    expect(await render({ reason: "team-invite-unavailable" })).toContain('href="/host/auth/login?teaminvite=1"');
  });
});
