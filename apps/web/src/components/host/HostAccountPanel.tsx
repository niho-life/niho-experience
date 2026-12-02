import type { ReactNode } from "react";
import { closureBlockerRows, DELETE_TEXT, LEAVE_TEXT, type HostClosureView } from "@/host/closure";
import { config } from "@/lib/config";
import { providerRoleLabel, type HostProviderRole } from "@/lib/host/providers";
import { HOST_LOGIN_PATH, withQuery } from "@/lib/host/routes";
import { accountLabel, type HostAccountDisplay } from "@/lib/host/account-display";
import { HostLoginLink } from "./HostAppWindow";
import { HostContactLink } from "./HostContactLink";
import { hostActionClass } from "./host-ui";
import { HostIcon } from "./HostIcon";
import { HostCloseButton } from "./HostClose";
import { HostDeleteAccountButton } from "./HostDeleteAccount";
import { HostLeaveButton } from "./HostLeave";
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

/** One host in やめたいとき: a member may leave it; its OWNER sees what is left to clear before closing it (#942). */
export interface AccountLeaveItem {
  readonly providerId: string;
  readonly providerName: string;
  readonly role: HostProviderRole | null;
  /** Leaving is open here (the Experience team and host accounts are on). */
  readonly leave: boolean;
  /** The OWNER's closure check; null when it cannot be read here (no Experience host account). */
  readonly closure: HostClosureView | null;
}

/**
 * The OWNER's part: what is left to clear, each with the screen that settles it, what closing does, and the button. The button can be
 * pressed once nothing is left (the server checks again when it is pressed); a check that could not be read keeps it shut.
 */
function ClosePanel({ item }: { item: AccountLeaveItem }) {
  const closure = item.closure!;
  const rows = closure.status === "live" ? closureBlockerRows(item.providerId, closure.blockers) : [];
  return (
    <div className="grid gap-4">
      <div>
        <h3 className="text-label">{LEAVE_TEXT.beforeClose}</h3>
        {closure.status === "error" ? (
          <p role="status" className="mt-2 text-body text-muted">{LEAVE_TEXT.checkFailed}</p>
        ) : rows.length === 0 ? (
          <p className="mt-2 text-body text-muted">{LEAVE_TEXT.nothingLeft}</p>
        ) : (
          <ul className="mt-1 divide-y divide-line">
            {rows.map((row) => (
              <li key={row.kind} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
                <span className="text-body">{row.label}<span className="ml-2 text-muted">{row.count}件</span></span>
                {row.href ? <a href={row.href} className={hostActionClass("link", { small: true })}>開く</a>
                  : row.office ? <HostContactLink />
                    : <span className="text-meta text-muted">{LEAVE_TEXT.waits}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="text-body text-muted">{LEAVE_TEXT.closeSummary}</p>
      <HostCloseButton providerId={item.providerId} providerName={item.providerName} ready={closure.status === "live" && rows.length === 0} />
    </div>
  );
}

/**
 * やめたいとき (#942; before it 決定 K, #890 9). For each host the person belongs to: a member leaves it here at once; its OWNER sees what is
 * left to clear before closing it, each thing with the screen that settles it, and closes it. `closed`: a host was just closed (it is no longer among the items).
 *
 * Last, the account itself (#942, the third part): `deletion` says it can be deleted here, with the open hosts the person is still the
 * OWNER of (to close first); null where it cannot (a NIHO-login session, or no Experience host accounts): then it is a request to the office.
 */
export function AccountLeaveSection({ items = [], closed = false, deletion = null }: { items?: readonly AccountLeaveItem[]; closed?: boolean; deletion?: { readonly ownerOf: readonly string[] } | null }) {
  const shown = items.filter((item) => (item.role === "OWNER" ? item.closure !== null : item.leave));
  return (
    <AccountSection id="account-leave" title={LEAVE_TEXT.title}>
      {closed ? <p role="status" className="text-body border-b border-line py-6">{LEAVE_TEXT.closed}</p> : null}
      {shown.map((item) => (
        <AccountRow key={item.providerId} label={item.providerName}>
          {item.role === "OWNER" ? <ClosePanel item={item} /> : (
            <div className="grid gap-3">
              <p className="text-body text-muted">{providerRoleLabel(item.role)}</p>
              <HostLeaveButton providerId={item.providerId} providerName={item.providerName} />
            </div>
          )}
        </AccountRow>
      ))}
      {deletion ? (
        <AccountRow label={DELETE_TEXT.title}>
          <HostDeleteAccountButton ownerOf={deletion.ownerOf} />
        </AccountRow>
      ) : (
        <>
          <p className="text-body py-6 text-muted">{DELETE_TEXT.office}</p>
          <div className="-mt-3 pb-6"><HostContactLink /></div>
        </>
      )}
    </AccountSection>
  );
}
