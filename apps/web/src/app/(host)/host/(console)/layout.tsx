import { redirect } from "next/navigation";
import { HostAppSurfaceGuard, HostLoginLink, HostResumeRefresh } from "@/components/host/HostAppWindow";
import { HostContactLink } from "@/components/host/HostContactLink";
import { HostSharedPhotoNotice } from "@/components/host/HostSharedPhoto";
import { HostRefreshGate, HostSessionKeeper } from "@/components/host/HostSessionKeeper";
import { HostShell } from "@/components/host/HostShell";
import { HostMembershipGuard } from "@/components/host/HostMembershipGuard";
import { hostButtonClass, HOST_HEADING, HOST_PAGE } from "@/components/host/host-ui";
import { HostPageBody } from "@/components/host/ui";
import { config } from "@/lib/config";
import { calendarConsoleChoices } from "@/lib/experience/calendar-actor";
import { HOST_PROVIDER_OWNER_LIMIT, type ProductOperatorAssignment } from "@niho-experience/experience-store";
import { hostAccountDisplay } from "@/lib/host/account-display-server";
import { renderedHostAccessFingerprint } from "@/lib/host/access-fingerprint";
import { readChosenProviderId } from "@/lib/host/chosen-provider-server";
import { addHostState, selectProvider } from "@/lib/host/providers";
import { HOST_HOME_PATH, HOST_LAUNCH_PATH, HOST_LOGIN_PATH, HOST_LOGOUT_PATH } from "@/lib/host/routes";
import { hostIntroPath } from "@/lib/host/intro-path";
import { hostLoginLabel, isHostMock, loadHostProviders, readHostSession, requireHostConsole, type ProvidersLoad } from "@/lib/host/server";
import { sessionKeeperExpiresAt, sessionUsableInApp } from "@/lib/host/session";
import { productOperatorRepository } from "@/lib/experience/store-server";
import { returningHostLoginPath } from "@/lib/host/returning-host";
import { hostReviewsUnavailable } from "@/host/reviews-availability";
import { translationAvailable } from "@/lib/translation/availability";
import { writeEntryPath } from "@/lib/write/entry";

