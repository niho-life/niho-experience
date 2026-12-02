"use client";

import { usePathname } from "next/navigation";
import { providerSwitchPath } from "@/host/nav";
import { PROVIDER_REQUIRED_MESSAGE, PROVIDER_SWITCH_LABEL, PROVIDER_SWITCH_PATH } from "@/lib/host/api-path";
import { withProvider } from "@/lib/host/routes";
import { useHostConsoleChoices } from "./HostNav";

/**
 * 「ホストを選んでください」(#709, #868): the host API answered 409 PROVIDER_REQUIRED, or the address names a host the account does
 * not have, so no host is on screen. The hosts are named right here, each a link to this same screen for that host (the way to
 * the 「アカウント」 list this used to point to is gone). Where the console's list of hosts is not known, it leads to メニュー, where the host is switched.
 */
export function HostProviderRequiredLink() {
  const pathname = usePathname();
  const hosts = useHostConsoleChoices().filter((choice) => choice.kind === "MEMBER");
  if (hosts.length === 0) return <a href={PROVIDER_SWITCH_PATH} className="text-action ml-1  underline underline-offset-4">{PROVIDER_SWITCH_LABEL}</a>;
  const screen = providerSwitchPath(pathname);
  return (
    <span className="ml-1 inline-flex flex-wrap gap-x-4 gap-y-1 align-baseline">
      {/* Choosing a host opens the screen again for it (#964, as the header's switch does): a new page, through the cookie. */}
      {hosts.map((host) => <a key={host.id} href={withProvider(screen, host.id)} className="text-action underline underline-offset-4">{host.displayName}</a>)}
    </span>
  );
}

/** A screen's error line: its text, plus the way to choose a host when the text is the 「ホストを選んでください」 one. */
export function HostErrorMessage({ text }: { text: string }) {
  return <>{text}{text === PROVIDER_REQUIRED_MESSAGE ? <HostProviderRequiredLink /> : null}</>;
}

/** The whole-screen version, in place of a form or a workspace that cannot know which host it is for. */
export function HostProviderRequiredNotice() {
  return <p role="alert" className="rounded-xl bg-danger-pale p-3 text-danger"><HostErrorMessage text={PROVIDER_REQUIRED_MESSAGE} /></p>;
}
