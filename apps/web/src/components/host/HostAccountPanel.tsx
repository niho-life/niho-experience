import { config } from "@/lib/config";
import { HOST_LOGIN_PATH, withQuery } from "@/lib/host/routes";
import type { HostSession } from "@/lib/host/session";
import { HostLoginLink } from "./HostAppWindow";
import { consoleButtonClass } from "./host-ui";
import { HostIcon } from "./HostIcon";
import { AccountAvatar } from "./ui";

/**
 * The person's NIHO account, shown once. Experience email and binding details stay out of this surface.
 */
export function AccountPanel({ session, plain = false }: { session: Pick<HostSession, "displayName" | "iconUrl">; plain?: boolean }) {
  const account = { displayName: session.displayName, iconUrl: session.iconUrl };
  const accountSwitchEnabled = config.hostAccountsEnabled && config.hostNihoLoginEnabled && config.nihoLoginPromptEnabled;
  return (
    <div className={plain ? "grid gap-3.5" : "grid gap-3.5 border-t border-line py-4 md:py-5"}>
      <div className="flex min-h-14 flex-col items-start gap-3 md:flex-row md:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <AccountAvatar account={account} className="size-12 shrink-0 text-body" />
          <span className="text-label min-w-0  [overflow-wrap:anywhere]">{account.displayName || "アカウント"}</span>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          {accountSwitchEnabled ? (
            <HostLoginLink href={withQuery(HOST_LOGIN_PATH, { switch: "1" })} className={consoleButtonClass("secondary", "sm")}>
              別の NIHO アカウントを選ぶ
            </HostLoginLink>
          ) : null}
          <a href={new URL("/account", config.nihoWebOrigin).href} className={consoleButtonClass("secondary", "sm")}>
            NIHO アカウントを管理
            <HostIcon name="external" className="size-3.5" />
          </a>
        </div>
      </div>
    </div>
  );
}
