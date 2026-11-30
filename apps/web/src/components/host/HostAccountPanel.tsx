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
      <div className="flex min-h-14 flex-wrap items-center gap-3">
        <AccountAvatar account={account} className="size-12 text-[1rem]" />
        <span className="min-w-0 flex-1 font-bold [overflow-wrap:anywhere]">{account.displayName || "アカウント"}</span>
        <a href={new URL("/account", config.nihoWebOrigin).href} className={consoleButtonClass("secondary", "sm")}>
          <HostIcon name="external" className="size-3.5" />
          NIHO アカウントを管理
        </a>
      </div>
    </div>
  );
}
