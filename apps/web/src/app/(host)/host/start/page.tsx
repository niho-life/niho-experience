import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { HostRegistrationBar, HostSelfRegistrationForm } from "@/components/host/HostSelfRegistrationForm";
import { hostNotificationAddresses } from "@/lib/experience/store-server";
import { config } from "@/lib/config";
import { HOST_TERMS_VERSION } from "@/lib/host/host-terms";
import { accountLabel, accountNameOrEmpty } from "@/lib/host/account-display";
import { hostAccountDisplay } from "@/lib/host/account-display-server";
import { HOST_HOME_PATH, HOST_INTRO_PATH, HOST_REGISTER_LOGIN_PATH } from "@/lib/host/routes";
import { readRegistrationSource, registrationSubject } from "@/lib/host/self-registration-server";
import { isHostMock, readHostSession, requireHostConsole } from "@/lib/host/server";
import { ACCOUNT_SESSION_COOKIE, REGISTRATION_COOKIE } from "@/lib/host/session";

export const metadata: Metadata = { title: "ホストとして登録", robots: { index: false, follow: false } };

/**
 * ホストとして登録 (Epic #700, #708, #890, EXPERIENCE_HOST_SELF_REGISTRATION_ENABLED; 基準モック idea/mock/guest-airy-v1 の 11): the
 * continuation of the NIHO login for an account no host account is bound to, only for a person who chose to register (`intent=register`).
 * A white screen with a bar (back, the title) and one narrow column: which account, the question, the three things asked, the one button.
 * A 404 without the flag.
 *
 * Who is registering is decided on the server (self-registration-server.ts): the sealed 30-minute cookie NIHO's return left (the
 * form starts from NIHO's name), or the signed-in account (a host is added to it, up to the store's limit of owned hosts); anyone else signs
 * in first. Nothing is created until the form is sent.
 */
export default async function HostStartPage() {
  requireHostConsole();
  if (!config.hostSelfRegistrationEnabled) notFound();
  const jar = await cookies();
  const source = await readRegistrationSource({ registration: jar.get(REGISTRATION_COOKIE)?.value, session: jar.get(ACCOUNT_SESSION_COOKIE)?.value });
  if (!source) redirect(HOST_REGISTER_LOGIN_PATH);
  let hasCurrentAccount = false;
  if (source.kind === "niho") {
    try { hasCurrentAccount = (await readHostSession()) !== null; }
    catch { /* Registration stays available if the previous session cannot be read. */ }
  }
  // Who is registering, by name (#890): NIHO's name from the sealed cookie, or the signed-in account's own display. Never the email address.
  const display = source.kind === "niho"
    ? { displayName: accountNameOrEmpty(source.registration.displayName) }
    : await hostAccountDisplay(source.session);
  // Adding a host to an account: the address this account already confirmed is the first answer, and it is shared by all of its hosts (#890 8).
  let confirmedEmail: string | null = null;
  if (source.kind === "account" && !isHostMock()) {
    try { confirmedEmail = (await hostNotificationAddresses()?.get(source.session.hostAccountId))?.effectiveEmail ?? null; }
    catch { /* The field stays empty. */ }
  }
  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <HostRegistrationBar quitHref={source.kind === "account" || hasCurrentAccount ? HOST_HOME_PATH : HOST_INTRO_PATH} />
      <main id="main" className="mx-auto w-full max-w-[480px] flex-1 px-6 pt-6 pb-16">
        <HostSelfRegistrationForm
          accountName={accountLabel(display)}
          accountNamed={display.displayName !== ""}
          quitHref={source.kind === "account" || hasCurrentAccount ? HOST_HOME_PATH : HOST_INTRO_PATH}
          mode={source.kind === "niho" ? "niho" : "account"}
          nihoDisplayName={source.kind === "niho" ? source.registration.displayName : null}
          nihoNotificationEmail={source.kind === "niho" ? source.registration.notificationEmail ?? null : null}
          confirmedEmail={confirmedEmail}
          privacyLocale={config.japaneseSiteEnabled ? "ja" : "en"}
          subject={registrationSubject(source)}
          termsVersion={HOST_TERMS_VERSION}
        />
      </main>
    </div>
  );
}
