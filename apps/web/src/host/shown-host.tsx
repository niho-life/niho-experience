import "server-only";
import type { ReactNode } from "react";
import { HostShownHost } from "@/components/host/HostSelectedProvider";
import { consoleShownHostId } from "./console-frame-server";

/**
 * A console page that says, as it is drawn, which host it is for (#964): the console's frame (header, dock, menus) is drawn with
 * the layout, which a client navigation does not draw again, so the frame takes the host from the page it is around. Every page
 * under `app/(host)/host/(console)` is wrapped (a test keeps it so). The host is the one the page itself opens: the host this browser
 * chose when this person may open it, else the first (consoleShownHostId, the same rule as hostPageContext and resolveCalendarContext).
 */
export function withShownHost<Props>(Page: (props: Props) => ReactNode | Promise<ReactNode>) {
  return async function ShownHostPage(props: Props) {
    const [providerId, page] = await Promise.all([consoleShownHostId(), Page(props)]);
    return <><HostShownHost providerId={providerId} />{page}</>;
  };
}
