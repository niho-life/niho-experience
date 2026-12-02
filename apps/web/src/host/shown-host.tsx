import "server-only";
import type { ReactNode } from "react";
import { HostChoiceWriteBack, HostShownHost } from "@/components/host/HostSelectedProvider";
import { choiceToWriteBack } from "@/lib/host/chosen-provider-server";
import { adoptedHost } from "./adopted-host-server";
import { consoleShownHostId } from "./console-frame-server";

/**
 * A console page that says, as it is drawn, which host it is for (#964): the console's frame (header, dock, menus) is drawn with
 * the layout, which a client navigation does not draw again, so the frame takes the host from the page it is around. Every page
 * under `app/(host)/host/(console)` is wrapped (a test keeps it so). The host is the one the page itself opened (adoptedHost: what
 * hostPageContext and resolveCalendarContext gave it, so a member screen reached with an operator's host chosen has the member host's
 * frame); a page that opened none through them has the console's chosen host (consoleShownHostId). After a link, that host is also
 * written back, checked, as the chosen one (HostChoiceWriteBack).
 */
export function withShownHost<Props>(Page: (props: Props) => ReactNode | Promise<ReactNode>) {
  return async function ShownHostPage(props: Props) {
    const page = await Page(props);
    const opened = adoptedHost();
    const providerId = opened !== undefined ? opened : await consoleShownHostId();
    const writeBack = await choiceToWriteBack(providerId);
    return <><HostShownHost providerId={providerId} />{writeBack ? <HostChoiceWriteBack providerId={writeBack} /> : null}{page}</>;
  };
}