function ProvidersProblem({ status }: { status: Exclude<ProvidersLoad["status"], "ok" | "refresh" | "signed-out"> }) {
  if (status === "rejected") {
    return (
      <div role="alert" className="space-y-4">
        <h1 className={["text-title", (`${HOST_HEADING} `)].filter(Boolean).join(" ")}>もう一度ログインしてください</h1>
        <p className="text-muted">NIHO との接続が終了しています。ほかの端末でログアウトした場合などに起こります。</p>
        <div className="flex flex-wrap items-center gap-3">
          <HostLoginLink href={HOST_LOGIN_PATH} className={hostButtonClass("primary")}>{hostLoginLabel()}</HostLoginLink>
          <form method="post" action={HOST_LOGOUT_PATH} data-niho-navigation-form>
            <button type="submit" className={hostButtonClass("secondary")}>ログアウト</button>
          </form>
          {/* Every page that says something went wrong has someone to ask (#890). */}
          <HostContactLink />
        </div>
      </div>
    );
  }
  return (
    <div role="alert" className="space-y-4">
      <h1 className={["text-title", (`${HOST_HEADING} `)].filter(Boolean).join(" ")}>ホストの情報を読み込めませんでした</h1>
      <p className="text-muted">{config.hostAccountsEnabled ? "読み込めませんでした。" : "NIHO に接続できませんでした。"}時間をおいてもう一度お試しください。</p>
      {/* The one next step is to read again; and someone to ask when that does not help (#890). */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <a href={HOST_HOME_PATH} className={hostButtonClass("primary")}>もう一度読み込む</a>
        <HostContactLink />
      </div>
    </div>
  );
}

/**
 * The signed-in frame: the header (PC) or the header and bottom tabs (phones)
 * around every console page (HostShell, #84). Rendering never refreshes the
 * session: an expired NIHO Web access token hands over to the browser (HostRefreshGate),
 * which refreshes through the cross-tab lock and reloads.
 */
export default async function HostConsoleLayout({ children }: { children: React.ReactNode }) {
  requireHostConsole();
  const session = await readHostSession();
  // A returning host whose session ran out goes to NIHO by itself (#632); after a logout, or anyone else, the usual page:
  // with the app on, a host without a session signs in on the app's start page, inside its window (#177).
  if (!session) redirect((await returningHostLoginPath()) ?? (config.hostPwaEnabled ? HOST_LAUNCH_PATH : hostIntroPath()));
  const load = await loadHostProviders();
  // Inside the installed app, only a session signed in there is used (#177).
  const appGuard = <HostAppSurfaceGuard enabled={config.hostPwaEnabled} appSurface={sessionUsableInApp(session)} />;

  if (load.status === "refresh" || load.status === "signed-out") {
    return (
      <main id="main" className={HOST_PAGE}>
        {appGuard}
        <HostRefreshGate />
      </main>
    );
  }

  const account = await hostAccountDisplay(session);
  let assignments: readonly ProductOperatorAssignment[] = [];
  let assignmentsAvailable = true;
  if (load.status === "ok" && !isHostMock()) {
    const repository = productOperatorRepository();
    if (!repository) assignmentsAvailable = false;
    else {
      try { assignments = await repository.listAssignments(load.actorId); }
      catch { assignmentsAvailable = false; }
    }
  }
  const providers = load.status === "ok" ? load.providers : [];
  const choices = calendarConsoleChoices(providers, assignments);
  // The host the header, the dock and the menus show (#964): the one this browser chose, when it is one of these, else the first.
  // Each page picks its host the same way (hostPageContext, resolveCalendarContext).
  const selectedProviderId = selectProvider(choices, await readChosenProviderId()).provider?.id ?? null;
  const addHost = {
    state: addHostState(providers, { enabled: config.hostSelfRegistrationEnabled && session.kind === "experience", limit: HOST_PROVIDER_OWNER_LIMIT }),
    limit: HOST_PROVIDER_OWNER_LIMIT,
  };
  let accessFingerprint: string | null = null;
  if (config.hostTeamEnabled && session.kind === "experience") {
    if (load.status === "ok" && assignmentsAvailable) {
      accessFingerprint = renderedHostAccessFingerprint(load.providers, assignments);
    }
    if (!accessFingerprint) return <main className={HOST_PAGE}>{appGuard}<HostPageBody><ProvidersProblem status="error" /></HostPageBody></main>;
  }
  const shell = (
    <HostShell account={account} providers={choices} providerId={selectedProviderId} nihoAppUrl={config.nihoWebOrigin} writePath={writeEntryPath(config)} preview={isHostMock()} pwaEnabled={config.hostPwaEnabled} addHost={addHost} reviewsUnavailable={hostReviewsUnavailable()} translationAvailable={translationAvailable()}>
      {load.status === "ok" ? (
        <>
          {config.hostPwaEnabled ? <HostSharedPhotoNotice /> : null}
          {children}
        </>
      ) : (
        <HostPageBody>
          <ProvidersProblem status={load.status} />
        </HostPageBody>
      )}
    </HostShell>
  );
  return (
    <>
      {appGuard}
      <HostSessionKeeper accessTokenExpiresAt={sessionKeeperExpiresAt(session)} introPath={hostIntroPath()} />
      <HostResumeRefresh enabled={config.hostPwaEnabled} />
      {/* The sidebar and the phone menus are client components: they get the id, name and role, not NIHO's internal ids. */}
      {accessFingerprint ? <HostMembershipGuard key={accessFingerprint} initialFingerprint={accessFingerprint}>{shell}</HostMembershipGuard> : shell}
    </>
  );
}
