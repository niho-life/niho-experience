import type { ReactNode } from "react";
import { config } from "@/lib/config";
import { HOST_LOGIN_PATH, withQuery } from "@/lib/host/routes";
import { accountLabel, type HostAccountDisplay } from "@/lib/host/account-display";
import { HostLoginLink } from "./HostAppWindow";
import { HostContactLink } from "./HostContactLink";
import { hostActionClass } from "./host-ui";
import { HostIcon } from "./HostIcon";
import { AccountAvatar } from "./ui";

/**
 * The person's NIHO account, shown once (#844): the photo and the name on one row, the two things to do with the account on its right
 * as words ("別のアカウント" #822, "管理"), never a full-width button. `account` is what `hostAccountDisplay` decided (#859): NIHO's name and
 * photo, else the person's own profile, else "NIHO アカウント" and a person's glyph.
 * Experience email and binding details stay out of this surface.
 */
export function AccountPanel({ account, plain = false }: { account: HostAccountDisplay; plain?: boolean }) {
  const accountSwitchEnabled = config.hostAccountsEnabled && config.hostNihoLoginEnabled && config.nihoLoginPromptEnabled;
  return (
    <div className={plain ? "flex flex-wrap items-center gap-x-6 gap-y-2 pb-8" : "mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-line pt-8"}>
      <div className="flex min-w-0 flex-1 basis-56 items-center gap-5">
        <AccountAvatar account={account} className="size-16 shrink-0 text-heading" />
        <p className="text-heading min-w-0 [overflow-wrap:anywhere]">{accountLabel(account)}</p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-x-6">
        {accountSwitchEnabled ? (
          <HostLoginLink href={withQuery(HOST_LOGIN_PATH, { switch: "1" })} className={hostActionClass("link")}>別のアカウント</HostLoginLink>
        ) : null}
        {/* The visible word is short; the name says what it manages (a screen reader hears the whole). */}
        <a href={new URL("/account", config.nihoWebOrigin).href} aria-label="NIHO アカウントを管理" className={hostActionClass("link", { extra: "gap-1" })}>
          管理<HostIcon name="external" className="size-3.5" outline />
        </a>
      </div>
    </div>
  );
}

/** A group of the account screen's rows under its title (the person's own settings, as against the host's in 設定). */
export function AccountSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="mt-12 first:mt-0">
      <h2 id={id} className="text-section">{title}</h2>
      <div className="mt-2 border-t border-line">{children}</div>
    </section>
  );
}

/** One row of the account screen: what it is on the left, how it stands and what to do on the right (stacked on phones). */
export function AccountRow({ label, labelId, children }: { label: string; labelId?: string; children: ReactNode }) {
  return (
    <div className="grid gap-3 border-b border-line py-6 md:grid-cols-[200px_minmax(0,1fr)] md:gap-x-6">
      <span id={labelId} className="text-label">{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/**
 * やめ方（決定 K、#890 9）：ページと受付は、いつでも自分で止められる。登録の取り消しは事務局へ連絡する。保存の期間は書かない。
 */
export function AccountLeaveSection() {
  return (
    <AccountSection id="account-leave" title="やめたいとき">
      <p className="text-body py-6 text-muted">ページと受付は、いつでも止められます。登録の取り消しは、事務局へ連絡してください。</p>
      <div className="-mt-3 pb-6"><HostContactLink /></div>
    </AccountSection>
  );
}
