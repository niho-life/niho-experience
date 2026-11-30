import { config } from "@/lib/config";
import type { HostSession } from "@/lib/host/session";
import { consoleButtonClass } from "./host-ui";
import { HostIcon } from "./HostIcon";
import { AccountAvatar } from "./ui";

/**
 * The person's NIHO account, shown once. Experience email and binding details stay out of this surface.
 */
export function AccountPanel({ session, plain = false }: { session: Pick<HostSession, "displayName" | "iconUrl">; plain?: boolean }) {
  const account = { displayName: session.displayName, iconUrl: session.iconUrl };
  return (
    <div className={plain ? "grid gap-3.5" : "grid gap-3.5 border-t border-line py-4 md:py-5"}>
      <div className="flex min-h-14 flex-col items-start gap-3 md:flex-row md:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <AccountAvatar account={account} className="size-12 shrink-0 text-[1rem]" />
          <span className="min-w-0 font-bold [overflow-wrap:anywhere]">{account.displayName || "アカウント"}</span>
        </div>
        <a href={new URL("/account", config.nihoWebOrigin).href} className={`${consoleButtonClass("secondary", "sm")} shrink-0`}>
          NIHO アカウントを管理
          <HostIcon name="external" className="size-3.5" />
        </a>
      </div>
    </div>
  );
}
